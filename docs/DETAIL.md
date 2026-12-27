# WDX Relief

WDX Relief reduces the everyday friction of using DeepSeek Harness. Eight features, all configured in the plugin's own settings below the bundle page (**Plugins → Installed plugins → WDX Relief**); nothing is added to the DSH Settings navigation.

![WDX Relief configuration](bundle-config.webp)

## What it does

### Next-message prediction

After a turn, grey text in the composer guesses what you are about to send. Press <kbd>Tab</kbd> to fill it in, keep typing to hide it, or press <kbd>Esc</kbd> to dismiss it. It sends the last few turns to the current default model and caches the result by session sequence; it does not write to the session log.

### WDX Relief panel

A right-sidebar page with two tabs, defaulting to Ask aside (configurable); the session-header icon (next to WDX Git) opens it directly:

- **Ask aside**: a composer-style card with its own model picker. The Q&A stays in the panel — not in the session, not in the command log, not in the model context, and it does not change the main session model.
- **Log**: one time-ordered entry for every advisor-review attempt with turn, step, model and duration; the header shows whether the advisor is on and how often it reviews. "Waiting for the next review step" is not recorded because it repeats the same fact every step. Consecutive advisor reviews with no concerns fold into one expandable row (real advice or a failure starts a new group). The same response carries per-session usage for the main and advisor model calls (input/output, cache read tokens only — writes are not shown because these providers do not write cache — TTFT in seconds with one decimal, tokens/s, call/error counts), a token-share stacked bar (input + output + cache read/write, so you can see how much each class of call costs at a glance), plus a collapsible summary of the latest request structure (roles, block types, character counts, previews, tools and parameters; no full text). It reads the Host's in-memory ring buffer (400 entries, cleared on restart) through `POST /api/wdx-relief/trace`.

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

The same group covers a second recovery: when a tool call's arguments are not valid JSON (a long argument cut off, or a reasoning marker slipped in), the host reports `MALFORMED_RESPONSE` and fails the whole turn. The guard takes that step over on the `agent/request-finish` seam: once the finish reason is `error` or `aborted` and carries the malformed-argument failure, it appends a correction to the session (do not assume the call ran; resend in small chunks), then asks the host to retry. Two attempts per turn by default, with a shorter, harder instruction for the second. Turning off "Resend on malformed argument JSON" leaves such failures on the host's default error path.

### Advisor mode

Beta, off by default. The main model keeps the tools and does the work; a separate advisor model only reads the current conversation snapshot and joins in one of two modes: **tool** (the default) offers the main model a zero-parameter `advisor` tool it calls before substantive work, on completion, when stuck, or when considering a change of approach; **proactive** reviews every N steps (default 10) and once more before each final reply. Each review returns at most 200 words; tool advice returns as the tool result, proactive advice is injected as runtime context. The step boundary is read from conversation history (latest user input / review / compaction checkpoint), and a compaction forces one review; advice admission is estimated against the main model window before calling; failures carry timed_out / steered / cancelled / provider_error / model_unavailable / context_overflow / truncated outcomes, with a five-minute timeout and one retry for retryable failures. Turn it on in the plugin settings group **Advisor** (switch, intervention mode **tool** or **proactive**, and the step interval for proactive), then click the **Advisor** chip left of the composer model selector: it is both the only entry and the always-visible state (**Advisor · <model>**, No model selected, off, failed to load, or amber when the selected model equals the main model and will not review), toggles the picker open and closed, and the picker lists **No advisor** plus the catalog. Advisor selection is fully separate from the model menu, which has no advisor row. The same choice is also a dropdown in the settings group, which targets the session you are in. The **switch and selection are per session**: each session's override is stored in `$DSH_HOME/wdx-relief/advisor.json` (a v1 global file migrates to the defaults) and applies immediately; sessions without an override use the defaults. Only defaults are mirrored into the plugin config (`advisor` / `advisorProvider` / `advisorModel`), so changing A never changes B.

The catalog excludes the main model: a model identical to the main model is hidden, and when the main model is DeepSeek every DeepSeek model is hidden (a model reviewing itself adds no perspective, only a call and its latency). A selection that matches the main model is not reviewed; the skip is recorded in the log.

The advisor model receives no tools and writes nothing itself. In tool mode the main model calls the `advisor` tool and the advice returns as the tool result; in proactive mode the Host calls it at each due step before the next model request, appends the advice to the session as a runtime notice so the next step of the main model reads it, and records the review in the Log (turn, advisor model, steps since the last review, duration). Reviews are deduplicated per turn and step and do not retry on every step: a failure waits for the next interval. Each review costs one advisor call and adds that call's latency to the step; **No advisor** or the off switch performs no calls.

## Install

In the DSH sidebar, go to **Plugins → Add plugin**, enter `dsh-wdx-relief`, then enable it. From a checkout, run `dsh plugin --profile <name> add ./dsh-wdx-relief`.

## Requirements and limits

- DSH Web profile; the plugin depends on the `connection`, `sessions`, and `tools` services.
- A default model must be configured. Advisor mode additionally needs an advisor model selected for the session from the Advisor chip or the settings dropdown; the switch and model are per session. Prediction, advisor reviews, and Ask aside make model calls. The tool-call guard is zero-cost until it fires, then costs at most one extra model step (bounded by the correction limit).
- Reply style is a soft prompt constraint, not a hard length limit.
- Ask aside keeps answers in panel memory only; closing the panel or switching sessions clears them.
- The advisor only sees the current conversation snapshot. Material the main model never put in context is invisible to it, and its advice is text the main model may weigh and reject, not a tool call. Reviews add the advisor call's latency to the reviewed step.
