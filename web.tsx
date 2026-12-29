// The plugin's Settings: the tools' switches and the machine's browsers.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, PublicIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { BrowsersSettings } from "./browsers-settings.tsx";
import { BROWSER_SWITCHES, BrowserToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, BrowserToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: PublicIcon,
		more: BrowsersSettings,
		switches: BROWSER_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			open: { label: messages.message("toolOpen") },
			read: { label: messages.message("toolRead") },
			click: { label: messages.message("toolClick") },
			fill: { label: messages.message("toolFill") },
			select: { label: messages.message("toolSelect") },
			press: { label: messages.message("toolPress") },
			screenshot: { label: messages.message("toolScreenshot") },
			close: { label: messages.message("toolClose") },
			signin: { label: messages.message("toolSignin") },
			"signin-stop": { label: messages.message("toolSigninStop") },
		},
	});
});
