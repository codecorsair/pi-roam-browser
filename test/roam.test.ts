// An agent in a real Pi Roam server calls the tools from code mode; the model is scripted.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as ctx,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { executable } from "../config.ts";
import { Browsers } from "../contract.ts";

const plugins = [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER];
// The person's own settings and profiles are never read or written.
const scratch = mkdtempSync(join(tmpdir(), "browser-roam-"));
process.env.PI_BROWSER_CONFIG = join(scratch, "browser.json");
process.env.PI_BROWSER_PROFILES = join(scratch, "profiles");
after(() => rmSync(scratch, { recursive: true, force: true }));
const installed = (engine: "blood" | "chromium") => {
	try {
		executable(engine, {});
		return true;
	} catch {
		return false;
	}
};
/** The tools are tried with whichever browser is here. */
const missing = !installed("blood") && !installed("chromium");

async function browse() {
	const site = createServer((_request, response) => {
		response.writeHead(200, { "content-type": "text/html" });
		response.end("<title>Fixture</title><h1>Hello from the fixture</h1>");
	});
	await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
	const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
	let seenText = "";
	const server = await testServer({ plugins }, ctx);
	try {
		const by = await owner(server, ctx);
		const as = async <T>(fn: (call: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			(await server.client(by, ctx)).root(fn, ctx);
		const pi = await server.host.root(async (call) => (await call.get(Things, {})).pi({}, call), ctx);
		const code = `const page = await tools.jbcode__browser__tools__open({ url: ${JSON.stringify(url)} });
await tools.jbcode__browser__tools__close({});
return page.page + " signin offered: " + ("jbcode__browser__tools__signin" in tools);`;
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by, script: [callAnswer("codemode", { code }), "Done."] },
			ctx,
		);
		const session: SessionId = await server.host.root(
			async (call) =>
				sessionOf(
					(
						await makeWorkspace(
							await call.get(Things, {}),
							SessionWorkspace,
							{
								workspace: pi,
								name: "Browse",
								by: { kind: "person", person: by.person },
								input: { model: { provider, model: ids.model("faux-1"), thinking: "off" }, shared: false },
							},
							call,
						)
					).workspace,
				),
			ctx,
		);
		const feed = async (call: Ctx<PiRoamPrincipal>) => {
			const list = await call.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", call))).rows;
			const agent = await call.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = await until(agent.main, (value) => value !== null, within("main conversation", call));
			return call.get(AgentConversation, { session, conversation: main! });
		};
		await as(async (call) =>
			withTicks(await feed(call), "send")!.submit(
				{ parts: ["Open the fixture."], whenBusy: "steer", requestId: uuidv7() },
				call,
			),
		);
		const seen = await as(async (call) => {
			const read = withTicks(await feed(call), "read")!;
			return JSON.stringify(
				await until(read.view, (view) => JSON.stringify(view).includes("Done."), within("the answer", call)),
			);
		});
		seenText = seen;
	} finally {
		await server.close?.(ctx);
		site.closeAllConnections();
		site.close();
	}
	return seenText;
}

test("an agent opens a page with the plugin's tools", { skip: missing, timeout: 180_000 }, async () => {
	const seen = await browse();
	assert.match(seen, /Hello from the fixture/);
	assert.match(seen, new RegExp(`signin offered: ${process.platform === "linux"}`));
});

test("the machine's browsers are changed by an owner, under the Browser tools", { timeout: 180_000 }, async (t) => {
	try {
		executable("chromium", {});
	} catch {
		return t.skip("no Chromium");
	}
	const home = mkdtempSync(join(tmpdir(), "browser-settings-"));
	writeFileSync(join(home, "browser.json"), "{}", { mode: 0o600 });
	process.env.PI_BROWSER_CONFIG = join(home, "browser.json");
	const shot = process.env.BROWSER_SHOT;
	const page = shot ? await openPage({ plugins, as: owner, viewport: DESKTOP }, ctx) : undefined;
	const server = page?.server ?? (await testServer({ plugins }, ctx));
	try {
		const by = await owner(server, ctx);
		const as = async <T>(fn: (call: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			(await server.client(by, ctx)).root(fn, ctx);
		await as(async (call) => {
			const browsers = await call.get(Browsers, {});
			await assert.rejects(browsers.select({ engine: "chromium", path: "/nowhere/chrome" }, call), /not a program/);
			const before = await until(browsers.machine, (now) => now.automatic, within("the machine", call));
			const chromium = before.browsers.find((browser) => browser.engine === "chromium")!;
			await browsers.select({ engine: "chromium", path: chromium.path }, call);
			await until(
				browsers.machine,
				(now) => !now.automatic && now.used === chromium.path,
				within("the choice", call),
			);
		});
		assert.match(readFileSync(join(home, "browser.json"), "utf8"), /"default": "chromium"/);
		if (page) await capture(page, server, shot!);
	} finally {
		delete process.env.PI_BROWSER_CONFIG;
		await page?.browser.close();
		await server.close?.(ctx);
		rmSync(home, { recursive: true, force: true });
	}
});

const SECRET = "vault-only-pa55word";

/** The README's picture: the Browser settings, as an owner opens them. */
async function capture(page: Awaited<ReturnType<typeof openPage>>, server: TestServer, path: string) {
	const pi = await server.host.root(async (call) => (await call.get(Things, {})).pi({}, call), ctx);
	const browser = page.browser;
	const press = async (text: string) => {
		const found = `[...document.querySelectorAll("a,button")].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))`;
		await browser.wait(`Boolean(${found})`);
		await browser.evaluate(`${found}.click()`);
	};
	await browser.size({ ...DESKTOP, height: 1400 });
	await page.open(`/w/${pi}`);
	await browser.wait(`Boolean(document.querySelector('[aria-label="Settings"]'))`);
	await browser.evaluate(`document.querySelector('[aria-label="Settings"]').click()`);
	await press("Agent tools");
	await press("Browser");
	await browser.wait(`Boolean(document.querySelector("[data-credentials]"))`);
	// Let the panel's opening transition end.
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	const clip = await browser.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
		const panel = document.querySelector("[data-browsers]").getBoundingClientRect();
		const end = document.querySelector("[data-credential-new]").getBoundingClientRect().bottom;
		return { x: panel.left - 20, y: 45, width: panel.width + 40, height: end + 16 - 45 };
	})()`);
	const { data } = (await browser.call("Page.captureScreenshot", { clip: { ...clip, scale: 1 } })) as { data: string };
	writeFileSync(path, Buffer.from(data, "base64"));
}

test("a credential saved in Settings is filled by an agent and never shown", { timeout: 180_000 }, async (t) => {
	if (missing) return t.skip("no browser");
	let received = "";
	const site = createServer((request, response) => {
		if (request.method === "POST") {
			request.on("data", (data) => {
				received += data;
			});
			request.on("end", () => {
				response.writeHead(200, { "content-type": "text/html" });
				response.end(`<title>Done</title><p>You sent ${SECRET}</p>`);
			});
			return;
		}
		response.writeHead(200, { "content-type": "text/html" });
		response.end(
			'<form method="post"><label>Password <input name="p" type="password"></label><button>Go</button></form>',
		);
	});
	await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
	const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	const server = await testServer({ plugins }, ctx);
	try {
		const by = await owner(server, ctx);
		const stranger = await person(server, { name: "Not the owner" }, ctx);
		const as = async <T>(fn: (call: Ctx<PiRoamPrincipal>) => Promise<T>) =>
			(await server.client(by, ctx)).root(fn, ctx);
		const pi = await server.host.root(async (call) => (await call.get(Things, {})).pi({}, call), ctx);
		// The vault is seeded as the server starts.
		await server.host.root(async (call) => {
			const vault = await call.get(OneThing, { kind: FileVaultKind.name });
			await until(vault.thing, (id) => id !== "", within("the vault", call));
		}, ctx);
		const base = `http://127.0.0.1:${server.port}`;
		const put = (token: string, body: object, from = base) =>
			fetch(`${base}/x/jbcode.browser/credential`, {
				method: "PUT",
				headers: {
					authorization: `Bearer ${token}`,
					"content-type": "application/json",
					"x-browser-source": "browser",
					origin: from,
				},
				body: JSON.stringify(body),
			});
		const entry = { name: "SITE_PASSWORD", origin, value: SECRET };
		assert.equal((await put(server.token(stranger), entry)).status, 403);
		assert.equal((await put(server.token(by), entry, "https://elsewhere.invalid")).status, 403);
		assert.equal((await put(server.token(by), { ...entry, origin: "http://example.com" })).status, 400);
		const saved = await put(server.token(by), entry);
		assert.equal(saved.status, 200);
		assert.ok(!(await saved.text()).includes(SECRET));
		await as(async (call) => {
			const browsers = await call.get(Browsers, {});
			const machine = await until(browsers.machine, (now) => now.credentials.length === 1, within("the list", call));
			assert.deepEqual(machine.credentials, [{ name: "SITE_PASSWORD", origin }]);
		});

		const code = `const open = tools.jbcode__browser__tools__open, fill = tools.jbcode__browser__tools__fill;
const first = await open({ url: ${JSON.stringify(origin)} });
const ref = (page, what) => page.page.split("\\n").find((line) => line.includes(what)).split(" ")[0];
await fill({ ref: ref(first, '"Password"'), secret: "SITE_PASSWORD" });
const done = await tools.jbcode__browser__tools__click({ ref: ref(first, '"Go"') });
await tools.jbcode__browser__tools__close({});
return done.page;`;
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by, script: [callAnswer("codemode", { code }), "Done."] },
			ctx,
		);
		const session: SessionId = await server.host.root(
			async (call) =>
				sessionOf(
					(
						await makeWorkspace(
							await call.get(Things, {}),
							SessionWorkspace,
							{
								workspace: pi,
								name: "Fill",
								by: { kind: "person", person: by.person },
								input: { model: { provider, model: ids.model("faux-1"), thinking: "off" }, shared: false },
							},
							call,
						)
					).workspace,
				),
			ctx,
		);
		const feed = async (call: Ctx<PiRoamPrincipal>) => {
			const list = await call.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
			const [row] = (await until(list.list, (value) => value.rows.length > 0, within("agent row", call))).rows;
			const agent = await call.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
			const main = await until(agent.main, (value) => value !== null, within("main conversation", call));
			return call.get(AgentConversation, { session, conversation: main! });
		};
		await as(async (call) =>
			withTicks(await feed(call), "send")!.submit(
				{ parts: ["Sign in."], whenBusy: "steer", requestId: uuidv7() },
				call,
			),
		);
		const seen = await as(async (call) => {
			const read = withTicks(await feed(call), "read")!;
			return JSON.stringify(
				await until(read.view, (view) => JSON.stringify(view).includes("Done."), within("the answer", call)),
			);
		});
		assert.equal(new URLSearchParams(received).get("p"), SECRET);
		assert.match(seen, /You sent \[redacted\]/);
		assert.ok(!seen.includes(SECRET));

		await as(async (call) => {
			const browsers = await call.get(Browsers, {});
			await browsers.removeCredential({ name: "SITE_PASSWORD" }, call);
			await until(browsers.machine, (now) => now.credentials.length === 0, within("the removal", call));
		});
	} finally {
		await server.close?.(ctx);
		site.closeAllConnections();
		site.close();
	}
});
