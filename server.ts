// The browser tools' switches and the machine's browsers, on the server.
import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, Http, OneThing } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { resolve, save } from "./config.ts";
import { BROWSER_SWITCHES, Browsers, BrowserToolsKind } from "./contract.ts";
import { CREDENTIAL_ROUTE, CredentialStore, serveCredentialStore, takeCredential } from "./credentials.ts";
import { installBlood } from "./install.ts";
import { look } from "./machine.ts";
import { browserPlugin } from "./plugin.ts";
import { serveSessions } from "./sessions.ts";

const Switches = browserPlugin.thingValue(BrowserToolsKind, "switches", switchesValue(BROWSER_SWITCHES));

export default defineFacet((host, facet) => {
	serveToolSwitches(host, BrowserToolsKind, BROWSER_SWITCHES, Switches);
	serveCredentialStore(host);
	serveSessions(host);
	facet.contribute(Http, { routes: { [CREDENTIAL_ROUTE]: { handler: takeCredential } } });
	host.serve(
		Browsers,
		(_params, _principal, _admitted, self) => {
			// Counts changes, so the machine is looked at again for whoever follows it.
			const changes = self.writable(0);
			const again = () => changes.set(changes.value + 1);
			const secrets = self.get(Secrets, {});
			const store = self.get(CredentialStore, {});
			const holder = self.get(OneThing, { kind: BrowserToolsKind.name });
			return {
				machine: self.derive([changes, store.items], ([, items]) => ({
					...look(),
					credentials: items.map(({ name, origin }) => ({ name, origin })),
				})),
				select: async ({ engine, path }) => {
					if (engine === "chromium" && resolve(path) === undefined) {
						throw invalid("args", `${path} is not a program on this machine`);
					}
					if (engine === "auto") save({ default: undefined, chromium: undefined });
					else if (engine === "blood") save({ default: engine });
					else save({ default: engine, chromium: path });
					again();
					return null;
				},
				install: async () => {
					await installBlood().catch((error: Error) => {
						throw invalid("args", error.message);
					});
					// A Blood path set by hand would hide the one just installed.
					save({ blood: undefined });
					again();
					return null;
				},
				refresh: async () => {
					again();
					return null;
				},
				removeCredential: async ({ name }, ctx) => {
					await store.remove({ name }, ctx);
					const thing = holder.thing.value;
					if (thing) await secrets.keepOnly({ thing, tokens: store.items.value.map((item) => item.token) }, ctx);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);
});
