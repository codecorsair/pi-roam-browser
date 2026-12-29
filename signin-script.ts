// The remote sign-in helper, run as `node --input-type=module -e` so no file path is needed. It owns the virtual screen,
// the VNC server and the browser, and ends them when its input closes (so also when Pi's worker dies), when the browser
// window is closed, or when its time is up. Everything listens on 127.0.0.1.
export const SIGNIN_SCRIPT = `
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const config = JSON.parse(process.argv[1]);
const work = mkdtempSync(join(tmpdir(), "pi-signin-"));
const others = [];
let browser;
let ending = false;

async function end(error) {
	if (ending) return;
	ending = true;
	if (error) console.log(JSON.stringify({ error }));
	// The browser first, while its display is there, so it writes its cookies.
	if (browser && browser.exitCode === null && browser.signalCode === null) {
		const gone = new Promise((resolve) => browser.once("exit", resolve));
		browser.kill("SIGTERM");
		const timer = setTimeout(() => browser.kill("SIGKILL"), 5000);
		await gone;
		clearTimeout(timer);
	}
	// Wait for each, so the ports are free when the caller is told it stopped.
	for (const child of others.reverse()) {
		if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) continue;
		const gone = new Promise((resolve) => child.once("exit", resolve));
		child.kill("SIGTERM");
		const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
		await gone;
		clearTimeout(timer);
	}
	rmSync(work, { recursive: true, force: true });
	process.exit(error ? 1 : 0);
}
process.stdin.on("end", () => end()).resume();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => end());

function start(command, args, options = { stdio: "ignore" }) {
	const child = spawn(command, args, options);
	child.on("error", () => end(command + " could not be started; is it installed?"));
	child.on("exit", () => end(command + " exited"));
	others.push(child);
	return child;
}
const listening = (port) => new Promise((resolve) => {
	const socket = createConnection({ host: "127.0.0.1", port });
	socket.once("connect", () => { socket.destroy(); resolve(true); });
	socket.once("error", () => resolve(false));
});
async function waitFor(port) {
	for (let i = 0; i < 100; i++) {
		if (await listening(port)) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error("nothing listened on port " + port);
}

try {
	const port = config.port;
	for (const taken of [port, port + 1]) {
		if (await listening(taken)) throw new Error("port " + taken + " is in use");
	}
	const xvfb = start("Xvfb", ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
	const display = ":" + await new Promise((resolve) => xvfb.stdio[3].once("data", (data) => resolve(String(data).trim())));
	// VNC uses at most eight password characters.
	const password = randomBytes(6).toString("base64url");
	const passwordFile = join(work, "vncpass");
	execFileSync("x11vnc", ["-storepasswd", password, passwordFile], { stdio: "ignore" });
	start("x11vnc", ["-display", display, "-localhost", "-rfbport", String(port + 1), "-rfbauth", passwordFile, "-forever", "-shared", "-noipv6", "-quiet"]);
	await waitFor(port + 1);
	start("websockify", ["--web", config.viewer, "127.0.0.1:" + port, "127.0.0.1:" + (port + 1)]);
	await waitFor(port);
	const env = { ...process.env, DISPLAY: display };
	delete env.WAYLAND_DISPLAY;
	// No debugging port or pipe: nothing automates the browser while a person signs in.
	browser = spawn(config.browser, [
		"--user-data-dir=" + config.folder, "--no-first-run", "--no-default-browser-check", "--password-store=basic",
		"--window-position=0,0", "--window-size=1280,800", config.url,
	], { stdio: "ignore", env });
	browser.on("error", () => end("the browser could not be started"));
	browser.on("exit", () => end());
	await new Promise((resolve) => setTimeout(resolve, 1500));
	if (browser.exitCode !== null) throw new Error("the browser closed at once; is the profile already open?");
	setTimeout(() => end(), config.minutes * 60000);
	console.log(JSON.stringify({ password }));
} catch (error) {
	await end(error.message);
}
`;
