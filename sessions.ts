// The server's browsers, one per session and conversation, driven for the session's worker. The vault is read here, at
// the moment of a fill.
import {
	allow,
	type Context,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { AgentBrowser, type Lookup } from "./agent-browser.ts";
import type { Key } from "./browser.ts";
import { loadConfig, secret } from "./config.ts";
import { BrowserSessions, BrowserToolsKind } from "./contract.ts";
import { CredentialStore } from "./credentials.ts";
import { SignIn } from "./signin.ts";

export function serveSessions(host: FacetHost<PiRoamPrincipal>): void {
	const browsers = new Map<string, AgentBrowser>();
	/** The last call of each conversation: the next waits for it, so two never start two browsers. */
	const calls = new Map<string, Promise<unknown>>();
	const signIn = new SignIn();
	// The browsers' pipes close with the server; this covers an orderly exit.
	process.once("exit", () => {
		for (const browser of browsers.values()) browser.kill();
	});

	host.serve(
		BrowserSessions,
		(_params, _principal, { session }, self) => {
			const secrets = self.get(Secrets, {});
			const store = self.get(CredentialStore, {});
			const holder = self.get(OneThing, { kind: BrowserToolsKind.name });
			// The vault's credential of that name, else the config file's.
			const lookup =
				(ctx: Context): Lookup =>
				async (name) => {
					const entry = await store.find({ name }, ctx);
					const thing = holder.thing.value;
					if (entry === null || !thing) {
						try {
							return secret(name, loadConfig());
						} catch (error) {
							const saved = store.items.value.map((item) => item.name).join(", ");
							throw new Error(`${(error as Error).message}. Saved in Settings: ${saved || "none"}`);
						}
					}
					const bytes = await secrets.get({ thing, token: entry.token }, ctx);
					try {
						return { value: new TextDecoder().decode(bytes), origin: entry.origin };
					} finally {
						bytes.fill(0);
					}
				};
			// A failure reaches the agent with its words, and no credential in them.
			const run = <T>(conversation: string, act: (browser: AgentBrowser) => Promise<T>): Promise<T> => {
				const key = `${session}:${conversation}`;
				const browser = browsers.get(key) ?? new AgentBrowser();
				browsers.set(key, browser);
				const call = (calls.get(key) ?? Promise.resolve()).then(async () => {
					try {
						return await act(browser);
					} catch (error) {
						throw invalid("args", browser.redact((error as Error).message));
					}
				});
				calls.set(
					key,
					call.catch(() => {}),
				);
				return call;
			};
			return {
				open: ({ conversation, url, browser, profile }) => run(conversation, (b) => b.open(url, browser, profile)),
				read: ({ conversation, offset }) => run(conversation, (b) => b.read(offset)),
				click: ({ conversation, ref }) => run(conversation, (b) => b.click(ref)),
				fill: ({ conversation, ref, value, secret: name }, ctx: Ctx) =>
					run(conversation, (b) => b.fill(ref, value, name, lookup(ctx))),
				select: ({ conversation, ref, value }) => run(conversation, (b) => b.select(ref, value)),
				press: ({ conversation, key }) => run(conversation, (b) => b.press(key as Key)),
				screenshot: ({ conversation }) => run(conversation, (b) => b.screenshot()),
				close: ({ conversation }) =>
					run(conversation, async (b) => {
						await b.close();
						return null;
					}),
				signin: ({ conversation, url, profile, minutes, port }) =>
					run(conversation, async (b) => {
						// This conversation's own browser may hold the profile.
						await b.close();
						return signIn.start({ url, profile, minutes, port });
					}),
				signinStop: () => signIn.stop(),
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("browser: a session's agents only"),
				),
		},
	);
}
