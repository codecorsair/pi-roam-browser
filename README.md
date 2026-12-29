# Browser

Give agents in Pi Roam a headless browser on the Pi's own machine: to read pages, test local apps, fill forms and take screenshots. It drives any Chromium-based browser (Chromium, Chrome, Vivaldi, Brave, Edge) or [Blood Browser](https://github.com/context-dot-dev/blood-browser), a small one with a much lower memory footprint.

![The Browser settings in Pi Roam: a switch per tool, the browsers found on the machine, and credentials](https://cdn.jsdelivr.net/npm/@jbcode/pi-roam-browser@0.1.1/media/browser.png)

## Install

Requires Pi Roam 1.10 or later in the 1.x series, on Linux, macOS or Windows. Remote sign-in is Linux only (elsewhere agents are not offered the sign-in tools) and Blood Browser is for Linux and macOS; the plugin drives Edge, Chrome, Brave, Vivaldi or Chromium everywhere. On the Roam host:

```sh
pi-roam plugin install npm:@jbcode/pi-roam-browser
```

You can also paste `npm:@jbcode/pi-roam-browser` into **Add plugin** on Roam's Plugins page.

You need a browser on that machine. Either:

- install a Chromium-based browser (not a Snap or Flatpak build), or
- on Linux or macOS, open **Settings → Agent tools → Browser** and press **Install** next to the suggested Blood Browser. This downloads the pinned v0.1.12 release, checks it against a checksum shipped in the plugin, runs it once, and keeps it in `~/.local/share/pi-browser/blood/` only if that works. It needs glibc 2.28 or newer (so not Alpine), and AVX2 on x64 or Armv8.2 on Arm64 (so not a Raspberry Pi 4). Only x64 is tested.

A portable Chromium build on Ubuntu 23.10 or later needs an AppArmor profile for its sandbox.

Remote sign-in also needs [Xvfb](https://www.x.org/releases/current/doc/man/man1/Xvfb.1.xhtml), [x11vnc](https://github.com/LibVNC/x11vnc), [websockify](https://github.com/novnc/websockify) and [noVNC](https://github.com/novnc/noVNC), installed however your system does it. The settings show **Ready** or what is missing, each with a link. noVNC is looked for in the usual folders; name another as `"novnc"` in the config file.

## Try it

> Open our dev server, sign in with SITE_PASSWORD and screenshot the dashboard.

## Tools

In code mode, `jbcode__browser__tools__*`: `open`, `read`, `click`, `fill`, `select`, `press`, `screenshot`, `close`, `signin`, `signin_stop`. Each has a switch in the settings. Each conversation has its own browser, closed after 15 minutes without use. Browsers are driven over a private pipe, so no debugging port is opened.

## Choosing a browser

The settings (owners only, for the whole machine) list the browsers found and set which one agents get when they name none. With nothing chosen, that is Blood where installed, else Chromium. Chromium stands in for a chosen Blood that is missing or will not start, and the answer says so.

## Credentials

Owners add them in the settings: a name, the site and the value. The value is kept in Pi's vault, sent once through the plugin's own owner-only route, and never shown again. A backup carries it encrypted; restoring needs the vault's recovery key.

An agent fills one by name. It is written only if the page's origin matches exactly (HTTPS, or this machine), its value is blanked from tool answers, and no screenshot is taken while it is visible on the page.

For scripted setups, `~/.config/pi/browser.json` (optional, read at each use; mode 600 on Linux and macOS, under your user profile on Windows) can refer to files or environment variables instead, and name executables. A name saved in the settings wins.

```json
{
  "chromium": "/usr/bin/google-chrome",
  "secrets": {
    "CI_PASSWORD": { "origin": "https://ci.example", "env": "CI_PASSWORD" },
    "OTHER": { "origin": "https://other.example", "file": "/path/creds.json", "key": "other" }
  }
}
```

## Remote sign-in

For logins a person has to type. An agent's `signin` opens a Chromium window on a virtual screen and answers an address, a one-time password and the tunnel command (`ssh -L 6080:127.0.0.1:6080 <machine>`). Everything listens on 127.0.0.1 and stops after 15 minutes unless told otherwise. The login stays in the named profile under `~/.local/share/pi-browser/profiles/`, which only the browser that made it may use. Passkeys on your device do not work, and session-only cookies are lost when the browser closes.

## Security and limits

- **Not a wall against agents.** An agent with a shell runs as the same user as Pi and could reach the vault's key, your files or the browser profiles. These measures keep credentials out of plain files, tool calls and answers.
- Blanking and the screenshot check are best effort: a page on the credential's own site can transform what it was given.
- The browser reaches whatever the machine can, including the local network. Page content is untrusted.
- One tab at a time (a popup is followed); frames inside a page are not read; no downloads or uploads.
- Browsers run on the Pi's machine, also for sessions working on another one.
- On Windows, files are protected only by your user profile's permissions: the plugin cannot check them, and Pi Roam says its vault key there is not itself encrypted.
- Blood has had no security audit, and some sites break in it.
- Tested with ungoogled Chromium and Blood v0.1.12 on Ubuntu 24.04 x64, with ungoogled Chromium and Blood on macOS 27 (Apple Silicon), and with Edge on Windows Server 2025 (not desktop Windows 10 or 11). Other Chromium-based browsers should work but are untested.

## Develop

Pi Roam's SDK must not be installed inside this folder (its server refuses a plugin that contains it), which `.npmrc` prevents. Link it at the checkout's root instead:

```sh
npm install                       # this folder's tools
sdk=$(mktemp -d) && npm install --prefix "$sdk" @earendil-works/pi-roam
mkdir -p ../../node_modules/@earendil-works
ln -s "$sdk"/node_modules/@earendil-works/{pi-roam,elanor-react} ../../node_modules/@earendil-works/
npm test
```

Tests skip browsers that are not installed, and need Node 26.15.1 or newer with current Pi Roam.
