// Under the Browser tools' switches, for owners: the browsers on this machine, which one agents get, and a suggestion
// to install Blood where it is missing. Nothing for anyone else.
import { Button, Field, Form, Input, Stack, Text } from "@earendil-works/elanor-react";
import { PAGE_SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	KeyIcon,
	PublicIcon,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMe,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Browsers } from "./contract.ts";
import { messages } from "./messages.ts";
import { CREDENTIAL, SOURCE_HEADER } from "./shared.ts";

const READ = ["machine"] as const;

type Problem = "signInAgain" | "bad_name" | "bad_origin" | "bad_value" | "saveFailed";

/** A path as a row shows it: short enough to leave its button room. */
const short = (path: string) =>
	path
		.replace(/^(\/home\/[^/]+|\/Users\/[^/]+|[A-Z]:\\Users\\[^\\]+)/i, "~")
		.replace(/(\.app)\/Contents\/MacOS\/.*$/, "$1")
		.replace(/\/\.local\/opt\//, "/…/");

export function BrowsersSettings() {
	const me = useMe();
	return me?.kind === "person" && me.owner ? <Owned /> : null;
}

function Owned() {
	const hold = useHeld(Browsers, {}, READ);
	const { t } = useMessages(messages);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const { run } = action;
	const [path, setPath] = useState("");
	// A browser installed since the page was last open shows up.
	useEffect(() => {
		if (held !== undefined) void run((ctx) => held.plain.refresh(ctx));
	}, [held, run]);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (held === undefined) return null;
	const { machine } = held.data;
	const edit = held.plain;

	const select = (engine: "auto" | "blood" | "chromium", chosen: string) =>
		void run((ctx) => edit.select({ engine, path: chosen }, ctx));
	return (
		<Stack align="stretch" gap="small" data-browsers="">
			{machine.problem ? <ErrorLine text={machine.problem} /> : null}
			<RowHeading>{t("browsersHeading")}</RowHeading>
			<RowNote>{t("browsersHelp")}</RowNote>
			{machine.browsers.length === 0 ? <RowNote>{t("foundNone")}</RowNote> : null}
			<RowList>
				{machine.browsers.map((browser) => (
					<ValueRow
						key={browser.path}
						data={{ "data-browser": browser.engine }}
						Icon={PublicIcon}
						label={browser.name}
						description={short(browser.path)}
						control={
							browser.path === machine.used ? (
								<Text>{t(machine.automatic ? "inUseAutomatic" : "inUse")}</Text>
							) : (
								<Button
									hierarchy="secondary"
									disabled={action.pending}
									onClick={() => select(browser.engine, browser.path)}
								>
									{t("use")}
								</Button>
							)
						}
					/>
				))}
				<InputRow
					data={{ "data-browser-path": "" }}
					label={t("pathLabel")}
					placeholder={machine.example}
					value={path}
					onChange={setPath}
					onSubmit={() => path.trim() && select("chromium", path.trim())}
					end={
						<Button
							hierarchy="secondary"
							disabled={path.trim() === ""}
							onClick={() => select("chromium", path.trim())}
						>
							{t("use")}
						</Button>
					}
				/>
			</RowList>
			{machine.automatic ? null : (
				<Stack direction="row">
					<Button hierarchy="secondary" disabled={action.pending} onClick={() => select("auto", "")}>
						{t("automatic")}
					</Button>
				</Stack>
			)}
			{machine.suggestBlood ? (
				<RowList>
					<ValueRow
						data={{ "data-browser-suggestion": "" }}
						Icon={PublicIcon}
						label={t("suggestion")}
						description={t("suggestionWhy")}
						control={
							<Button
								data-install-blood=""
								pending={action.pending}
								onClick={() => void run((ctx) => edit.install(ctx))}
							>
								{t("install")}
							</Button>
						}
					/>
				</RowList>
			) : null}
			<ErrorLine text={action.error} />
			<SignInState supported={machine.signInSupported} missing={machine.missing} />
			<Credentials
				saved={machine.credentials}
				pending={action.pending}
				remove={(name) => void run((ctx) => edit.removeCredential({ name }, ctx))}
				changed={() => void run((ctx) => edit.refresh(ctx))}
			/>
		</Stack>
	);
}

/** Sends a new credential to the server: its own route, so the value passes no plugin call or log of one. */
async function saveCredential(entry: { name: string; origin: string; value: string }): Promise<string> {
	const token = sessionStorage.getItem(PAGE_SIGN_IN_STORAGE);
	if (!token) return "signInAgain";
	const response = await fetch(CREDENTIAL, {
		method: "PUT",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			[SOURCE_HEADER]: "browser",
		},
		body: JSON.stringify(entry),
		credentials: "omit",
		redirect: "error",
		cache: "no-store",
	});
	if (response.ok) return "";
	const { code } = (await response.json().catch(() => ({}))) as { code?: string };
	return code === "name" || code === "origin" || code === "value" ? `bad_${code}` : "saveFailed";
}

function Credentials({
	saved,
	pending,
	remove,
	changed,
}: {
	readonly saved: readonly { readonly name: string; readonly origin: string }[];
	readonly pending: boolean;
	readonly remove: (name: string) => void;
	readonly changed: () => void;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState("");
	const [origin, setOrigin] = useState("");
	const [value, setValue] = useState("");
	const [sending, setSending] = useState(false);
	const [problem, setProblem] = useState<Problem>();
	const ready = name.trim() !== "" && origin.trim() !== "" && value !== "" && !sending;
	const save = async () => {
		if (!ready) return;
		setSending(true);
		setProblem(undefined);
		// A pasted address is cut to its origin: that is what a credential is tied to.
		const typed = origin.trim();
		const site = URL.canParse(typed) ? new URL(typed).origin : typed;
		const failed = await saveCredential({ name: name.trim(), origin: site, value }).catch(() => "saveFailed");
		setSending(false);
		if (failed) return setProblem(failed as Problem);
		setName("");
		setOrigin("");
		setValue("");
		changed();
	};
	return (
		<Stack align="stretch" gap="small" data-credentials="">
			<RowHeading>{t("credentialsHeading")}</RowHeading>
			<RowNote>{t("credentialsHelp")}</RowNote>
			{saved.length > 0 ? (
				<RowList>
					{saved.map((credential) => (
						<ValueRow
							key={credential.name}
							data={{ "data-credential": credential.name }}
							Icon={KeyIcon}
							label={credential.name}
							description={credential.origin}
							control={
								<Button hierarchy="secondary" disabled={pending} onClick={() => remove(credential.name)}>
									{t("remove")}
								</Button>
							}
						/>
					))}
				</RowList>
			) : null}
			<Form data-credential-new="" onFormSubmit={() => void save()}>
				<Stack align="stretch" gap="small">
					<Field.Root name="name">
						<Field.Label>{t("credentialName")}</Field.Label>
						<Input
							autoComplete="off"
							placeholder="SITE_PASSWORD"
							value={name}
							onChange={(e) => setName(e.currentTarget.value)}
						/>
					</Field.Root>
					<Field.Root name="origin">
						<Field.Label>{t("credentialSite")}</Field.Label>
						<Input
							autoComplete="off"
							placeholder="https://site.example"
							value={origin}
							onChange={(e) => setOrigin(e.currentTarget.value)}
						/>
					</Field.Root>
					<Field.Root name="value">
						<Field.Label>{t("credentialValue")}</Field.Label>
						<Input
							type="password"
							autoComplete="new-password"
							value={value}
							onChange={(e) => setValue(e.currentTarget.value)}
						/>
					</Field.Root>
					<ErrorLine text={problem ? t(problem) : undefined} />
					<Stack align="end">
						<Button type="submit" disabled={!ready} pending={sending}>
							{t("saveCredential")}
						</Button>
					</Stack>
				</Stack>
			</Form>
		</Stack>
	);
}

/** Whether a person can sign in from another device here, and what is in the way. Nothing where it never can. */
function SignInState({
	supported,
	missing,
}: {
	readonly supported: boolean;
	readonly missing: readonly { readonly name: string; readonly details: string }[];
}) {
	const { t } = useMessages(messages);
	if (!supported) return null;
	const state = missing.length === 0 ? "ready" : "missing";
	const note = { ready: "signInReady", missing: "signInMissing" } as const;
	return (
		<>
			<RowHeading>{t("signInHeading")}</RowHeading>
			<div data-signin={state}>
				<RowNote>{t(note[state])}</RowNote>
			</div>
			{state === "missing" ? (
				<RowList>
					{missing.map((program) => (
						<ValueRow
							key={program.name}
							data={{ "data-signin-missing": program.name }}
							Icon={KeyIcon}
							label={program.name}
							description={t("notInstalled")}
							control={
								<a href={program.details} target="_blank" rel="noreferrer">
									{t("howToInstall")}
								</a>
							}
						/>
					))}
				</RowList>
			) : null}
		</>
	);
}
