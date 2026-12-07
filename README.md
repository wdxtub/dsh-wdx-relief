# WDX Relief

A small collection of features that reduce the everyday mental load of using DSH. Seven features, and **every setting lives in this plugin's own configuration**.

> Sidebar **Plugins → Installed plugins → WDX Relief**; the configuration area is below the bundle page.
> It does not add a page to DSH's Settings navigation; every field is the plugin's own `Config`, persisted to the profile's `cordis.patch.yml` after saving.

## Features

- **Next-message prediction**: after a turn, grey text guesses what you'll send next; press <kbd>Tab</kbd> to accept. Typing hides it, <kbd>Esc</kbd> dismisses it.
- **The line above the input** (on by default): a per-turn line above the composer answering "how long without a reply, and what is this turn working on". It never enters the model context. While running it shows only a pulse dot (the transcript's process row already names the action and reasoning, so this line does not repeat them); after the configured interval without a reply to you (10 minutes by default — tools and reasoning keep running but still count as no reply) it records one progress entry per interval, written by the selected summary model, with a local action-summary fallback; windows with no model activity (waiting for you / approval) are skipped and the status chip says so instead of "no output". A stale entry says so ("no update for N min") rather than letting an old timestamp pose as current; with no page open the Host fills a local entry at the same interval. Status colors: blue running, green done, red errors, orange waiting/stalled, grey cancelled. Background-job progress gets its own group. Details and thresholds live in the code and its tests; this line only promises the above.
- **WDX Relief page** (right sidebar, on by default): appears in the right sidebar's tool list just like WDX Git, and a matching icon in the session header opens it directly. It has two tabs and defaults to "Session review" (configurable in settings). "Session review" groups entries by turn: each turn's progress entries and recap sit together, with a collapsible header showing the turn, counts, end time and turn duration; if any of the last N turns (3 by default; configurable under advanced settings) ends on a question or a "next step / you need" line it is marked "Follow up"; finished turns keep that marker while a new turn is running, and the running turn joins the check only after it ends. Rows start with the same status dots as the composer line (progress = blue, summary = green, local summary = orange), and Follow up is an orange dot plus text. Switch between Newest first and Oldest first, filter by All / Summaries / Progress / Follow up, refresh every 30 seconds, and confirm before clearing. The second tab, **Ask aside**, is a rounded card like the composer with its own model picker (only the model icon when narrow) and a circular send button; its Q&A stays in the panel — not written to the session or the command log, not in the model context, and it does not change the main session's model.
- **Reply style**: length **short / standard / detailed**; style **default / professional / friendly / blunt / follow my style**; up to 2000 characters of custom instructions.
- **Action-first** (on by default): result and next step first; one sentence when one suffices; keeps risks, failure conditions, and work you've already authorized.
- **ELI5 mode** (on by default): injects one line, "talk to me like I'm 5 by default; go deeper when I ask"; turning it off removes that line entirely.
- **Tool-call leak guard** (on by default): when the model writes a tool call as literal text (`<tool_call>` / `<invoke>` envelope), the step produces no tool card, yet the turn closes normally, the guard detects it on the spot and injects a correction in the same turn so the model reissues the call. The damaged step is also voided on the model-visible surface, and a forked session gets a one-time brief telling it not to imitate broken history. Derived from `@irwdone/dsh-tool-call-leak-fix` (MIT). Another failure belongs to the same guard: when a tool call's arguments are not valid JSON (a long argument cut off, or a reasoning marker slipped in), the host reports `MALFORMED_RESPONSE` and fails the whole turn. The guard appends a correction to that turn and asks the host to retry the step, telling the model to resend in smaller chunks; two auto-retries per turn by default, and it can be switched off separately in the same settings group.

## Requirements

- DSH Web profile; the plugin depends on the `connection`, `sessions`, and `tools` services.
- A default model configured. Prediction sends the last few turns to the current default model as a prompt; Ask aside uses the current session model by default and can be switched to another model at the bottom of the panel. None of the three writes to the session log or triggers the agent loop; the Follow up marker only reads the current session's recap entries.
- The recap/progress model is required in settings (defaulting to the first catalog model, applied immediately); the choice is stored in `$DSH_HOME/wdx-relief/recap-model.json`, and the plugin Config value is only a default. The Host also uses the first catalog entry and only falls back to the deployment default when the catalog cannot be read at all. The fallback model is optional.
- The semantic recap starts after the first user turn and updates every turn. **Summary & progress model** is a required dropdown (defaulting to the first catalog model; **changes apply immediately, no save needed**): the recap and progress use that model only, try the optional **fallback** when it fails, then fall back to local text. There is no automatic cheap-model picking and no hidden switch to the default model. The settings page lists the actual order (preferred / fallback). The activity feed makes no model calls; progress summaries and turn recaps use the same model chain and fall back to local text on failure. Progress entries share `$DSH_HOME/wdx-relief/recaps.json` with summaries, one entry per configured interval (10 minutes by default).

## Install

In the DSH sidebar, go to **Plugins → Add plugin** and enter:

```text
dsh-wdx-relief
```

Or have the agent call:

```text
plugin_manager install_bundle target = "dsh-wdx-relief"
```

Or from the command line:

```bash
dsh plugin --profile <profile> add dsh-wdx-relief
```

Enable it after installing; the client module mounts on the next page load.

For local development with a `link:` install of the current directory, see [docs/guide.md](docs/guide.md).

## Development

```bash
pnpm install
pnpm test
```

For the full config fields, implementation details, standalone web-profile install, and on-device verification records, see [docs/guide.md](docs/guide.md).

## How Host-side changes take effect

The desktop app enables HMR by default: once plugin files change, the next profile recomposition (saving any setting, installing/updating/enabling a plugin) replaces linked packages without quitting the app.

- Client-only changes (copy, dropdowns, tags, styles) → refresh the page.
- Host changes (routes, guards, resolution order) → save any setting, or click **Reload plugin and retry** in the model group.
- Dependency updates or a changed bundle list → Plugin Manager reloads automatically; only its `restart-required` outcome needs a restart.

The recap/progress **selection** no longer depends on the Host config schema: choosing one writes local `$DSH_HOME/wdx-relief/recap-model.json` and applies immediately, so a saved form can no longer drop the field and fall back.
