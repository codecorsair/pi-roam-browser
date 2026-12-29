// The browser tools kind (`jbcode.browser.tools`): which of the browser tools a session's agents get, one switch each.
// Data only: every facet imports it.
import { arr, bool, type IdOf, int, method, obj, oneOf, opt, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { browserPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The switches, each the last part of its tool's name, in the order Settings shows them. */
export const BROWSER_SWITCHES = [
	"open",
	"read",
	"click",
	"fill",
	"select",
	"press",
	"screenshot",
	"close",
	"signin",
	"signin-stop",
] as const;

export const BrowserToolsKind = browserPlugin.thing("tools", toolSwitches(BROWSER_SWITCHES, "Browser"));

export type BrowserToolsId = IdOf<typeof BrowserToolsKind>;

const Machine = obj({
	browsers: arr(obj({ engine: oneOf("blood", "chromium"), name: str(), path: str() })),
	used: str(),
	automatic: bool(),
	suggestBlood: bool(),
	release: str(),
	example: str(),
	signInSupported: bool(),
	missing: arr(obj({ name: str(), details: str() })),
	problem: str(),
	/** Those kept in the vault; never a value. */
	credentials: arr(obj({ name: str(), origin: str() })),
});

/**
 * This machine's browsers, for Pi's owners only (`admitOwner`): a path set here is a program Pi runs. Not a thing:
 * the tools' switches can differ per place, the machine's browsers cannot.
 */
export const Browsers = browserPlugin.remote("browsers", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { machine: Machine },
	methods: {
		/** The browser agents get when they name none; "auto" lets the plugin pick again. */
		select: method(obj({ engine: oneOf("auto", "blood", "chromium"), path: str({ max: 500 }) })),
		/** Downloads the pinned Blood release. */
		install: method(),
		/** Looks at the machine again. */
		refresh: method(),
		/** Forgets a credential and its value. One is added through the `credential` route. */
		removeCredential: method(obj({ name: str({ max: 60 }) })),
	},
});

const Conversation = str({ min: 1, max: 200 });
const Page = str();
const Ref = str({ max: 20 });

/**
 * The browsers, on the server, for a session's worker alone: the vault is read there, so the browsers live there. One
 * per conversation.
 */
export const BrowserSessions = browserPlugin.remote("sessions", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: {
		open: method(
			obj({ conversation: Conversation, url: str(), browser: opt(oneOf("blood", "chromium")), profile: opt(str()) }),
			Page,
		),
		read: method(obj({ conversation: Conversation, offset: int({ min: 0 }) }), Page),
		click: method(obj({ conversation: Conversation, ref: Ref }), Page),
		fill: method(obj({ conversation: Conversation, ref: Ref, value: opt(str()), secret: opt(str()) }), Page),
		select: method(obj({ conversation: Conversation, ref: Ref, value: str() }), Page),
		press: method(obj({ conversation: Conversation, key: str({ max: 20 }) }), Page),
		/** A PNG, base64. */
		screenshot: method(obj({ conversation: Conversation }), Page),
		close: method(obj({ conversation: Conversation })),
		signin: method(
			obj({ conversation: Conversation, url: str(), profile: str(), minutes: int(), port: int() }),
			obj({ address: str(), password: str(), tunnel: str(), port: int() }),
		),
		/** Whether one was running. */
		signinStop: method(obj({}), bool()),
	},
});
