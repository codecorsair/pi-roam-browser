// Starts and stops the remote sign-in helper. One at a time per session.
import { type ChildProcess, spawn } from "node:child_process";
import { claim, profile } from "./browser.ts";
import { executable, loadConfig, novnc } from "./config.ts";
import { missingForSignIn, signInSupported } from "./signin-programs.ts";
import { SIGNIN_SCRIPT } from "./signin-script.ts";

export interface SignInRequest {
	readonly url: string;
	readonly profile: string;
	readonly minutes: number;
	readonly port: number;
}

export type SignInStarted = {
	readonly address: string;
	readonly password: string;
	readonly tunnel: string;
	readonly port: number;
};

export class SignIn {
	private child: ChildProcess | undefined;

	get running(): boolean {
		return this.child !== undefined && this.child.exitCode === null && this.child.signalCode === null;
	}

	async start({ url, profile: name, minutes, port }: SignInRequest): Promise<SignInStarted> {
		if (this.running) throw new Error("A remote sign-in is already running; stop it first");
		if (!URL.canParse(url) || !["http:", "https:"].includes(new URL(url).protocol)) {
			throw new Error("Only http and https addresses can be opened");
		}
		if (!signInSupported()) throw new Error("Remote sign-in works only where Pi runs on Linux");
		const config = loadConfig();
		const missing = missingForSignIn(config);
		if (missing.length > 0) {
			const links = missing.map(({ name, details }) => `${name} (${details})`).join(", ");
			throw new Error(`Remote sign-in needs ${links}; Settings → Agent tools → Browser shows what is missing`);
		}
		const viewer = novnc(config)!;
		const browser = executable("chromium", config);
		const folder = profile(name, browser);
		const settings = JSON.stringify({ url, minutes, port, browser, folder, viewer });
		const child = spawn(process.execPath, ["--input-type=module", "-e", SIGNIN_SCRIPT, "--", settings], {
			stdio: ["pipe", "pipe", "ignore"],
		});
		this.child = child;
		const password = await new Promise<string>((resolve, reject) => {
			let out = "";
			child.stdout!.on("data", (data: Buffer) => {
				out += data.toString();
				const line = out.indexOf("\n");
				if (line === -1) return;
				const answer = JSON.parse(out.slice(0, line)) as { password?: string; error?: string };
				if (answer.password !== undefined) resolve(answer.password);
				else reject(new Error(`Remote sign-in did not start: ${answer.error}`));
			});
			child.once("error", reject);
			child.once("exit", () => reject(new Error("Remote sign-in did not start")));
		});
		claim(folder, browser);
		return {
			address: `http://localhost:${port}/vnc.html?autoconnect=true&resize=scale`,
			password,
			tunnel: `ssh -L ${port}:127.0.0.1:${port} <this machine>`,
			port,
		};
	}

	/** Closes the browser and the screen; true when one was running. */
	async stop(): Promise<boolean> {
		const child = this.child;
		if (!child || !this.running) return false;
		const gone = new Promise((resolve) => child.once("exit", resolve));
		child.stdin!.end();
		await gone;
		return true;
	}
}
