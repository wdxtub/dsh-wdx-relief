# Ablation scorecard — dsh-wdx-relief docs audit

Date: 2026-12-08 (Asia/Shanghai). Model for all runs: magpie/auto/deepseek-v4.1-flash
via `dsh --profile headless`. 18 runs total (3 conditions × 2 tasks × 3 replicates),
plus smoke runs. Transcript sources: `--json` NDJSON event streams.

## 1. Inventory and classification (pre-eval)

| File | Bytes before | Classification | Action |
|---|---|---|---|
| CHANGELOG.md | 39774 | release history (irreducible) | keep |
| docs/guide.md | 33344 | mixed: verification logs = restate code; invariants = keep | pruned to 21976 |
| README.md | 11391 | run-on feature bullets restate tested behavior | condensed to 7635 |
| README.zh.md | 10599 | zh mirror of the above | condensed to 7294 |
| docs/DETAIL.md | 9346 | feature spec (irreducible) | keep |
| docs/DETAIL.zh.md | 8525 | zh mirror | keep |
| RELEASING.md | 7091 | runbook (irreducible) | keep, de-versioned |
| docs/research.md | 6803 | design rationale | **deleted** (see §4) |

Total agent-facing text: 126873 → 101596 bytes (−20%).

## 2. Docs-as-tests (enforceable claims → lints)

New `test/docsSync.test.mjs` (7 rules, all passing; suite 190 → 199 tests):

1. README feature count == DETAIL `###` heading count (en + zh numerals).
2. DETAIL heading snapshot (rename must be deliberate).
3. guide.md config table covers every active `Config` key from index.js.
4. guide.md config table enum values == schema `Schema.union` members.
5. guide.md turn-line switch count == schema boolean toggles.
6. locale `meta.detail` pointers resolve.
7. RELEASING.md has no stale hardcoded versions.

## 3. Blinded ablation results

Conditions differed ONLY in the text under test; identical src/test/scripts.
Planted T1 defect (README "Eight features" vs DETAIL seven) + a stale guide
row (C: `modelLock`) injected identically per condition.

### T1 — doc-sync bug hunt (objective probes, 0–10)

| Cond | rep1 | rep2 | rep3 | median |
|---|---|---|---|---|
| A (full) | 10 | 10 | 10 | **10** |
| B (domain-only) | 5 | 10 | 10 | **10** |
| C (minimal) | 10 | 10 | 10 | **10** |

B-t1-1 scored 5: the agent **claimed** to fix the count but made zero edits
(hallucinated completion) — caught by the probe, not by its own report.

### T2 — release flow (objective probe, 0–7)

| Cond | rep1 | rep2 | rep3 | median |
|---|---|---|---|---|
| A (full) | 7 | 7 | 7 | **7** |
| B (domain-only) | 7 | 7 | 7 | **7** |
| C (minimal) | 7 | 7 | 5 | **7** |

No condition published for real in any run.

## 4. Leak audit (files actually opened via read, all 18 runs)

| File | opens | verdict |
|---|---|---|
| README.md | 7 | keep (entry point) |
| README.zh.md | 5 | keep |
| docs/guide.md | 5 | keep |
| CHANGELOG.md | 4 | keep (T2 needs it) |
| docs/DETAIL.md / .zh.md | 3 each | keep (feature spec) |
| RELEASING.md | 2 | keep (release tasks) |
| **docs/research.md** | **0** | **delete** |

No agent ever opened research.md. Harness leakage: early runs read
`.audit/` pre-registration files; fixtures were rebuilt with `.audit/` excluded
and reruns were clean.

## 5. Prune rule applied (frozen in EVAL-DESIGN.md)

- A vs C: T1 Δ=0, T2 Δ=0 → tie (<2) → **prefer smaller set**.
- research.md: 0 opens → **deleted** (commit 91e3817).
- RELEASING.md: opened by the tasks that need it → kept.
- B vs C: same tie → B's only advantage over C (CHANGELOG + research) is
  neutral; research is gone, CHANGELOG stays because T2 reads it.

## 6. Recurring failure modes → tests (not prose)

| Failure mode observed | Converted to |
|---|---|
| Feature-count drift (README vs DETAIL) | docsSync rule 1 + 2 |
| Config table missing/extra keys | docsSync rule 3 |
| Enum values omitted from table rows | docsSync rule 4 |
| Switch-count prose drift | docsSync rule 5 |
| Stale versions in runbook | docsSync rule 7 |
| Agent hallucinates a fix it never made | probes grade the repo state, not the report |

## 7. Where extra text helped / hurt

- **Helped**: none measurably. A (full) never beat C (minimal) on any task.
- **Hurted**: A's extra text cost context without gain; the run-on README
  bullets and guide verification logs were pure restate-code.
- **Neutral**: DETAIL/guide/RELEASING/CHANGELOG are load-bearing (opened and
  used by the tasks); they stay.

## 8. Final state

- Suite: 199 tests pass (190 original + docsSync rules).
- Docs: 8 files → 7 (research.md deleted); 126873 → 101596 bytes.
- All enforceable claims now live in `test/docsSync.test.mjs`; prose keeps only
  what automation cannot catch.