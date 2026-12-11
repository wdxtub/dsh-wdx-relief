# WDX Relief

A small collection of features that reduce the everyday mental load of using DSH. Nine features, and **every setting lives in this plugin's own configuration**.

> Sidebar **Plugins → Installed plugins → WDX Relief**; the configuration area is below the bundle page.
> It does not add a page to DSH's Settings navigation; every field is the plugin's own `Config`, persisted to the profile's `cordis.patch.yml` after saving.

## Features

- **Next-message prediction**: after a turn, grey text guesses what you'll send next; press <kbd>Tab</kbd> to accept. Typing hides it, <kbd>Esc</kbd> dismisses it.
- **The line above the input** (on by default): a per-turn line above the composer answering "how long without a reply, and what is this turn working on". It never enters the model context. While running it shows only a pulse dot (the transcript's process row already names the action and reasoning, so this line does not repeat them); after the configured interval without a reply to you (10 minutes by default — tools and reasoning keep running but still count as no reply) it records one progress entry per interval, written by the session's current model, with a local action-summary fallback; windows with no model activity (waiting for you / approval) are skipped and the status chip says so instead of "no output". A stale entry says so ("no update for N min") rather than letting an old timestamp pose as current; with no page open the Host fills a local entry at the same interval. Status colors: blue running, green done, red errors, orange waiting/stalled, grey cancelled. Background-job progress gets its own group. Details and thresholds live in the code and its tests; this line only promises the above.
- **WDX Relief page** (right sidebar, on by default): appears in the right sidebar's tool list just like WDX Git, and a matching icon in the session header opens it directly. It has three tabs and defaults to "Session review" (configurable in settings). "Session review" groups entries by turn: each turn's progress entries and recap sit together, with a collapsible header showing the turn, counts, end time and turn duration; if any of the last N turns (3 by default; configurable under advanced settings) ends on a question or a "next step / you need" line it is marked "Follow up"; finished turns keep that marker while a new turn is running, and the running turn joins the check only after it ends. Rows start with the same status dots as the composer line (progress = blue, summary = green, local summary = orange, review = neutral grey), and Follow up is an orange dot plus text; long review advice folds to its first line in the row and expands to the full text, and consecutive reviews with identical advice collapse to the latest one with a "×N" badge (expanding shows the repeat count and step range). Switch between Newest first and Oldest first; the type filters (Summaries / Progress / Follow up / Reviews) are multi-select toggles that default to Summaries + Progress, so reviews stay out of the way until you ask for them; the panel refreshes every 30 seconds and a small refresh icon in the toolbar refreshes it on demand. The second tab, **Ask aside**, is a rounded card like the composer with its own model picker (only the model icon when narrow) and a circular send button; its Q&A stays in the panel — not written to the session or the command log, not in the model context, and it does not change the main session's model. The third tab, **Log**, lists every recap, progress and advisor-review attempt with its outcome, turn, step, model and duration, shows whether the advisor is on and how often it reviews, and refreshes every 5 seconds; consecutive no-concern advisor reviews fold into one expandable row instead of repeating the same line, and the tab shows per-session token usage for the main, summary/progress and advisor model calls (input/output, cache reads only as `12M` — these providers do not write cache — TTFT in seconds with one decimal, tokens/s and call counts; a session with only recap calls still gets a card), a token-share stacked bar above those cards (input + output + cache read/write) to show how much the advisor takes at a glance, plus a collapsible structure of the latest request for debugging.
- **Reply style**: length **short / standard / detailed**; style **default / professional / friendly / blunt / follow my style**; up to 2000 characters of custom instructions.
- **Action-first** (on by default): result and next step first; one sentence when one suffices; keeps risks, failure conditions, and work you've already authorized.
- **ELI5 mode** (on by default): injects one line, "talk to me like I'm 5 by default; go deeper when I ask"; turning it off removes that line entirely.
- **Potato Sister mode** (on by default): injects four working requirements into the system prompt. Be empirical and prove conclusions empirically: read the code, reproduce, run tests, measure first, and cite reproduction steps, test output, benchmark numbers, or a minimal counterexample; label unverified work unverified. Unless it is a throwaway script, do not let "change as few lines as possible" cap the model: patching by hand was a reaction to lack of time, and with an AI it should fix the root cause, tidy the structure, and clear the whole class of problem so later models do not copy the bad habit. Before starting, restate in its own words what you actually want and what problem is being solved. Aim at deliberately unreasonable stretch targets (make it 100× faster, delete half the codebase without breaking any functionality, turn every fixed bug into a property test, find every implicit invariant and either prove it or produce a counterexample) so the search goes to root causes. The same prompt keeps the anti-fabrication guard: stretch targets are not a license to fake evidence, delete features and call it "nothing broke", or pass unverified work off as verified. Turning it off removes the whole section.
- **Advisor mode** (Beta, off by default): the main model keeps the tools and does the work; a stronger advisor model only reads the current conversation snapshot, joining in one of two modes: **tool** (the default) offers the main model a zero-parameter `advisor` tool that it calls before substantive work, on completion, when stuck, or when considering a change of approach; **proactive** has the runtime review every N steps (10 by default, configurable) and once more before each final reply. Tool advice comes back as the tool result; proactive advice is injected as runtime context. Each review is under 200 words. Pick the advisor from the Advisor chip left of the composer model selector (it is the only entry and always shows the state: blue with a model, amber when no model is selected or when the selected model equals the main model and will not review, grey when off, red when the catalog failed to load and no earlier catalog is cached (the chip appears once the first catalog arrives); "No advisor" clears it and turns the switch off) or from the Advisor model dropdown in the same settings group; the model menu itself has no advisor row; the advisor catalog hides the main model itself and, when the main model is DeepSeek, every DeepSeek model; the group also has the on/off switch, the intervention mode (tool / proactive) and the step interval (proactive only). The switch and model are **per session**: each session keeps its own state, and the settings page applies them to the session you are in; sessions that never set their own keep the defaults. The advisor model calls no tools and never edits anything itself. In proactive mode its advice is appended to the session as a runtime notice, so the next step of the main model can read it, and every review appears under **Reviews** in Session review; in tool mode the advice comes back as the tool result. Tool mode costs one advisor call per call the main model makes; proactive mode costs one per interval plus at most one before delivery. The trigger count walks the conversation history: assistant steps since the latest user input, review or compaction checkpoint; after a compaction it reviews once immediately. Before calling, the runtime estimates whether the advice can fit the main model’s input window and skips the call when it cannot; failures distinguish timeout / interruption / unavailable model / truncated output, the call times out at five minutes and retryable failures retry once; images are sent only when both models accept them; with no advisor selected nothing runs, and a model that equals the main model (or the same DeepSeek family) is skipped with an amber chip and a Log line saying it will not review. When the same concern is raised a second time, the advice names the repeat and raises a short-lived guard: verbatim repeat tool calls are denied for the next 10 steps, citing the advice; a new turn or new user input clears the guard.
- **Tool-call leak guard** (on by default): when the model writes a tool call as literal text (`<tool_call>` / `<invoke>` envelope), the step produces no tool card, yet the turn closes normally, the guard detects it on the spot and injects a correction in the same turn so the model reissues the call. The damaged step is also voided on the model-visible surface, and a forked session gets a one-time brief telling it not to imitate broken history. Derived from `@irwdone/dsh-tool-call-leak-fix` (MIT). Another failure belongs to the same guard: when a tool call's arguments are not valid JSON (a long argument cut off, or a reasoning marker slipped in), the host reports `MALFORMED_RESPONSE` and fails the whole turn. The guard appends a correction to that turn and asks the host to retry the step, telling the model to resend in smaller chunks; two auto-retries per turn by default, and it can be switched off separately in the same settings group.

## Requirements

- DSH Web profile; the plugin depends on the `connection`, `sessions`, and `tools` services.
- A default model configured. Prediction sends the last few turns to the current default model as a prompt; Ask aside uses the current session model by default and can be switched to another model at the bottom of the panel. None of the three writes to the session log or triggers the agent loop; the Follow up marker only reads the current session's recap entries.
- Recaps and progress need a model: they use the session's current model, then the deployment default; with neither, the text falls back to local text.
- Advisor mode is optional. It needs an advisor model selected for a session from the Advisor chip left of the composer model selector (or the settings group); the selection and switch apply immediately and are stored per session in `$DSH_HOME/wdx-relief/advisor.json`. The plugin config holds only the defaults (`advisor` / `advisorProvider` / `advisorModel`) for sessions that never set their own. Reviews are recorded in Session review as `review` entries; the advisor model is called once per interval, not once per step.
- The semantic recap starts after the first user turn and updates every turn. Recaps and progress use **the model this session is currently using** — there is no separate summary-model picker; if the session has no live agent yet, the deployment default model is used, and if neither is available the text falls back to local text. The activity feed makes no model calls. Progress entries share `$DSH_HOME/wdx-relief/recaps.json` with summaries, one entry per configured interval (10 minutes by default).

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
- Host changes (routes, guards, resolution order) → toggle dsh-wdx-relief off and on in the plugin manager to trigger a profile recomposition; HMR swaps the linked package, no DSH restart needed.
- Dependency updates or a changed bundle list → Plugin Manager reloads automatically; only its `restart-required` outcome needs a restart.

The advisor **selection and switch** are **per session** and apply immediately: picking a model or flipping the switch writes that session's entry in `$DSH_HOME/wdx-relief/advisor.json`; it does not touch the plugin config or other sessions. Only defaults (changed when no session is active) are written back to the plugin config (`advisor` / `advisorProvider` / `advisorModel`). The settings page follows the session you are in; the chip is always the current session.
