// One headless browser an agent drives: Blood or any Chromium-based browser, over the same protocol.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Pipe } from "./cdp.ts";
import type { Engine } from "./config.ts";
import { FILL, ON_SCREEN, POINT, SELECT, SNAPSHOT } from "./page-scripts.ts";

const LOAD_MS = 15_000;

const KEYS = {
	Enter: { code: "Enter", key: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
	Tab: { code: "Tab", key: "Tab", windowsVirtualKeyCode: 9 },
	Escape: { code: "Escape", key: "Escape", windowsVirtualKeyCode: 27 },
	Backspace: { code: "Backspace", key: "Backspace", windowsVirtualKeyCode: 8 },
	ArrowUp: { code: "ArrowUp", key: "ArrowUp", windowsVirtualKeyCode: 38 },
	ArrowDown: { code: "ArrowDown", key: "ArrowDown", windowsVirtualKeyCode: 40 },
	PageDown: { code: "PageDown", key: "PageDown", windowsVirtualKeyCode: 34 },
	PageUp: { code: "PageUp", key: "PageUp", windowsVirtualKeyCode: 33 },
} as const;
export type Key = keyof typeof KEYS;
export const KEY_NAMES = Object.keys(KEYS) as [Key, ...Key[]];

const FAILURES: Readonly<Record<string, string>> = {
	stale: "That ref is from an earlier page or read; read the page again",
	disabled: "The control is disabled",
	covered: "Something covers the control, such as a dialog or banner; read the page and deal with that first",
	"not-a-field": "That control does not take a value",
	"no-option": "No option has that value or label",
};

export interface Snapshot {
	url: string;
	title: string;
	text: string;
	controls: string[];
	more: number;
}

export function profilesRoot(): string {
	return process.env.PI_BROWSER_PROFILES ?? join(homedir(), ".local", "share", "pi-browser", "profiles");
}

/**
 * The profile's folder, tied to the browser that first used it: another one may not be able to read its cookies.
 */
export function profile(name: string, path: string): string {
	if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new Error("A profile name is lowercase letters, digits and -");
	const folder = join(profilesRoot(), name);
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const meta = join(folder, "pi-profile.json");
	if (existsSync(meta)) {
		const owner = (JSON.parse(readFileSync(meta, "utf8")) as { browser: string }).browser;
		if (owner !== path) throw new Error(`Profile ${name} belongs to ${owner}; use that browser or another profile`);
	}
	return folder;
}

export function claim(folder: string, path: string): void {
	writeFileSync(join(folder, "pi-profile.json"), JSON.stringify({ browser: path }), { mode: 0o600 });
}

export class Browser {
	private readonly pipe: Pipe;
	private readonly temporary: string | undefined;
	private session = "";
	private target = "";

	private constructor(pipe: Pipe, temporary: string | undefined) {
		this.pipe = pipe;
		this.temporary = temporary;
	}

	static async start(engine: Engine, path: string, profileName?: string): Promise<Browser> {
		const folder = profileName === undefined ? undefined : profile(profileName, path);
		const temporary =
			folder === undefined && engine === "chromium" ? mkdtempSync(join(tmpdir(), "pi-browser-")) : undefined;
		const data = folder ?? temporary;
		const args = [
			...(engine === "chromium"
				? ["--headless=new", "--no-first-run", "--no-default-browser-check", "--password-store=basic"]
				: []),
			// A Mac's Keychain is locked to a server with no desktop session, and saved logins would be lost: cookies
			// are kept with the same weak protection as `basic` gives on Linux.
			...(engine === "chromium" && process.platform === "darwin" ? ["--use-mock-keychain"] : []),
			...(data === undefined ? [] : [`--user-data-dir=${data}`]),
		];
		const browser = new Browser(new Pipe(path, args), temporary);
		try {
			const { targetId } = await browser.pipe.send<{ targetId: string }>("Target.createTarget", {
				url: "about:blank",
			});
			await browser.attach(targetId);
			if (folder !== undefined) claim(folder, path);
		} catch (error) {
			await browser.close();
			throw new Error(
				`${path} did not start: ${(error as Error).message}. A Chromium build on Ubuntu may need an AppArmor profile for its sandbox.`,
			);
		}
		return browser;
	}

	get alive(): boolean {
		return this.pipe.alive;
	}

	private async attach(target: string): Promise<void> {
		const { sessionId } = await this.pipe.send<{ sessionId: string }>("Target.attachToTarget", {
			targetId: target,
			flatten: true,
		});
		this.target = target;
		this.session = sessionId;
		this.pipe.onEvent = (method, _params, session) => {
			// An open dialog would stall every later call.
			if (method === "Page.javascriptDialogOpening") {
				this.pipe.send("Page.handleJavaScriptDialog", { accept: false }, session).catch(() => {});
			}
		};
		await this.pipe.send("Page.enable", {}, sessionId);
		await this.pipe.send(
			"Emulation.setDeviceMetricsOverride",
			{ width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
			sessionId,
		);
	}

	private async run<T>(script: string, argument: object = {}): Promise<T> {
		const answer = await this.pipe.send<{ result: { value: T }; exceptionDetails?: { text: string } }>(
			"Runtime.evaluate",
			{ expression: `(${script})(${JSON.stringify(argument)})`, returnByValue: true },
			this.session,
		);
		if (answer.exceptionDetails) throw new Error(`The page script failed: ${answer.exceptionDetails.text}`);
		return answer.result.value;
	}

	/** Waits until the document has loaded; a page that never finishes is used as it is. */
	private async settle(): Promise<void> {
		const end = Date.now() + LOAD_MS;
		await delay(150);
		while (Date.now() < end) {
			try {
				if (await this.run<boolean>("() => document.readyState === 'complete'")) break;
			} catch {
				// The page is navigating and has no context to ask.
			}
			await delay(50);
		}
		await delay(100);
	}

	async goto(url: string): Promise<void> {
		if (!URL.canParse(url) || !["http:", "https:"].includes(new URL(url).protocol)) {
			throw new Error("Only http and https addresses can be opened");
		}
		const { errorText } = await this.pipe.send<{ errorText?: string }>("Page.navigate", { url }, this.session);
		if (errorText) throw new Error(`Could not open ${url}: ${errorText}`);
		await this.settle();
	}

	read(): Promise<Snapshot> {
		return this.run<Snapshot>(SNAPSHOT);
	}

	private check(answer: { error?: string; at?: string }): void {
		if (answer.error === "origin") throw new Error(`This credential is not for ${answer.at}; nothing was filled`);
		if (answer.error !== undefined) throw new Error(FAILURES[answer.error] ?? answer.error);
	}

	private async pages(): Promise<string[]> {
		const { targetInfos } = await this.pipe.send<{ targetInfos: { targetId: string; type: string }[] }>(
			"Target.getTargets",
		);
		return targetInfos.filter((info) => info.type === "page").map((info) => info.targetId);
	}

	async click(index: number): Promise<void> {
		const point = await this.run<{ x: number; y: number; error?: string }>(POINT, { index });
		this.check(point);
		const before = new Set(await this.pages());
		for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
			await this.pipe.send(
				"Input.dispatchMouseEvent",
				{ type, x: point.x, y: point.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 },
				this.session,
			);
		}
		await this.settle();
		// A click that opened a tab or popup moves there; a closed one moves back.
		const after = await this.pages();
		const opened = after.find((id) => !before.has(id));
		const next = opened ?? (after.includes(this.target) ? undefined : after.at(-1));
		if (next !== undefined) {
			await this.attach(next);
			await this.settle();
		}
	}

	async fill(index: number, value: string, origin?: string): Promise<void> {
		this.check(await this.run(FILL, { index, value, origin }));
	}

	async select(index: number, value: string): Promise<void> {
		this.check(await this.run(SELECT, { index, value }));
		await this.settle();
	}

	async press(key: Key): Promise<void> {
		for (const type of ["keyDown", "keyUp"]) {
			await this.pipe.send("Input.dispatchKeyEvent", { type, ...KEYS[key] }, this.session);
		}
		await this.settle();
	}

	onScreen(): Promise<string> {
		return this.run<string>(ON_SCREEN);
	}

	async screenshot(): Promise<string> {
		const { data } = await this.pipe.send<{ data: string }>(
			"Page.captureScreenshot",
			{ format: "png" },
			this.session,
		);
		return data;
	}

	async close(): Promise<void> {
		await this.pipe.close();
		if (this.temporary !== undefined)
			rmSync(this.temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	}

	kill(): void {
		this.pipe.kill();
		if (this.temporary !== undefined)
			rmSync(this.temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	}
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
