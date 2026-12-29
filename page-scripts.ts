// What runs inside the page. Strings, so no bundler touches them; each is a function taking one JSON argument.

/** The visible text and controls; each control gets a ref the acting tools take until the next read or navigation. */
export const SNAPSHOT = `() => {
	const shown = (el) => {
		const box = el.getBoundingClientRect();
		const style = getComputedStyle(el);
		return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
	};
	// Nothing is cut short here: the caller blanks credentials first, and a cut one could not be matched.
	const clean = (text) => (text || "").replace(/\\s+/g, " ").trim().slice(0, 20000);
	const nameOf = (el) => clean(
		el.getAttribute("aria-label")
		|| (el.labels && el.labels[0] && el.labels[0].innerText)
		|| el.innerText
		|| el.getAttribute("placeholder")
		|| el.getAttribute("alt")
		|| el.getAttribute("title")
		|| (["button", "submit", "reset"].includes(el.type) ? el.value : "")
		|| el.getAttribute("name"));
	const found = [...document.querySelectorAll(
		"a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[contenteditable=true]")]
		.filter((el) => el.type !== "hidden" && shown(el));
	const refs = found.slice(0, 250);
	window.__piRefs = refs;
	const controls = refs.map((el, index) => {
		const tag = el.tagName.toLowerCase();
		const type = tag === "input" ? el.type : "";
		let line = "e" + (index + 1) + " " + (el.getAttribute("role") || (tag === "a" ? "link" : tag)) + (type ? "[" + type + "]" : "") + " " + JSON.stringify(nameOf(el));
		if (tag === "a") line += " -> " + el.href.slice(0, 20000);
		if (["checkbox", "radio"].includes(type)) line += el.checked ? " checked" : " unchecked";
		else if (tag === "select") line += " options=" + JSON.stringify([...el.options].slice(0, 40).map((o) => o.label));
		if (type !== "password" && !["checkbox", "radio", "submit", "button", "reset"].includes(type) && typeof el.value === "string" && el.value) line += " value=" + JSON.stringify(clean(el.value));
		if (el.disabled) line += " disabled";
		return line;
	});
	const text = document.body ? document.body.innerText.replace(/\\n{3,}/g, "\\n\\n").slice(0, 500000) : "";
	return { url: location.href, title: document.title, text, controls, more: found.length - refs.length };
}`;

/** Scrolls a control into view and answers the point to click. */
export const POINT = `({ index }) => {
	const el = (window.__piRefs || [])[index];
	if (!el || !el.isConnected) return { error: "stale" };
	if (el.disabled) return { error: "disabled" };
	el.scrollIntoView({ block: "center", inline: "center" });
	const box = el.getBoundingClientRect();
	const x = box.left + box.width / 2, y = box.top + box.height / 2;
	const hit = document.elementFromPoint(x, y);
	if (!hit || !(el === hit || el.contains(hit) || (el.labels && [...el.labels].some((l) => l.contains(hit))))) return { error: "covered" };
	return { x, y };
}`;

/**
 * Sets a field's value. With \`origin\` the page's own origin is checked in the same task that writes, so a credential
 * cannot land on a page that navigated in between.
 */
export const FILL = `({ index, value, origin }) => {
	const el = (window.__piRefs || [])[index];
	if (!el || !el.isConnected) return { error: "stale" };
	if (origin && location.origin !== origin) return { error: "origin", at: location.origin };
	if (el.disabled || el.readOnly) return { error: "disabled" };
	el.focus();
	if (el.isContentEditable) {
		el.textContent = value;
	} else {
		const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
		if (!proto || ["checkbox", "radio", "file", "submit", "button"].includes(el.type)) return { error: "not-a-field" };
		Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
	}
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return {};
}`;

export const SELECT = `({ index, value }) => {
	const el = (window.__piRefs || [])[index];
	if (!el || !el.isConnected) return { error: "stale" };
	if (!(el instanceof HTMLSelectElement)) return { error: "not-a-field" };
	const option = [...el.options].find((o) => o.value === value || o.label === value);
	if (!option) return { error: "no-option" };
	el.value = option.value;
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
	return {};
}`;

/** Everything a screenshot would show as text, to tell whether a credential is on screen. */
export const ON_SCREEN = `() => [document.body ? document.body.innerText : "",
	...[...document.querySelectorAll("input,textarea")].filter((el) => el.type !== "password" && el.type !== "hidden").map((el) => el.value)].join("\\n")`;
