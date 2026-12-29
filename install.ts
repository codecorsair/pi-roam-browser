// Downloads the pinned Blood Browser release, when a person presses Install in Settings. The checksums are part of the plugin, so what
// is run is what was reviewed, whatever the release page serves later.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { managedBlood } from "./config.ts";

export const BLOOD_VERSION = "0.1.12";
const RELEASES = `https://github.com/context-dot-dev/blood-browser/releases/download/v${BLOOD_VERSION}`;
const MOST_BYTES = 100_000_000;

export interface Asset {
	readonly name: string;
	readonly sha256: string;
}

const ASSETS: Readonly<Record<string, Asset>> = {
	"linux-x64": {
		name: "blood-browser-linux-x64.gz",
		sha256: "8671c280575f8b568869f02c2dc51c84338bcbe4a8cd6ff359641ea9d3a6fd2c",
	},
	"linux-arm64": {
		name: "blood-browser-linux-arm64.gz",
		sha256: "8280d911ca4b123d770bdae730066028b949377da358ce9e8a40d217397af449",
	},
	"darwin-arm64": {
		name: "blood-browser-macos-arm64.gz",
		sha256: "e8fdd3185fa9eb95e19add2e6353cba49a078b5eebcf002f58f352f638d185bd",
	},
};

/** The release file for this machine, or undefined where Blood publishes none. */
export function asset(platform = `${process.platform}-${process.arch}`): Asset | undefined {
	return ASSETS[platform];
}

/** Renders a snippet offline, so a build this system cannot run (old glibc, older CPU) is not installed. */
async function runs(path: string): Promise<void> {
	const failed = "The downloaded Blood Browser does not run on this machine; nothing was installed";
	const { stdout } = await promisify(execFile)(path, ["text", "--html", "<p>pi-check</p>"], { timeout: 30_000 }).catch(
		(error: Error & { signal?: string; stderr?: string }) => {
			const why = error.stderr?.trim().split("\n")[0] || error.signal || error.message;
			throw new Error(`${failed} (${why.slice(0, 200)})`);
		},
	);
	if (!stdout.includes("pi-check")) throw new Error(failed);
}

/** Downloads, verifies and installs Blood; answers its path. */
export async function installBlood(
	file: Asset | undefined = asset(),
	get: (url: string) => Promise<Response> = (url) => fetch(url, { signal: AbortSignal.timeout(180_000) }),
): Promise<string> {
	if (file === undefined) throw new Error("Blood Browser publishes no build for this machine");
	const response = await get(`${RELEASES}/${file.name}`);
	if (!response.ok) throw new Error(`Downloading Blood Browser failed: ${response.status}`);
	const packed = Buffer.from(await response.arrayBuffer());
	const sha256 = createHash("sha256").update(packed).digest("hex");
	if (sha256 !== file.sha256) throw new Error("The download does not match its checksum; nothing was installed");
	const path = managedBlood();
	mkdirSync(dirname(path), { recursive: true });
	// Written beside and renamed, so another session never runs half a file.
	const partial = join(dirname(path), `.partial-${process.pid}`);
	try {
		writeFileSync(partial, gunzipSync(packed, { maxOutputLength: MOST_BYTES }));
		chmodSync(partial, 0o755);
		await runs(partial);
		renameSync(partial, path);
	} finally {
		rmSync(partial, { force: true });
	}
	return path;
}
