// What the server and the page both name: the route a new credential comes in by.
import { browserPlugin } from "./plugin.ts";

/** PUT, by an owner: a credential's value goes in here and into the vault, never through a plugin call or a tool. */
export const CREDENTIAL = browserPlugin.route("credential");
export const SOURCE_HEADER = "x-browser-source";
export const CREDENTIAL_NAME = /^[A-Za-z0-9_.-]{1,60}$/;
export const MAX_VALUE = 4096;
