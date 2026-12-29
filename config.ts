// The browsers this machine has and the credentials agents may fill, from ~/.config/pi/browser.json. Read at each use, so
// an edit applies without a restart.
import {
	accessSync,
	constants,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

export type Engine = "blood" | "chromium";

interface SecretSource {
	readonly origin?: unknown;
	readonly env?: unknown;
	readonly file?: unknown;
	readonly key?: unknown;
}

export interface Config {
	readonly default?: Engine;
	/** Paths of the two executables; found on this machine where left out. */
	readonly blood?: string;
	readonly chromium?: string;
	/** The folder holding noVNC's vnc.html, where it is not one of the usual ones. */
	readonly novnc?: string;
	readonly secrets?: Readonly<Record<string, SecretSource>>;
}

/** Any Chromium-based browser will do; the first found is used. */
const CANDIDATES: Readonly<Record<Engine, readonly string[]>> = {
	blood: ["~/.local/bin/blood-browser", "blood-browser"],
	chromium: [
		"~/.local/bin/chromium",
		"chromium",
		"chromium-browser",
		"google-chrome-stable",
		"google-chrome",
		"vivaldi-stable",
		"vivaldi",
		"brave-browser",
		"microsoft-edge",
	],
};

function dataRoot(): string {
	return join(homedir(), ".local", "share", "pi-browser");
}

/** Where the plugin installs Blood itself, and the version it installs. */
export function managedBlood(): string {
	return join(dataRoot(), "blood", "0.1.12", "blood-browser");
}

export function expand(path: string): string {
	return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function configPath(): string {
	return process.env.PI_BROWSER_CONFIG ?? join(homedir(), ".config", "pi", "browser.json");
}

function readPrivate(path: string): string {
	const stats = statSync(path);
	if (!stats.isFile() || stats.size > 64_000) throw new Error(`${path} is not a small regular file`);
	if (stats.mode & 0o077) throw new Error(`${path} must be readable by its owner only (chmod 600)`);
	return readFileSync(path, "utf8");
}

export function loadConfig(path = configPath()): Config {
	let text: string;
	try {
		text = readPrivate(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw error;
	}
	// The parse error would quote the file, so it is not passed on.
	try {
		return JSON.parse(text) as Config;
	} catch {
		throw new Error(`${path} is not valid JSON`);
	}
}

function runnable(path: string): string | undefined {
	try {
		accessSync(path, constants.X_OK);
		const real = realpathSync(path);
		return statSync(real).isFile() ? real : undefined;
	} catch {
		return undefined;
	}
}

/** The runnable file a name or path stands for. A snap's launcher resolves to snap itself, which hides our profiles. */
export function resolve(name: string): string | undefined {
	const full = expand(name);
	const paths = full.includes("/") ? [full] : (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, full));
	for (const path of paths) {
		const real = runnable(path);
		if (real !== undefined && !real.endsWith("/snap")) return real;
	}
	return undefined;
}

/** The executable for `engine`: the configured one, else the first found. */
export function executable(engine: Engine, config: Config): string {
	const configured = config[engine];
	const own = engine === "blood" ? [managedBlood()] : [];
	const names = configured === undefined ? [...CANDIDATES[engine], ...own] : [configured];
	for (const name of names) {
		const path = resolve(name);
		if (path !== undefined) return path;
	}
	if (configured !== undefined) throw new Error(`${configured} is not an executable`);
	throw new Error(
		engine === "blood"
			? "Blood Browser is not installed; it can be added in Settings → Browsers"
			: "No Chromium-based browser was found; set one in Settings → Browsers",
	);
}

/** Every Chromium-based browser found on this machine, once each. */
export function chromiums(): { readonly name: string; readonly path: string }[] {
	const seen = new Map<string, string>();
	for (const name of CANDIDATES.chromium) {
		const path = resolve(name);
		if (path !== undefined && !seen.has(path)) seen.set(path, name.slice(name.lastIndexOf("/") + 1));
	}
	return [...seen].map(([path, name]) => ({ name, path }));
}

/** Sets or, given undefined, removes settings in the config file, keeping the rest of it, credentials included. */
export function save(change: { [key in "default" | "blood" | "chromium"]?: string | undefined }): void {
	const path = configPath();
	const next: Record<string, unknown> = { ...loadConfig(path) };
	for (const [key, value] of Object.entries(change)) {
		if (value === undefined) delete next[key];
		else next[key] = value;
	}
	mkdirSync(dirname(path), { recursive: true });
	const partial = `${path}.${process.pid}`;
	writeFileSync(partial, `${JSON.stringify(next, null, "\t")}\n`, { mode: 0o600 });
	renameSync(partial, path);
}

/** Where systems and manual installs put noVNC's web files. */
const NOVNC = [
	"/usr/share/novnc",
	"/usr/share/webapps/novnc",
	"/usr/local/share/novnc",
	"/opt/novnc",
	"~/.local/share/novnc",
];

export function novnc(config: Config): string | undefined {
	const folders = config.novnc === undefined ? NOVNC : [config.novnc];
	return folders.map(expand).find((folder) => existsSync(join(folder, "vnc.html")));
}

export function found(engine: Engine, config: Config): boolean {
	try {
		executable(engine, config);
		return true;
	} catch {
		return false;
	}
}

/** The one origin a credential may be filled on: exact, and HTTPS unless it is this machine. */
export function checkOrigin(name: string, origin: unknown): string {
	if (typeof origin !== "string" || !URL.canParse(origin) || new URL(origin).origin !== origin) {
		throw new Error(`${name}: "origin" must be an exact origin such as https://example.com`);
	}
	const { protocol, hostname } = new URL(origin);
	if (protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
		throw new Error(`${name}: plain HTTP is only allowed for this machine`);
	}
	return origin;
}

/** A credential's value and the one origin it may be filled on. Errors never quote a value. */
export function secret(name: string, config: Config): { readonly value: string; readonly origin: string } {
	const source = config.secrets?.[name];
	if (source === undefined) {
		const names = Object.keys(config.secrets ?? {});
		throw new Error(`No credential named ${name}. Configured: ${names.join(", ") || "none"} (${configPath()})`);
	}
	const { env, file, key } = source;
	const origin = checkOrigin(name, source.origin);
	let value: unknown;
	if (typeof env === "string") {
		value = process.env[env];
	} else if (typeof file === "string") {
		const text = readPrivate(expand(file));
		if (typeof key === "string") {
			try {
				value = (JSON.parse(text) as Record<string, unknown>)[key];
			} catch {
				throw new Error(`${name}: the credential file is not JSON`);
			}
		} else {
			value = text.replace(/\r?\n$/, "");
		}
	} else {
		throw new Error(`${name}: needs "env" or "file"`);
	}
	if (typeof value !== "string" || value === "") throw new Error(`${name}: the value is missing or empty`);
	return { value, origin };
}
