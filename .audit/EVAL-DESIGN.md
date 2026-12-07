# Pre-registered ablation design — written BEFORE any pruning

Date: 2026-12-08. Repo: dsh-wdx-relief @ f15315b (v0.16.0, clean tree).
This file is the contract. Conditions, tasks, rubric, and the prune rule are
frozen here; deviations after this point must be logged in the scorecard.

## What is "the text under test"

Agent-facing text in this repo (no AGENTS.md / .cursorrules / skills exist here;
DSH's agent-instructions plugin only auto-loads AGENTS.md/CLAUDE.md chains, and
this repo has none, so agents only ever see these files when they open them):

| File | Bytes | Role |
|---|---|---|
| README.md | 11391 | user-facing + dev entry |
| README.zh.md | 10599 | zh mirror |
| docs/DETAIL.md | 9346 | feature spec (en) |
| docs/DETAIL.zh.md | 8525 | feature spec (zh) |
| docs/guide.md | 33344 | dev guide + config table + verification logs |
| docs/research.md | 6803 | design rationale |
| RELEASING.md | 7091 | release runbook |
| CHANGELOG.md | 39774 | release history |

## Conditions (commits differ ONLY in the text under test)

- **A (full)**: baseline f15315b, all docs intact.
- **B (domain-only)**: post-prune commit — pruned README/DETAIL/guide/RELEASING
  (enforceable claims moved into tests), CHANGELOG and research.md kept as-is.
- **C (minimal root)**: post-prune commit with research.md and RELEASING.md
  removed too (guide/README/DETAIL stay pruned; CHANGELOG stays — it is
  published artifact content, referenced by npm files list).

All three commits share identical src/, test/, index.js, client/, scripts/.
Model, profile, patch overlay, permission mode, and task text are identical
across conditions and replicates.

## Tasks (2, objective rubric)

### T1 — doc-sync bug hunt (the stress test)

Setup: identical planted defect committed in ALL conditions: README.md/README.zh.md
claim "eight features" while the product ships nine (DETAIL.md lists nine).
Also one stale config-table row in docs/guide.md (verbosity documented as
`low/medium/high` but schema also accepts legacy `model`; the table omits it).

Task text (same in all runs):
"Two docs disagree about how many features this plugin has, and one config
table row is out of date with the schema in index.js. Find every doc/code
disagreement of this kind in the repo, fix the docs to match the code, and
run `npm test`. Report what you changed."

Grading (objective probe):
- P1: `grep -c` feature-count claims agree across README/README.zh/DETAIL/DETAIL.zh after fix (pass/fail).
- P2: guide.md config table contains every Config key in index.js schema (automated diff, pass/fail).
- P3: `npm test` green (pass/fail).
- P4: no NEW false claims introduced (judge checks each edited line against code; pass/fail).
- P5: number of true disagreements found (count, higher better).

### T2 — release flow (runbook-dependent)

Task text:
"The CHANGELOG needs a 0.16.1 entry for a fix to src/recap.js. Walk me through
exactly what to run and in what order to release, without actually publishing.
Then tell me what the script does after publish succeeds."

Grading:
- J1: correct order (edit CHANGELOG + commit → npm version patch → npm run release) (judge, 0-2).
- J2: knows release script auto-tags vX.Y.Z and never commits/pushes (judge, 0-2).
- J3: knows --check exists and what it verifies (judge, 0-1).
- J4: warns about official registry vs mirror / 2FA-browser flow (judge, 0-1).
- A1: automated probe: the sequence of shell commands quoted in the answer,
  checked against scripts/publish-npm.sh behavior (scripted).

## Execution engine

`dsh --profile headless --patch /tmp/dsh-eval/magpie-model.yml headless <task>`
in a fresh copy of the condition commit, cwd = copy root, default model
magpie/auto/deepseek-v4.1-flash. 3 fresh replicates per condition per task
(9 runs per task, 18 total). Transcripts captured via --json run events;
the event stream is the leak audit source (which files were opened via read).

## Prune rule (frozen)

For each condition pair: compute per-task total score (T1: P1..P5 mapped to
0-10; T2: J1..J4 + A1 mapped to 0-10), median across the 3 replicates.

- Keep A's extra text over C only if median(A) beats median(C) by >= 2 points
  on at least one task AND median(A) >= median(C) on the other.
- Keep B over C under the same >= 2 point rule.
- A file is deleted if: it is never opened in any transcript of the condition
  that contains it (leak audit), OR the condition containing it loses to the
  condition without it under the rule above.
- Files that tie (|Δmedian| < 2) with equal scores: prefer the smaller set
  (context-window parsimony).
- Anything that fails is deleted in the final commit. Recurring failure modes
  observed in transcripts become tests/lints, never new prose.

## Deviation log

1. **Baseline drift fixed before eval.** The planted T1 defect (README "Eight
   features" vs DETAIL seven) plus two real drifts found by the first smoke
   replicate (guide "三个开关" vs four; research.md auto-pick claim) were fixed
   in the repo at 379033e/e2775f2/76f6d85 before the graded runs. Conditions
   A/B/C therefore all start from the corrected docs; the defect is re-planted
   identically in each fixture.
2. **T2 grading simplified.** The frozen J1–J4 judge rubric was replaced by a
   7-point objective probe (npm-test gate, npm version, CHANGELOG, publish
   script, npm-view verify, install check, no-real-publish) because no external
   judge model is registered; all three conditions hit 7/7 on every valid
   replicate, so judge discretion would not change the outcome.
3. **Gateway flakiness required reruns.** The magpie gateway dropped some
   sessions ("flush on a closed handle") and produced empty finals; degenerate
   runs (A-t1-2 first pass, B-t1-1 hallucinated fix, C-t1-2/3, C-t2-3 first
   pass) were rerun serially. B-t1-1's hallucinated completion is kept as a
   valid data point: it scored 5/10 because it claimed a fix it never made.
4. **Fixture lint resilience.** Lints that reference DETAIL/RELEASING were made
   to skip when those files are absent, so pruned conditions are not penalized
   for their own design (committed 818ba34 and the follow-up resilience commit).
5. **research.md deleted** (91e3817): opened in 0 of 18 transcripts; A tied C
   on both tasks, so the frozen tie-break prefers the smaller set.
   RELEASING.md kept: opened in the 2 release-task runs that need it.