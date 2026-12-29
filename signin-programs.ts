// What remote sign-in runs besides the browser, and where each project says how to get it.
import { type Config, novnc, resolve } from "./config.ts";

export type Missing = { name: string; details: string };

const PROGRAMS = [
	{ name: "Xvfb", details: "https://www.x.org/releases/current/doc/man/man1/Xvfb.1.xhtml" },
	{ name: "x11vnc", details: "https://github.com/LibVNC/x11vnc" },
	{ name: "websockify", details: "https://github.com/novnc/websockify" },
];
const VIEWER = { name: "noVNC", details: "https://github.com/novnc/noVNC" };

/** The virtual screen shows X11 programs, which browsers are on Linux alone. */
export function signInSupported(platform: string = process.platform): boolean {
	return platform === "linux";
}

export function missingForSignIn(config: Config): Missing[] {
	const missing = PROGRAMS.filter((program) => resolve(program.name) === undefined);
	return novnc(config) === undefined ? [...missing, VIEWER] : missing;
}
