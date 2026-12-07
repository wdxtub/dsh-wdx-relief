# Inventory & classification — agent-facing text (2026-12-08)

Repo: dsh-wdx-relief @ f15315b (v0.16.0). No AGENTS.md, no .cursorrules, no
skills directory exist in this repo. DSH's agent-instructions plugin only
auto-loads AGENTS.md/CLAUDE.md chains (repo root → cwd); this repo has none,
so **agents only ever see the text below when they open it**. The parent
workspace file `../AGENTS.md` (WhatThey) is outside this repo's `.git` root
and is not auto-loaded for repo-rooted sessions.

## Byte sizes

| File | Bytes | Lines | Audience |
|---|---|---|---|
| CHANGELOG.md | 39,774 | 233 | users + npm artifact |
| docs/guide.md | 33,344 | 307 | maintainers/agents |
| README.md | 11,391 | 67 | users + agents |
| README.zh.md | 10,599 | 67 | users + agents |
| docs/DETAIL.md | 9,346 | 59 | users + agents |
| docs/DETAIL.zh.md | 8,525 | 59 | users + agents |
| RELEASING.md | 7,091 | 169 | maintainer/agent |
| docs/research.md | 6,803 | 67 | design rationale |
| **Total** | **126,873** | | |

(Plus `../AGENTS.md` 4,147 B — parent workspace, not repo-facing; left alone.)

## Claim classification

### A. Restates code or types → DELETE (now covered by tests)

| Claim | Where | Replaced by |
|---|---|---|
| Config field table (20 rows: defaults, ranges) | guide.md §配置页 | `test/docsSync.test.mjs` "guide config table" (keys vs index.js schema) + schema `.description()`/`.default()` are the source of truth |
| "Eight/Nine features" count | README, README.zh, DETAIL, DETAIL.zh | `docsSync.test.mjs` "feature count" + "headings stable" |
| Install/dev commands (`dsh plugin add`, `pnpm test`) | README, README.zh | `docsSync.test.mjs` "install/dev commands" vs package.json |
| locale `meta.detail` pointers | locale/*.json | `docsSync.test.mjs` "locale pointers resolve" |
| Published files list | package.json files | `docsSync.test.mjs` "files list covers docs" |
| btw context limits (6 messages / 1200 chars / 5000 total) | guide.md §旁问 | already in `test/btw.test.mjs` (bounded tail) |
| Recap thresholds (minTurns 1, Jaccard 0.9, 40 words, 300 cap) | guide.md, DETAIL | `test/recap.test.mjs`, `test/recapHistory.test.mjs` |
| Progress intervals/grace (600s, 120s grace, 30s tick) | guide.md | `test/progressWatch.test.mjs` + exported constants |
| Model chain behavior (12s timeout, 30s chain, 2048 tokens, lowest reasoning) | guide.md, DETAIL | `test/recap.test.mjs` (generateSummary/generateProgressSummary) |
| Tool-call guard M2/M3/M4/M7/M8/M9 seams | guide.md §守卫 | `test/toolCallDetect.test.mjs`, `test/toolCallRepair.test.mjs` |
| Style prompt compilation (only effective items, 2000 char cap) | guide.md §回复风格 | `test/style.test.mjs` |
| HMR effectiveness table (3 rows) | guide.md, README | irreducible? No — it's DSH host behavior, not this repo's code. KEEP (short) |

### B. Mechanically enforceable → CONVERTED (see test/docsSync.test.mjs)

- Feature count consistency across the 4 docs.
- Config table ↔ schema key set (active keys in, legacy keys out).
- Install commands ↔ package.json name/scripts.
- Locale meta pointers resolve.
- package.json files ↔ shipped docs.

### C. Irreducible judgment calls → KEEP (candidate, only if concise)

| Claim | Where | Why irreducible |
|---|---|---|
| Design rationale (6-parameter attention-delivery model, why each toggle exists) | research.md | No code encodes "why"; it's the spec's soul. KEEP but it's 6.8KB — prune rule applies. |
| Known limitations list (soft prompt constraint, panel-memory-only, DOM coupling) | guide.md §已知限制, DETAIL | Genuinely not enforceable; they're promises about behavior. KEEP condensed. |
| HMR/restart guidance | guide.md, README | Host behavior, not repo code. KEEP condensed. |
| Release runbook (2FA browser flow, never ask for OTP, no auto-push) | RELEASING.md | Judgment + safety rules an agent must follow; script enforces parts. KEEP but shrink. |
| Verification logs (0.3.1–0.15.0 实机验证) | guide.md | Historical record, not instructions. MOVE to CHANGELOG or delete. |
| "有意偏离调研" rationale | research.md §4 | Judgment. KEEP if research.md survives. |

## Drift found by the new lint (proof the prose was dead)

1. README.md/README.zh.md say "Eight features"; DETAIL.md lists 7 headings;
   DETAIL.zh.md says "九个功能" (nine). Three docs, three numbers. The lint
   now forces them to agree with the DETAIL heading count.
2. guide.md config table omits nothing active (passes after legacy exclusion),
   but documents no legacy keys — correct.
3. guide.md carries version-stamped verification logs (0.3.1/0.4.0/0.10.0/0.15.0)
   that are stale history, not current instructions.

## Decision (pre-registered rule applies)

- Delete: verification-log sections of guide.md; redundant feature-count prose
  (replaced by lint); config-table prose that restates schema descriptions.
- Keep pending eval: research.md, RELEASING.md, known-limitations, HMR table.
- The eval (EVAL-DESIGN.md) decides whether research.md/RELEASING.md earn
  their bytes; the lint decides the rest permanently.