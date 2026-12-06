# WDX Relief

A small collection of features that reduce the everyday mental load of using DSH. Nine features today, and **every setting lives in this plugin's own configuration**.

> Sidebar **Plugins → Installed plugins → WDX Relief**; the configuration area is below the bundle page.
> It does not add a page to DSH's Settings navigation; every field is the plugin's own `Config`, persisted to the profile's `cordis.patch.yml` after saving.

## Features

- **Next-message prediction**: after a turn, grey text guesses what you'll send next; press <kbd>Tab</kbd> to accept. Typing hides it, <kbd>Esc</kbd> dismisses it.
- **The line above the input** (on by default): shows turn by turn "how long it has gone without a reply, and what this turn is working on", always above the composer. **Live progress** appears automatically after the configured interval without a reply to you (10 minutes by default) — tools and reasoning keep running but still count as no reply — the transcript's process row already shows what the turn is doing (`analyzing the request`, `running a command`) and its current reasoning, so this line does not repeat it — while running the badge is just a pulse dot, and instead of repeating the elapsed time the process row already counts, the line shows the latest progress summary for this turn from Session review, prefixed with the time it was recorded (`11:27`) — the same text the panel shows, written by the selected summary model at the same interval; one entry only, no `1–20 min` time label, background-job progress stays in its own group, and nothing is made up before a summary exists, and status words appear only for abnormal states (a stall says "no output for 12 min", approval names the tool, failures carry the reason); finished turns compress `Turn 2 · 8m 40s` into `#2 · ◷ 8:40` and a plain completion keeps just a green dot (blue while running, green done, red errors, orange waiting or stalled, grey cancelled/interrupted), leaving the width to the recap; from then on it records one **idea summary** per interval in Session review: the selected summary model writes what this window was solving and how far it got; the action list drops command arguments and command-shaped model output is filtered, with a local summary as fallback that names the window's actions instead of echoing the reasoning draft. Windows with no model activity are skipped — waiting for your answer, waiting for approval, or a quiet long command no longer writes a "no new output" entry every interval; the status chip says **Waiting for you / Waiting for approval** instead of "No output". **A stale entry says so**: when the page is occluded, the window is in the background, or the whole renderer is suspended, no request goes out and that span leaves no entry — once the last entry is older than one interval plus a grace period, the line adds "no update for 77 min" next to the timestamp (the hover text explains why) instead of letting an old time pose as the current state; coming back to the foreground catches up immediately when a whole window really was missed (the window is clamped to now), and waits for the next boundary only when it is under two minutes away. **Host fallback**: with no page at all (UI closed, another app in front, or the renderer suspended) the Host subscribes to `session/event` itself and fills a local progress entry at the same interval with the same dedupe key (no model call; it names action verbs only and never echoes the reasoning draft), yielding two minutes when the client is there so entries are never duplicated. **Background job progress** (on by default, `recapJobs`): while a job from this turn still runs after the turn ended (or while you are answering), its live output is read and one "how far it got" entry per interval is written under that turn, combining your request for that turn, the turn's last reply, and the job's latest output lines into a plain-language explanation of what the job is doing and how far it has got; a job's entries get their own Background job group instead of spreading across later turns, and the line keeps "background job still running · running for … · latest output …" — updated only when the job produces something, so you no longer have to ask. Status words are kept for the abnormal and finished states — no output, waiting for you, waiting for approval, done, cancelled; a normally running turn never gets a word that repeats the transcript. The row stays while you type and steps aside only once the message is sent and the next turn starts. The single row keeps progress, recap and background-job text only. The line expands in place — "▾" moves the recap reply, recap, background-job and action text into a full-width block below the row (wrapping, scrollable) and "▴" collapses it; the turn's request is not repeated there, since it is your own message and adds nothing — and "›" jumps to Session review on that turn, expanding and scrolling to it and re-reading the history, so a recap that just appeared on the line is already there. The semantic recap makes one model call per turn, and the Host generates it at turn end even when the panel is closed or you switched away, so no turn is skipped; the local activity feed makes zero calls. This line never enters the model context. Generated recaps stay in the WDX Relief panel on the right.
- **WDX Relief page** (right sidebar, on by default): appears in the right sidebar's tool list just like WDX Git, and a matching icon in the session header opens it directly. It has two tabs and defaults to "Session review" (configurable in settings). "Session review" groups entries by turn: each turn's progress entries and recap sit together, with a collapsible header showing the turn, counts, end time and turn duration; if any of the last N turns (3 by default; configurable under advanced settings) ends on a question or a "next step / you need" line it is marked "Follow up"; finished turns keep that marker while a new turn is running, and the running turn joins the check only after it ends. Rows start with the same status dots as the composer line (progress = blue, summary = green, local summary = orange), and Follow up is an orange dot plus text. Switch between Newest first and Oldest first, filter by All / Summaries / Progress / Follow up, refresh every 30 seconds, and confirm before clearing. "Ask aside" stays out of the main context.
- **Ask aside**: the tab's input is a rounded card like the composer, with a model picker for the aside at the bottom (only the model icon when narrow) and a circular send button on the right. The Q&A stays in the panel: it is not written to the session or the command log, does not enter the model context, and does not change the main session's model.
- **Project model lock**: one click on "Lock this project to its model" in the composer model menu binds the current project directory to the session's current model. While locked, model switching in that project is refused by the Host (`session/model-locked`), and newly created, resumed or forked sessions are moved back to the locked model before their first request (a New Session that reuses the workspace's existing blank session is aligned before the create call returns). Summaries, progress, prediction and aside questions use that model only and fall back to local text instead of another model. The sidebar session rows, the session header and the model menu carry a tag (default `LOCAL`, configurable to `PRIVATE` or anything else), so a local/private project is recognizable at a glance. Locks match by directory prefix and live in `$DSH_HOME/wdx-relief/model-locks.json`.
- **Reply style**: length **short / standard / detailed**; style **default / professional / friendly / blunt / follow my style**; up to 2000 characters of custom instructions.
- **Action-first** (on by default): result and next step first; one sentence when one suffices; keeps risks, failure conditions, and work you've already authorized.
- **ELI5 mode** (on by default): injects one line, "talk to me like I'm 5 by default; go deeper when I ask"; turning it off removes that line entirely.
- **Tool-call leak guard** (on by default): when the model writes a tool call as literal text (`<tool_call>` / `<invoke>` envelope), the step produces no tool card, yet the turn closes normally, the guard detects it on the spot and injects a correction in the same turn so the model reissues the call. The damaged step is also voided on the model-visible surface, and a forked session gets a one-time brief telling it not to imitate broken history. Derived from `@irwdone/dsh-tool-call-leak-fix` (MIT). Another failure belongs to the same guard: when a tool call's arguments are not valid JSON (a long argument cut off, or a reasoning marker slipped in), the host reports `MALFORMED_RESPONSE` and fails the whole turn. The guard appends a correction to that turn and asks the host to retry the step, telling the model to resend in smaller chunks; two auto-retries per turn by default, and it can be switched off separately in the same settings group.

## Requirements

- DSH Web profile; the plugin depends on the `connection`, `sessions`, and `tools` services.
- A default model configured. Prediction sends the last few turns to the current default model as a prompt; Ask aside uses the current session model by default and can be switched to another model at the bottom of the panel. None of the three writes to the session log or triggers the agent loop; the Follow up marker only reads the current session's recap entries.
- The recap/progress model is required in settings (defaulting to the first catalog model, applied immediately); the choice is stored in `$DSH_HOME/wdx-relief/recap-model.json`, and the plugin Config value is only a default. The Host also uses the first catalog entry and only falls back to the deployment default when the catalog cannot be read at all. The fallback model is optional.
- The project model lock matches a session's original `cwd` and its current working directory by directory prefix. In a locked project the main session and this plugin's summaries, progress, prediction and aside questions use only the locked route; a failure falls back to local text rather than another model. Locks live in `$DSH_HOME/wdx-relief/model-locks.json`; after a plugin reload one correction sweep runs over live sessions.
- The semantic recap starts after the first user turn and updates every turn. **Summary & progress model** is a required dropdown (defaulting to the first catalog model; **changes apply immediately, no save needed**): the recap and progress use that model only, try the optional **fallback** when it fails, then fall back to local text. There is no automatic cheap-model picking and no hidden switch to the default model. The settings page lists the actual order (preferred / fallback / project lock). The activity feed makes no model calls; progress summaries and turn recaps use the same model chain and fall back to local text on failure. Progress entries share `$DSH_HOME/wdx-relief/recaps.json` with summaries, one entry per configured interval (10 minutes by default).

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
