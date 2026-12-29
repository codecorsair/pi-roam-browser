// What the settings show of this machine: the browsers it has and which the agents get.
import { basename } from "node:path";
import { type Config, chromiums, type Engine, executable, found, loadConfig, resolve } from "./config.ts";
import { asset, BLOOD_VERSION } from "./install.ts";
import { type Missing, missingForSignIn } from "./signin-programs.ts";

const NAMES: Readonly<Record<string, string>> = {
	chromium: "Chromium",
	"chromium-browser": "Chromium",
	"google-chrome": "Google Chrome",
	"google-chrome-stable": "Google Chrome",
	vivaldi: "Vivaldi",
	"vivaldi-stable": "Vivaldi",
	"brave-browser": "Brave",
	"microsoft-edge": "Microsoft Edge",
};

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
		browsers.push({ engine: "chromium", name: NAMES[name] ?? name, path });
	}
	const own = config.chromium === undefined ? undefined : resolve(config.chromium);
	if (own !== undefined && !browsers.some((browser) => browser.path === own)) {
		browsers.push({ engine: "chromium", name: basename(own), path: own });
	}
	const wanted = config.default ?? (blood === "" ? "chromium" : "blood");
	return {
		browsers,
		used: path(wanted, config) || path("chromium", config),
		automatic: config.default === undefined && config.chromium === undefined,
		suggestBlood: !found("blood", config) && asset() !== undefined,
		release: BLOOD_VERSION,
		missing: missingForSignIn(config),
		problem,
		credentials: [],
	};
}
