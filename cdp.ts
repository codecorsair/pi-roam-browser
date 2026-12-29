// A browser driven over `--remote-debugging-pipe`: no port is opened, so nothing else on the machine can drive it, and
// it exits when this process does.
import { type ChildProcess, spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

const CALL_MS = 30_000;

interface Waiting {
	readonly resolve: (result: never) => void;
	readonly reject: (error: Error) => void;
	readonly timer: NodeJS.Timeout;
}

export class Pipe {
	private readonly child: ChildProcess;
	private readonly waiting = new Map<number, Waiting>();
	private next = 0;
	private rest: Buffer[] = [];
	private over = false;
	onEvent: (method: string, params: Record<string, unknown>, session: string | undefined) => void = () => {};
	readonly exited: Promise<void>;

	constructor(path: string, args: readonly string[]) {
		this.child = spawn(path, [...args, "--remote-debugging-pipe"], {
			stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
		});
		this.exited = new Promise((resolve) => {
			const end = () => {
				this.over = true;
				for (const waiting of this.waiting.values()) {
					clearTimeout(waiting.timer);
					waiting.reject(new Error("The browser exited"));
				}
				this.waiting.clear();
				resolve();
			};
			this.child.once("exit", end);
			this.child.once("error", end);
		});
		(this.child.stdio[3] as Writable).on("error", () => {});
		(this.child.stdio[4] as Readable).on("data", (chunk: Buffer) => this.read(chunk));
	}

	get alive(): boolean {
		return !this.over;
	}

	private read(chunk: Buffer): void {
		let start = 0;
		for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
			this.rest.push(chunk.subarray(start, end));
			this.receive(Buffer.concat(this.rest).toString("utf8"));
			this.rest = [];
			start = end + 1;
		}
		if (start < chunk.length) this.rest.push(chunk.subarray(start));
	}

	private receive(text: string): void {
		const message = JSON.parse(text) as {
			id?: number;
			result?: unknown;
			error?: { message: string };
			method?: string;
			params?: Record<string, unknown>;
			sessionId?: string;
		};
		if (message.id === undefined) {
			this.onEvent(message.method ?? "", message.params ?? {}, message.sessionId);
			return;
		}
		const waiting = this.waiting.get(message.id);
		if (waiting === undefined) return;
		this.waiting.delete(message.id);
		clearTimeout(waiting.timer);
		if (message.error) waiting.reject(new Error(message.error.message));
		else waiting.resolve(message.result as never);
	}

	send<T = Record<string, unknown>>(method: string, params: object = {}, session?: string): Promise<T> {
		if (this.over) return Promise.reject(new Error("The browser exited"));
		const id = ++this.next;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.waiting.delete(id);
				reject(new Error(`The browser did not answer ${method}`));
			}, CALL_MS);
			this.waiting.set(id, { resolve, reject, timer });
			const message = { id, method, params, ...(session === undefined ? {} : { sessionId: session }) };
			(this.child.stdio[3] as Writable).write(`${JSON.stringify(message)}\0`);
		});
	}

	/** Asks the browser to close, so it writes its cookies; kills it if it does not. */
	async close(): Promise<void> {
		if (this.over) return;
		this.send("Browser.close").catch(() => {});
		const timer = setTimeout(() => this.child.kill("SIGKILL"), 5_000);
		await this.exited;
		clearTimeout(timer);
	}

	kill(): void {
		this.child.kill("SIGKILL");
	}
}
