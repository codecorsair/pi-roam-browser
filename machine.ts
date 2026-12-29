// What the settings show of this machine: the browsers it has and which the agents get.
import { type Config, chromiums, type Engine, executable, found, label, loadConfig, resolve } from "./config.ts";
import { asset, BLOOD_VERSION } from "./install.ts";
import { type Missing, missingForSignIn, signInSupported } from "./signin-programs.ts";

export type Listed = { engine: Engine; name: string; path: string };

export type Machine = {
	/** Every browser found here, and the one set by hand. */
	browsers: Listed[];
	/** The path of the one agents get when they name none; "" when there is none. */
	used: string;
	/** Nothing is chosen in the config file, so the plugin picks. */
	automatic: boolean;
	/** Blood is not here and can be installed. */
	suggestBlood: boolean;
	release: string;
	/** A path of the kind this system has, shown as the hint for typing one. */
	example: string;
	/** Whether remote sign-in can work on this system at all. */
	signInSupported: boolean;
	/** What remote sign-in lacks here. */
	missing: Missing[];
	/** Why the config file cannot be read, else "". */
	problem: string;
	credentials: { name: string; origin: string }[];
};

function path(engine: Engine, config: Config): string {
	try {
		return executable(engine, config);
	} catch {
		return "";
	}
}

export function look(): Machine {
	let config: Config = {};
	let problem = "";
	try {
		config = loadConfig();
	} catch (error) {
		problem = (error as Error).message;
	}
	const blood = path("blood", config);
	const browsers: Listed[] = blood === "" ? [] : [{ engine: "blood", name: "Blood Browser", path: blood }];
	for (const { name, path } of chromiums()) {
		browsers.push({ engine: "chromium", name, path });
	}
	const own = config.chromium === undefined ? undefined : resolve(config.chromium);
	if (own !== undefined && !browsers.some((browser) => browser.path === own)) {
		browsers.push({ engine: "chromium", name: label(own), path: own });
	}
	const wanted = config.default ?? (blood === "" ? "chromium" : "blood");
	return {
		browsers,
		used: path(wanted, config) || path("chromium", config),
		automatic: config.default === undefined && config.chromium === undefined,
		suggestBlood: !found("blood", config) && asset() !== undefined,
		release: BLOOD_VERSION,
		example:
			process.platform === "win32"
				? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
				: process.platform === "darwin"
					? "/Applications/Google Chrome.app"
					: "/usr/bin/google-chrome",
		signInSupported: signInSupported(),
		missing: signInSupported() ? missingForSignIn(config) : [],
		problem,
		credentials: [],
	};
}
