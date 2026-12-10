# WDX Relief

WDX Relief reduces the everyday friction of using DeepSeek Harness. Eight features, all configured in the plugin's own settings below the bundle page (**Plugins → Installed plugins → WDX Relief**); nothing is added to the DSH Settings navigation.

![WDX Relief configuration](bundle-config.webp)

## What it does

### Next-message prediction

After a turn, grey text in the composer guesses what you are about to send. Press <kbd>Tab</kbd> to fill it in, keep typing to hide it, or press <kbd>Esc</kbd> to dismiss it. It sends the last few turns to the current default model and caches the result by session sequence; it does not write to the session log.

### The line above the input

A per-turn line that answers "how long has it gone without replying, and what is this turn working on", always above the composer:

- **Live progress** (on by default): after the configured interval without a reply to you (10 minutes by default), the line appears automatically: the transcript's process row already names the current action (analyzing the request, running a command) and the live reasoning, so this line does not repeat them: while running it keeps only a pulse dot and does not repeat the elapsed time the process row already counts; instead it shows the latest progress summary for this turn from Session review, prefixed with the time it was recorded — the same text as the panel, written by the session's current model; one entry only, no time label, background-job progress is not mixed in, and the local event window no longer builds a summary, so code fragments from reasoning never reach the line; status words appear only in abnormal states (a stall reads "no output for 12 min", approval names the tool, failures carry the reason); finished turns compress `Turn 2 · 8m 40s` into `#2 · ◷ 8:40` and a plain completion keeps just a green dot (blue running, green done, red errors, orange waiting or stalled, grey cancelled); abnormal states keep a short reason next to the dot; from then on it records one idea summary per interval in Session review — a cheap model writes what that window was solving and how far it got, with commands and parameters left out, and on failure the client-local summary is kept, naming the window's actions (commands, reads) instead of echoing the reasoning draft. Tool calls and reasoning only refresh the "no output" check; they are not replies and do not reset this timer. Windows with no model activity are skipped, so waiting for your answer or approval no longer writes an empty entry every interval, and the status chip reads **Waiting for you / Waiting for approval** during those windows. Status words are kept for abnormal and finished states — no output / waiting for you / waiting for approval / done / cancelled; a normally running turn gets only the pulse dot.
- **Background job progress** (on by default): while a job from this turn still runs after the turn ended (or while you are answering), the client jobs roster and output stream (`job.list` / `job.follow`, which never consumes the model's read) feed one "how far it got" entry per interval under that turn, updated only when the job writes something; the line keeps "background job still running · running for … · latest output …". The prompt combines session context (this turn's request, its last reply, prior progress) with each job's own progress line and last few output lines (up to six lines/600 characters for each of at most three jobs), and the session's current model explains what the job is doing, how far it has got, and whether it looks healthy; command-shaped job labels display as "bash job" so command arguments do not reach the summary. A job's entries get their own "Background job" group: the Host folds every entry sharing the same job origin, including legacy rows, under one stable job id. The local summary keeps the request prefix as fallback; without the client jobs service the section stays off.
- **Semantic recap** (on by default): the latest turn is summarized every turn with **the model the session is currently using** — no separate summary-model picker; a session without a live agent uses the deployment default, and with neither the text falls back to local text. The Host takes the snapshot and generates it at `turn/end`, so a turn is recorded even when the panel is closed, you switched sessions, or the page reloaded; a client request for the same turn shares that one model call.
- **Activity feed**: generated locally with zero model calls, off by default.

The line never enters the model context; recaps and progress entries are kept in Session review in the WDX Relief panel, starting from the first turn. Collapsed, the single row carries status, progress, recap and job text only; "▾" expands it in place, leaving status and the progress text in the row and moving the recap reply, recap, jobs and actions into a full-width, wrapping block below — the turn's request is not repeated, since it is your own message; "›" jumps to that turn in Session review, expands and scrolls to it, and re-reads the history so a recap that just appeared on the line is not missing in the panel.

### WDX Relief panel

A right-sidebar page with three tabs, defaulting to Session review (configurable); the session-header icon (next to WDX Git) opens it directly:

- **Session review**: entries grouped by turn, with each turn's progress entries and recap together; the collapsible header shows the turn, counts, end time and turn duration. If any of the last N turns (3 by default, configurable under advanced settings) ends on a question or a "next step / you need" line, the group is marked "Follow up" and the filter can show only those turns. Switch between Newest first and Oldest first; the type filters (Summaries / Progress / Follow up / Reviews) are multi-select toggles defaulting to Summaries + Progress; refresh every 30 seconds, with a refresh icon in the toolbar for an on-demand refresh. Each progress row shows the cumulative window (the second entry reads "min 1–20"); the idea summary is written by the Host with the session's current model, falling back to the client-local summary when the model fails. Review advice can be long: the row folds to its first line, and expanding the entry shows the full text (with a line count). Consecutive reviews in the same turn with identical advice collapse to the latest one with a "×N" badge; expanding it shows the repeat count and step range. Reviews with no concerns are never written to the history, so they never appear here.
- **Ask aside**: a composer-style card with its own model picker. The Q&A stays in the panel — not in the session, not in the command log, not in the model context, and it does not change the main session model.
- **Log**: one time-ordered entry for every recap, progress and advisor-review attempt with turn, step, model and duration (repeated recap requests that hit the cache are not logged); the header shows whether the advisor is on and how often it reviews. "Waiting for the next review step" is not recorded because it repeats the same fact every step. Consecutive advisor reviews with no concerns fold into one expandable row (real advice or a failure starts a new group). The same response carries per-session usage for the main, summary/progress and advisor model calls (input/output, cache read tokens only — writes are not shown because these providers do not write cache — TTFT in seconds with one decimal, tokens/s, call/error counts), a token-share stacked bar (input + output + cache read/write, so you can see how much each class of call costs at a glance), plus a collapsible summary of the latest request structure (roles, block types, character counts, previews, tools and parameters; no full text). A session with only recap/progress calls still gets a usage card instead of an empty top. It reads the Host's in-memory ring buffer (400 entries, cleared on restart) through `POST /api/wdx-relief/trace`.

### Reply style

Length **short / standard / detailed** and style **default / professional / friendly / blunt / follow my style**, plus up to 2000 characters of custom instructions. These are prompt-level preferences: they change how a reply is expressed, not the task, the facts, or the tool permissions.

### Action-first

On by default: result and next step first, one sentence when one suffices, while keeping risks, failure conditions, and work you have already authorized.

### ELI5 mode

On by default: injects one line, "talk to me like I'm 5 by default; go deeper when I ask". Turning it off removes that line entirely.

### Potato Sister mode

On by default. Adds one prompt section about how the model works, not how it talks:

- **Be empirical and prove it empirically.** Read the code, reproduce the bug, run the tests, inspect the logs, measure the numbers first; "should", "probably", and "I remember" are not evidence. A conclusion needs reproduction steps, test output, benchmark numbers, or a minimal counterexample, and anything unverified must be labelled unverified instead of being written up as verified.
- **No "change as few lines as possible" ceiling** for anything that is not a throwaway script. Patching by hand was a reaction to lack of time; with an AI the model should fix the root cause, tidy the structure, and clear the whole class of problem so later models do not copy the bad habit. Refactors keep behavior fixed: pin it with tests first, and never make code "simpler" by deleting features, dropping error handling, or disabling safety checks.
- **Restate the goal first.** After receiving a task, say in its own words what the user actually wants, what problem is being solved, what the boundary and success criteria are; ask when that is ambiguous instead of guessing.
- **Set deliberately unreasonable stretch targets.** Aim absurdly high (make it 100× faster; delete half the codebase without breaking any functionality; turn every fixed bug into a property test; find every implicit invariant and either prove it formally or produce a counterexample) so the search goes to root causes and structural fixes instead of the minimum that satisfies the request.

The same section keeps the anti-fabrication guard: stretch targets raise the bar, they are not permission to fake evidence, delete features and call it "nothing broke", or present unverified work as verified. Final conclusions are labelled verified / inferred from evidence / unverified.

### Tool-call leak guard

When the model writes a tool call as literal text (a `<tool_call>` / `<invoke>` envelope), the step produces no tool card, yet the turn closes as if finished, the guard detects it on the spot and injects a correction in the same turn so the model reissues the call in smaller chunks. The damaged step is voided on the model-visible surface, and a forked session gets a one-time brief telling it not to imitate broken history. At most two automatic corrections per turn by default; it can be disabled or lowered in the plugin settings under "Tool-call guard".

The same group covers a second recovery: when a tool call's arguments are not valid JSON (a long argument cut off, or a reasoning marker slipped in), the host reports `MALFORMED_RESPONSE` and fails the whole turn. The guard takes that step over on the `agent/request-error` seam: it appends a correction to the session (do not assume the call ran; resend in small chunks), then asks the host to retry. Two attempts per turn by default, with a shorter, harder instruction for the second. Turning off "Resend on malformed argument JSON" leaves such failures on the host's default error path.

### Advisor mode

Beta, off by default. The main model keeps the tools and does the work; a separate advisor model reads the current conversation snapshot every N steps (default 10) and returns at most 300 words of advice. Turn it on in the plugin settings group **Advisor** (switch, intervention mode **Periodic review**, and the step interval), then click the **Advisor** chip left of the composer model selector: it is both the only entry and the always-visible state (**Advisor · <model>**, No model selected, off, failed to load, or amber when the selected model equals the main model and will not review), toggles the picker open and closed, and the picker lists **No advisor** plus the catalog. Advisor selection is fully separate from the model menu, which has no advisor row. The same choice is also a dropdown in the settings group, which targets the session you are in. The **switch and selection are per session**: each session's override is stored in `$DSH_HOME/wdx-relief/advisor.json` (a v1 global file migrates to the defaults) and applies immediately; sessions without an override use the defaults. Only defaults are mirrored into the plugin config (`advisor` / `advisorProvider` / `advisorModel`), so changing A never changes B.

The catalog excludes the main model: a model identical to the main model is hidden, and when the main model is DeepSeek every DeepSeek model is hidden (a model reviewing itself adds no perspective, only a call and its latency). A selection that matches the main model is not reviewed; the skip is recorded in the log.

The advisor receives no tools and writes nothing itself. At each due step the Host calls it before the next model request, appends the advice to the session as a runtime notice so the next step of the main model reads it, and records the review under **Reviews** in Session review (turn, advisor model, steps since the last review, duration). Reviews are deduplicated per turn and step, survive restarts through the same history file, and do not retry on every step: a failure waits for the next interval. Each review costs one advisor call and adds that call's latency to the step; **No advisor** or the off switch performs no calls.

## Install

In the DSH sidebar, go to **Plugins → Add plugin**, enter `dsh-wdx-relief`, then enable it. From a checkout, run `dsh plugin --profile <name> add ./dsh-wdx-relief`.

## Requirements and limits

- DSH Web profile; the plugin depends on the `connection`, `sessions`, and `tools` services.
- A default model must be configured. Advisor mode additionally needs an advisor model selected for the session from the Advisor chip or the settings dropdown; the switch and model are per session. Prediction, the semantic recap, progress summaries, advisor reviews, and Ask aside make model calls; the activity feed and the Follow up marker do not. The tool-call guard is zero-cost until it fires, then costs at most one extra model step (bounded by the correction limit).
- Reply style is a soft prompt constraint, not a hard length limit.
- Recaps are stored locally in `$DSH_HOME/wdx-relief/recaps.json` (up to 300 entries); deleting the file clears the history.
- Ask aside keeps answers in panel memory only; closing the panel or switching sessions clears them.
- The advisor only sees the current conversation snapshot. Material the main model never put in context is invisible to it, and its advice is text the main model may weigh and reject, not a tool call. Reviews add the advisor call's latency to the reviewed step.
