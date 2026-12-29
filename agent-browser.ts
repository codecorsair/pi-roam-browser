// The browser one conversation holds, with the credentials it has used: what keeps them out of the agent's answers.
import { Browser, type Key } from "./browser.ts";
import { type Config, type Engine, executable, found, loadConfig, secret } from "./config.ts";

const IDLE_MS = 15 * 60_000;
const TEXT_PAGE = 8_000;
const LINE = 400;

/** The ways a value shows up in a page or an address: as is, with its spaces collapsed, and URL or form encoded. */
function forms(value: string): string[] {
	const encoded = encodeURIComponent(value);
	const form = new URLSearchParams({ v: value }).toString().slice(2);
	return [value, value.replace(/\s+/g, " ").trim(), encoded, form].filter((text) => text !== "");
}

const clip = (line: string) => (line.length > LINE ? `${line.slice(0, LINE)}…` : line);

export type Lookup = (name: string) => Promise<{ readonly value: string; readonly origin: string }>;

/** The config file's credentials: files and environment variables. */
const fromFile: Lookup = async (name) => secret(name, loadConfig());

export class AgentBrowser {
	private browser: Browser | undefined;
	private kind = "";
	private readonly used = new Set<string>();
	private idle: NodeJS.Timeout | undefined;

	private touch(): void {
		clearTimeout(this.idle);
		this.idle = setTimeout(() => void this.close(), IDLE_MS);
		this.idle.unref();
	}

	private current(): Browser {
		if (!this.browser?.alive) throw new Error("No page is open; call open first");
		this.touch();
		return this.browser;
	}

	/** Replaces values of used credentials in anything the agent gets back. */
	redact(text: string): string {
		let out = text;
		// Longest first, so one form containing another is replaced whole.
		const all = [...this.used].flatMap(forms).sort((a, b) => b.length - a.length);
		for (const value of all) out = out.replaceAll(value, "[redacted]");
		return out;
	}

	/**
	 * Opens `url`. With no browser named, Chromium stands in for a chosen Blood that is missing or will not start, and
	 * the answer says why. A named one is used or the call fails.
	 */
	async open(url: string, engine?: Engine, profile?: string): Promise<string> {
		const config = loadConfig();
		// Unchosen: Blood where it is installed, else Chromium.
		const wanted = engine ?? config.default ?? (found("blood", config) ? "blood" : "chromium");
		let note = "";
		try {
			await this.start(wanted, profile, config);
		} catch (error) {
			if (engine !== undefined || wanted !== "blood") throw error;
			const why = (error as Error).message;
			try {
				await this.start("chromium", profile, config);
			} catch (second) {
				throw new Error(`${why}\nChromium could not be used instead: ${(second as Error).message}`);
			}
			note = `(Opened with Chromium, not Blood: ${why})\n`;
		}
		await this.browser!.goto(url);
		return note + (await this.read(0));
	}

	private async start(engine: Engine, profile: string | undefined, config: Config): Promise<void> {
		const path = executable(engine, config);
		const kind = JSON.stringify([path, profile ?? null]);
		if (!this.browser?.alive || this.kind !== kind) {
			await this.close();
			this.browser = await Browser.start(engine, path, profile);
			this.kind = kind;
		}
		this.touch();
	}

	async read(offset: number): Promise<string> {
		const page = await this.current().read();
		// Blanked while whole, then cut: a cut credential would not be recognized.
		const text = this.redact(page.text);
		const end = offset + TEXT_PAGE;
		return [
			clip(this.redact(`${page.title} <${page.url}>`)),
			"",
			"Controls:",
			...page.controls.map((control) => clip(this.redact(control))),
			...(page.more > 0 ? [`(${page.more} more controls not listed)`] : []),
			"",
			"Text:",
			text.slice(offset, end),
			...(end < text.length ? [`(more: read with offset ${end})`] : []),
		].join("\n");
	}

	private index(ref: string): number {
		const match = /^e([1-9]\d*)$/.exec(ref);
		if (!match) throw new Error("A ref looks like e3 and comes from open or read");
		return Number(match[1]) - 1;
	}

	async click(ref: string): Promise<string> {
		await this.current().click(this.index(ref));
		return this.read(0);
	}

	async fill(
		ref: string,
		value: string | undefined,
		credential: string | undefined,
		lookup: Lookup = fromFile,
	): Promise<string> {
		if ((value === undefined) === (credential === undefined)) throw new Error("Pass exactly one of value or secret");
		const browser = this.current();
		if (credential === undefined) {
			await browser.fill(this.index(ref), value!);
			return `Filled ${ref}`;
		}
		const found = await lookup(credential);
		this.used.add(found.value);
		await browser.fill(this.index(ref), found.value, found.origin);
		return `Filled ${ref} with ${credential}`;
	}

	async select(ref: string, value: string): Promise<string> {
		await this.current().select(this.index(ref), value);
		return this.read(0);
	}

	async press(key: Key): Promise<string> {
		await this.current().press(key);
		return this.read(0);
	}

	async screenshot(): Promise<string> {
		const browser = this.current();
		if (this.used.size > 0) {
			const shown = await browser.onScreen();
			if ([...this.used].some((value) => shown.includes(value))) {
				throw new Error("A credential is visible on the page, so no screenshot was taken");
			}
		}
		return browser.screenshot();
	}

	async close(): Promise<void> {
		clearTimeout(this.idle);
		const browser = this.browser;
		this.browser = undefined;
		await browser?.close();
	}

	kill(): void {
		clearTimeout(this.idle);
		this.browser?.kill();
		this.browser = undefined;
	}
}
