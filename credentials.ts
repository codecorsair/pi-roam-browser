// Credentials entered in Settings: their names and origins here, their values in Pi's vault, bound to the Browser
// tools' seeded thing. Only the server reads a value, to fill it into a page.
import {
	arr,
	type Context,
	type Ctx,
	type FacetHost,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	type HttpRequest,
	type HttpResponse,
	OneThing,
	OwnerAccess,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { checkOrigin } from "./config.ts";
import { BrowserToolsKind } from "./contract.ts";
import { browserPlugin } from "./plugin.ts";
import { CREDENTIAL, CREDENTIAL_NAME, MAX_VALUE, SOURCE_HEADER } from "./shared.ts";

const Entry = obj({ name: str(), origin: str(), token: str() });

const Stored = browserPlugin.document("credentials", {
	schema: obj({ items: arr(Entry) }),
	version: 1,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ items: [] }),
});

export const CredentialStore = browserPlugin.local("credential-store", {
	version: 1,
	params: {},
	members: {
		/** By name. */
		items: arr(Entry),
		find: method(obj({ name: str() }), union([Entry, nul()])),
		put: method(Entry),
		remove: method(obj({ name: str() })),
	},
});

export function serveCredentialStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CredentialStore, (_params, self) => {
		const stored = self.document(Stored);
		const items = self.derive([stored], ([document]) => document.items);
		return {
			items,
			find: async ({ name }) => items.value.find((item) => item.name === name) ?? null,
			put: async (entry, ctx) => {
				await stored.change((draft) => {
					const others = draft.items.filter((item) => item.name !== entry.name);
					draft.items = [...others, entry].sort((a, b) => a.name.localeCompare(b.name));
				}, ctx);
				return null;
			},
			remove: async ({ name }, ctx) => {
				await stored.change((draft) => {
					draft.items = draft.items.filter((item) => item.name !== name);
				}, ctx);
				return null;
			},
		};
	});
}

/** The thing the values are bound to: the seeded Browser tools thing. */
async function holder(ctx: Context) {
	const one = await (ctx as Ctx).get(OneThing, { kind: BrowserToolsKind.name });
	return one.thing.value || undefined;
}

function answer(status: number, code: string): HttpResponse {
	return { kind: "json", status, headers: { "Cache-Control": "no-store" }, value: { code } };
}

/** `PUT`: `{ name, origin, value }` from the signed-in owner's own page. */
export async function takeCredential(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const caller = ctx.principal as PiRoamPrincipal | undefined;
	const owner =
		caller?.kind === "person" && (await ctx.get(OwnerAccess, { callerKey: callerKey(caller) })).owner.value;
	const sameSite =
		request.headers.get(SOURCE_HEADER) === "browser" &&
		request.headers.get("origin") === request.origin &&
		request.headers.get("content-type") === "application/json" &&
		!request.headers.has("content-encoding");
	if (!owner || !sameSite) return answer(403, "forbidden");
	let entry: { name: string; origin: string };
	let value: string;
	try {
		const body = (await request.json(4 * MAX_VALUE)) as { name?: unknown; origin?: unknown; value?: unknown };
		if (typeof body.name !== "string" || !CREDENTIAL_NAME.test(body.name)) return answer(400, "name");
		if (typeof body.value !== "string" || body.value === "" || body.value.length > MAX_VALUE) {
			return answer(400, "value");
		}
		entry = { name: body.name, origin: checkOrigin(body.name, body.origin) };
		value = body.value;
	} catch {
		// The error could quote the body, so it is not passed on.
		return answer(400, "origin");
	}
	const thing = await holder(ctx);
	if (thing === undefined) return answer(503, "unavailable");
	const secrets = await ctx.get(Secrets, {});
	const store = await ctx.get(CredentialStore, {});
	const bytes = new TextEncoder().encode(value);
	try {
		const token = await secrets.put({ thing, value: bytes }, ctx);
		await store.put({ ...entry, token }, ctx);
	} finally {
		bytes.fill(0);
	}
	// The value this one replaced, if any.
	await secrets.keepOnly({ thing, tokens: store.items.value.map((item) => item.token) }, ctx);
	return answer(200, "saved");
}

export const CREDENTIAL_ROUTE = `PUT ${CREDENTIAL}` as const;
