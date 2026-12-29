// The browser itself, against whichever of Blood and Chromium this machine has. Skips what is not installed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { gzipSync } from "node:zlib";
import { AgentBrowser } from "../agent-browser.ts";
import {
	chromiums,
	type Engine,
	executable,
	label,
	loadConfig,
	managedBlood,
	novnc,
	resolve,
	save,
	secret,
} from "../config.ts";
import { asset, installBlood } from "../install.ts";
import { SignIn } from "../signin.ts";
import { missingForSignIn, signInSupported } from "../signin-programs.ts";

const PASSWORD = "s3cret-fixture-password";
const FORM = `<form method="post"><label>User <input name="u"></label><label>Password <input name="p" type="password"></label>
<label>Plan <select name="plan"><option>Free</option><option>Team</option></select></label><button>Sign in</button></form>
<a href="/popup" target="_blank">Open popup</a><button type="button" onclick="alert('hi');this.textContent='Alerted'">Alert</button>`;

const server = createServer((request, response) => {
	const html = (body: string, headers: Record<string, string> = {}) => {
		response.writeHead(200, { "content-type": "text/html", ...headers });
		response.end(`<!doctype html><title>Fixture</title>${body}`);
	};
	if (request.method === "POST") {
		let body = "";
		request.on("data", (data) => {
			body += data;
		});
		request.on("end", () => {
			const ok = new URLSearchParams(body).get("p") === PASSWORD;
			response.writeHead(303, { location: "/", ...(ok ? { "set-cookie": "sid=ok; Max-Age=3600; HttpOnly" } : {}) });
			response.end();
		});
		return;
	}
	if (request.url === "/long") {
		return html('<form action="/sent"><label>Token <input name="token"></label><button>Send</button></form>');
	}
	if (request.url?.startsWith("/sent")) {
		const token = new URL(request.url, "http://x").searchParams.get("token");
		return html(`<p>${"-".repeat(3_000)}${token}</p>`);
	}
	if (request.url === "/popup") return html("<h1>In the popup</h1>");
	if (request.url === "/echo") return html(`<p>${PASSWORD}</p>`);
	if (/sid=ok/.test(request.headers.cookie ?? "")) return html("<h1>Signed in</h1>");
	return html(FORM);
});

const work = mkdtempSync(join(tmpdir(), "browser-test-"));
let origin = "";

before(async () => {
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	writeFileSync(join(work, "password"), `${PASSWORD}\n`, { mode: 0o600 });
	writeFileSync(
		join(work, "browser.json"),
		JSON.stringify({
			secrets: {
				FIXTURE: { origin, file: join(work, "password") },
				ELSEWHERE: { origin: "https://example.com", file: join(work, "password") },
			},
		}),
		{ mode: 0o600 },
	);
	process.env.PI_BROWSER_CONFIG = join(work, "browser.json");
	process.env.PI_BROWSER_PROFILES = join(work, "profiles");
});

after(() => {
	server.closeAllConnections();
	server.close();
	rmSync(work, { recursive: true, force: true });
});

function installed(engine: Engine): boolean {
	try {
		executable(engine, {});
		return true;
	} catch {
		return false;
	}
}

function ref(page: string, control: RegExp): string {
	const line = page.split("\n").find((entry) => /^e\d+ /.test(entry) && control.test(entry));
	assert.ok(line, `no control matching ${control} in\n${page}`);
	return line.split(" ")[0]!;
}

for (const engine of ["blood", "chromium"] as const) {
	describe(engine, { skip: !installed(engine), timeout: 60_000 }, () => {
		const browser = new AgentBrowser();
		after(() => browser.close());

		test("reads, fills a credential on its origin only, and signs in", async () => {
			let page = await browser.open(origin, engine);
			await assert.rejects(browser.fill(ref(page, /"Password"/), undefined, "ELSEWHERE"), /not for http/);
			await browser.fill(ref(page, /"User"/), "demo", undefined);
			await browser.fill(ref(page, /"Password"/), undefined, "FIXTURE");
			page = await browser.read(0);
			assert.ok(!page.includes(PASSWORD));
			assert.match(await browser.select(ref(page, /select/), "Team"), /select/);
			page = await browser.click(ref(await browser.read(0), /"Sign in"/));
			assert.match(page, /Signed in/);
		});

		test("keeps a used credential out of answers and pictures", async () => {
			const page = await browser.open(`${origin}/echo`, engine);
			assert.match(page, /\[redacted\]/);
			assert.ok(!page.includes(PASSWORD));
			await assert.rejects(browser.screenshot(), /no screenshot/);
			await browser.open(`${origin}/popup`, engine);
			assert.ok((await browser.screenshot()).startsWith("iVBOR"));
		});

		test("follows a popup, dismisses a dialog, and refuses other schemes", async () => {
			await browser.close();
			let page = await browser.open(origin, engine);
			page = await browser.click(ref(page, /"Alert"/));
			assert.match(page, /Alerted/);
			page = await browser.click(ref(page, /"Open popup"/));
			assert.match(page, /In the popup/);
			await assert.rejects(browser.open("file:///etc/passwd", engine), /Only http/);
		});

		test("keeps a profile's login and ties it to its browser", async () => {
			const name = `kept-${engine}`;
			let page = await browser.open(origin, engine, name);
			await browser.fill(ref(page, /"Password"/), undefined, "FIXTURE");
			await browser.press("Enter");
			await browser.close();
			page = await browser.open(origin, engine, name);
			assert.match(page, /Signed in/);
			await browser.close();
			const other = engine === "blood" ? "chromium" : "blood";
			if (installed(other)) await assert.rejects(browser.open(origin, other, name), /belongs to/);
		});
	});
}

test("Chromium stands in for a Blood that will not start, unless Blood was named", async (t) => {
	if (!installed("chromium")) return t.skip("no Chromium");
	const saved = process.env.PI_BROWSER_CONFIG;
	writeFileSync(join(work, "broken.json"), JSON.stringify({ default: "blood", blood: process.execPath }), {
		mode: 0o600,
	});
	process.env.PI_BROWSER_CONFIG = join(work, "broken.json");
	const browser = new AgentBrowser();
	try {
		const page = await browser.open(origin, undefined, "fallback");
		assert.match(page, /^\(Opened with Chromium, not Blood: .*node(\.exe)? did not start/);
		await assert.rejects(browser.open(origin, "blood"), /did not start/);
	} finally {
		process.env.PI_BROWSER_CONFIG = saved;
		await browser.close();
	}
});

test("a long credential is blanked before the page is cut into pieces", { timeout: 60_000 }, async (t) => {
	const engine = installed("chromium") ? "chromium" : installed("blood") ? "blood" : undefined;
	if (engine === undefined) return t.skip("no browser");
	const browser = new AgentBrowser();
	try {
		const long = `tok en/${"x".repeat(9_000)}END`;
		const page = await browser.open(`${origin}/long`, engine);
		await browser.fill(ref(page, /"Token"/), undefined, "LONG", async () => ({ value: long, origin }));
		const first = await browser.click(ref(page, /"Send"/));
		for (const shown of [first, await browser.read(8_000)]) {
			assert.ok(!shown.includes("xxxxxxxx"), "part of the credential was shown");
		}
		assert.match(first, /token=\[redacted\]/);
	} finally {
		await browser.close();
	}
});

test("remote sign-in says what it lacks, with where to read about it", () => {
	const path = process.env.PATH;
	process.env.PATH = join(work, "nothing");
	try {
		const missing = missingForSignIn({ novnc: join(work, "nothing") });
		assert.deepEqual(
			missing.map((program) => program.name),
			["Xvfb", "x11vnc", "websockify", "noVNC"],
		);
		assert.ok(missing.every((program) => program.details.startsWith("https://")));
		writeFileSync(join(work, "vnc.html"), "");
		assert.equal(novnc({ novnc: work }), work);
	} finally {
		process.env.PATH = path;
	}
});

test("browsers are named for people, from either kind of path", () => {
	assert.equal(label("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"), "Microsoft Edge");
	assert.equal(label("C:\\Users\\a\\AppData\\Local\\Chromium\\Application\\chrome.exe"), "Chromium");
	assert.equal(label("/opt/google/chrome/google-chrome"), "Google Chrome");
	assert.equal(label("/home/a/.local/opt/ungoogled-chromium/chrome"), "Chromium");
	assert.equal(label("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"), "Google Chrome");
	assert.equal(label("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"), "Microsoft Edge");
	assert.equal(label("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"), "Brave");
	assert.ok(chromiums().every((browser) => browser.path !== "" && browser.name !== ""));
	// A Mac app folder stands for the program inside it.
	const app = join(work, "Some Browser.app", "Contents", "MacOS");
	mkdirSync(app, { recursive: true });
	writeFileSync(join(app, "Some Browser"), "", { mode: 0o755 });
	if (process.platform !== "win32") {
		assert.equal(resolve(join(work, "Some Browser.app")), realpathSync(join(app, "Some Browser")));
	}
	// A path with the system's own separators is a path, not a name to search for.
	assert.equal(resolve(process.execPath), realpathSync(process.execPath));
});

test("saving a setting keeps the credentials and the file private", () => {
	const saved = process.env.PI_BROWSER_CONFIG;
	const path = join(work, "saved.json");
	writeFileSync(path, JSON.stringify({ chromium: "/old", secrets: { A: { env: "A" } } }), { mode: 0o600 });
	process.env.PI_BROWSER_CONFIG = path;
	try {
		save({ default: "chromium", chromium: undefined });
		assert.deepEqual(loadConfig(), { default: "chromium", secrets: { A: { env: "A" } } });
		if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
	} finally {
		process.env.PI_BROWSER_CONFIG = saved;
	}
});

test("installs Blood only when the download matches its checksum and runs", async (t) => {
	// The stand-ins are shell scripts, and there is no Blood for Windows.
	if (process.platform === "win32") return t.skip("no Blood on Windows");
	const home = process.env.HOME;
	process.env.HOME = join(work, "home");
	const release = (script: string) => {
		const packed = gzipSync(script);
		const sha256 = createHash("sha256").update(packed).digest("hex");
		return { file: { name: "x.gz", sha256 }, serve: async () => new Response(packed) };
	};
	try {
		const good = release("#!/bin/sh\necho pi-check\n");
		await assert.rejects(installBlood({ name: "x.gz", sha256: "0".repeat(64) }, good.serve), /checksum/);
		const broken = release("#!/bin/sh\necho 'GLIBC_2.99 not found' >&2\nexit 1\n");
		await assert.rejects(installBlood(broken.file, broken.serve), /does not run on this machine.*GLIBC_2\.99/);
		assert.equal(existsSync(managedBlood()), false);
		assert.equal(await installBlood(good.file, good.serve), managedBlood());
		assert.ok(existsSync(managedBlood()));
		assert.equal(asset("win32-x64"), undefined);
		assert.equal(signInSupported("darwin"), false);
		assert.equal(signInSupported("linux"), true);
	} finally {
		process.env.HOME = home;
	}
});

test("credential files must be private, and errors never quote them", () => {
	const open = join(work, "open");
	writeFileSync(open, "leaked-value");
	chmodSync(open, 0o644);
	const read = () => secret("A", { secrets: { A: { origin: "https://example.com", file: open } } });
	if (process.platform === "win32") assert.equal(read().value, "leaked-value");
	else assert.throws(read, /owner only/);
	assert.throws(() => secret("B", { secrets: { B: { origin: "http://example.com", env: "HOME" } } }), /plain HTTP/);
	const bad = join(work, "bad.json");
	writeFileSync(bad, "leaked-value", { mode: 0o600 });
	assert.throws(
		() => secret("C", { secrets: { C: { origin: "https://example.com", file: bad, key: "k" } } }),
		(error: Error) => !error.message.includes("leaked"),
	);
	assert.throws(
		() => loadConfig(bad),
		(error: Error) => !error.message.includes("leaked"),
	);
});

const listening = (port: number) =>
	new Promise<boolean>((resolve) => {
		const socket = createConnection({ host: "127.0.0.1", port });
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("error", () => resolve(false));
	});

test("remote sign-in serves the screen and leaves nothing listening", { timeout: 60_000 }, async (t) => {
	if (!installed("chromium") || !signInSupported()) return t.skip("needs Chromium on Linux");
	const signIn = new SignIn();
	const started = await signIn.start({ url: origin, profile: "signin-test", minutes: 1, port: 6390 });
	try {
		assert.equal(started.password.length, 8);
		const viewer = await fetch("http://127.0.0.1:6390/vnc.html");
		assert.equal(viewer.status, 200);
		await assert.rejects(signIn.start({ url: origin, profile: "other", minutes: 1, port: 6392 }), /already running/);
	} finally {
		assert.equal(await signIn.stop(), true);
	}
	assert.equal(await listening(6390), false);
	assert.equal(await listening(6391), false);
});
