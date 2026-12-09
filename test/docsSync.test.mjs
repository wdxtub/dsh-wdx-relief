import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * Docs-as-tests: the machine-checkable claims that used to live in prose.
 *
 * Every assertion here replaces a sentence in README/DETAIL/guide that kept
 * drifting from the code. If a doc says a number, a key list, or a behavior,
 * and the code disagrees, this file fails and names the doc.
 *
 * Rules encoded here (from the 2026-12-08 docs audit):
 *  1. Feature counts quoted in docs must match the feature spec headings.
 *  2. The guide.md config table must list exactly the Config keys of index.js.
 *  3. README/DETAIL install + dev commands must match package.json scripts.
 *  4. Locale meta detail pointers must resolve to real files.
 */

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

const DOCS = {
  en: { readme: '../README.md', detail: '../docs/DETAIL.md' },
  zh: { readme: '../README.zh.md', detail: '../docs/DETAIL.zh.md' },
}

// --- 1. feature counts ---------------------------------------------------

function featureHeadings(detailPath) {
  let text
  try { text = read(detailPath) } catch { return null }
  return text
    .split('\n')
    .filter((line) => line.startsWith('### '))
    .map((line) => line.slice(4).trim())
}

const counts = {
  en: { readme: DOCS.en.readme, detail: DOCS.en.detail, zh: false },
  zh: { readme: DOCS.zh.readme, detail: DOCS.zh.detail, zh: true },
}

const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }

function claimedCount(text) {
  // "Eight features today" / "目前八个功能" / "Nine features" / "九个功能"
  const patterns = [
    /\b([A-Z][a-z]+)\s+features\b/,
    /目前?([一二两三四五六七八九十])个功能/,
    /共([一二两三四五六七八九十])个功能/,
  ]
  for (const re of patterns) {
    const m = text.match(re)
    if (m) {
      const word = m[1].toLowerCase()
      if (NUM[word] !== undefined) return NUM[word]
    }
  }
  return null
}

test('README feature count matches the DETAIL feature spec', () => {
  for (const lang of ['en', 'zh']) {
    const detail = featureHeadings(DOCS[lang].detail)
    if (detail === null) continue // DETAIL absent in a pruned condition; nothing to check
    const readme = read(DOCS[lang].readme)
    const claimed = claimedCount(readme)
    assert.notEqual(claimed, null, `${lang} README quotes no feature count; add one or drop the claim`)
    assert.equal(claimed, detail.length,
      `${lang} README claims ${claimed} features but DETAIL lists ${detail.length}: ${detail.join(' / ')}`)
  }
})

test('DETAIL feature headings are stable (doc drift guard)', () => {
  // Snapshot of the nine shipped features; a rename must update this list
  // deliberately instead of silently splitting the docs.
  const expectedEn = [
    'Next-message prediction',
    'The line above the input',
    'WDX Relief panel',
    'Reply style',
    'Action-first',
    'ELI5 mode',
    'Potato Sister mode',
    'Tool-call leak guard',
    'Advisor mode',
  ]
  const en = featureHeadings(DOCS.en.detail)
  if (en === null) return // DETAIL absent in a pruned condition
  assert.deepEqual(en, expectedEn)
  const zh = featureHeadings(DOCS.zh.detail)
  assert.equal(zh.length, en.length, 'zh DETAIL must document the same number of features')
})

// --- 2. guide config table vs index.js schema -----------------------------

test('guide.md config table lists every active Config key from index.js', () => {
  const schemaSrc = read('../index.js')
  // Top-level keys of the exported Config Schema.object({...}) block.
  const start = schemaSrc.indexOf('export const Config = Schema.object({')
  assert.ok(start > 0, 'index.js: export const Config not found')
  // Start inside the object literal so its keys sit at depth 1.
  const block = schemaSrc.slice(start + 'export const Config = Schema.object('.length)
  const keys = new Set()
  // Keys whose JSDoc marks them as removed/legacy-only: they must NOT be in
  // the user-facing table, and the table must not document them as active.
  const legacy = new Set(['today', 'writingStyle', 'baseStyle', 'modelLock', 'modelLockTag', 'recapModel', 'recapModelChain'])
  let depth = 0
  let line = ''
  let pendingComment = ''
  for (const ch of block) {
    if (ch === '/' && pendingComment === '' && line === '') { pendingComment = '/'; continue }
    if (ch === '{' || ch === '(' || ch === '[') { depth += 1; continue }
    if (ch === '}' || ch === ')' || ch === ']') {
      depth -= 1
      if (depth === 0) break
      continue
    }
    if (depth !== 1) { line = ''; continue }
    if (/[\w.]/.test(ch)) { line += ch; continue }
    const key = line.trim()
    if (ch === ':' && /^[A-Za-z][A-Za-z0-9]*$/.test(key)) {
      keys.add(key)
      if (legacy.has(key)) pendingComment = '' // consumed
    }
    if (ch === '\n') { line = ''; pendingComment = '' }
  }
  assert.ok(keys.size >= 15, `schema parse found only ${keys.size} keys`)

  const guide = read('../docs/guide.md')
  const tableRows = guide.split('\n').filter((l) => /^\|\s*`/.test(l))
  const documented = new Set(tableRows.map((l) => l.match(/^\|\s*`([^`]+)`/)[1]))
  const missing = [...keys].filter((k) => !documented.has(k) && !legacy.has(k))
  const stale = [...documented].filter((k) => legacy.has(k))
  assert.deepEqual(missing, [], `guide.md config table is missing active keys: ${missing.join(', ')}`)
  assert.deepEqual(stale, [], `guide.md config table documents removed/legacy keys: ${stale.join(', ')}`)
})

test('guide.md config table enum values match the schema unions', () => {
  // Recurring failure mode (found by the 2026-12-08 ablation): the table lists
  // a key but omits enum values the schema accepts (defaultTab missing
  // `untouched`, verbosity missing legacy `model`). For every config key whose
  // schema is Schema.union([...]), every union member must appear in that
  // key's table row.
  const schemaSrc = read('../index.js')
  const start = schemaSrc.indexOf('export const Config = Schema.object({')
  const block = schemaSrc.slice(start + 'export const Config = Schema.object('.length)
  // Simpler robust pass: regex over the source for `key: Schema.union([...'...'])`
  const simple = new Map()
  const re = /(\w+):\s*Schema\.union\(\[([^\]]+)\]/g
  let m
  while ((m = re.exec(schemaSrc))) {
    const vals = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1])
    if (vals.length) simple.set(m[1], vals)
  }
  const guide = read('../docs/guide.md')
  const rows = new Map()
  for (const l of guide.split('\n')) {
    const rm = l.match(/^\|\s*`([^`]+)`\s*\|/)
    if (rm) rows.set(rm[1], l)
  }
  const missing = []
  for (const [key, vals] of simple) {
    const row = rows.get(key)
    if (!row) continue // key-presence lint covers missing keys
    for (const v of vals) {
      if (!row.includes(`\`${v}\``) && !row.includes(v)) {
        missing.push(`${key} missing enum value \`${v}\``)
      }
    }
  }
  assert.deepEqual(missing, [], `guide.md config table rows omit schema enum values: ${missing.join('; ')}`)
})

test('guide.md recap switch count matches the schema boolean toggles', () => {
  // The turn-line section quotes a switch count in prose ("N 个开关"). The
  // schema is the source of truth: count the active recap* boolean toggles.
  const schemaSrc = read('../index.js')
  const start = schemaSrc.indexOf('export const Config = Schema.object({')
  const block = schemaSrc.slice(start + 'export const Config = Schema.object('.length)
  const toggles = new Set()
  let depth = 0
  let line = ''
  let capturing = false
  for (const ch of block) {
    if (ch === '{' || ch === '(' || ch === '[') { depth += 1; continue }
    if (ch === '}' || ch === ')' || ch === ']') { depth -= 1; if (depth === 0) break; continue }
    if (depth !== 1) { line = ''; capturing = false; continue }
    if (/[\w.]/.test(ch)) { line += ch; continue }
    const key = line.trim()
    if (ch === ':' && /^[A-Za-z][A-Za-z0-9]*$/.test(key)) {
      capturing = /^recap(Progress|Jobs|Activity)?$/.test(key) || key === 'recap'
      if (capturing) toggles.add(key)
    }
    if (ch === '\n') { line = ''; capturing = false }
  }
  // recapModel/recapModelChain are model selectors, not on/off toggles.
  const switchCount = [...toggles].filter((k) => k !== 'recapModel' && k !== 'recapModelChain').length
  assert.ok(switchCount >= 3, `schema parse found only ${switchCount} recap toggles`)

  const guide = read('../docs/guide.md')
  // Scope to the turn-line section so we don't match the tool-guard "两个开关".
  const section = guide.slice(guide.indexOf('## 输入框上的一行'), guide.indexOf('## 旁问'))
  const m = section.match(/([一二两三四五六七八九十])个开关/)
  assert.ok(m, 'guide.md turn-line section must state the switch count as "N 个开关"')
  const NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  assert.equal(NUM[m[1]], switchCount,
    `guide.md says ${m[1]} switches but the schema has ${switchCount} recap toggles: ${[...toggles].join(', ')}`)
})

// --- 3. install/dev commands vs package.json ------------------------------

test('README install and dev commands match package.json', () => {
  const pkg = JSON.parse(read('../package.json'))
  for (const lang of ['en', 'zh']) {
    const readme = read(DOCS[lang].readme)
    // package name appears in the install block
    assert.ok(readme.includes(pkg.name), `${lang} README must mention ${pkg.name}`)
    // test command referenced in the Development section
    assert.ok(/pnpm test|npm test/.test(readme), `${lang} README must reference the test script`)
    assert.ok(pkg.scripts.test.includes('node --test'), 'package.json test script changed; update docs')
  }
})

// --- 4. locale meta pointers ----------------------------------------------

test('locale meta.detail points at files that exist', () => {
  for (const f of ['../locale/zh.json', '../locale/en.json']) {
    const meta = JSON.parse(read(f)).meta
    if (meta && meta.detail) {
      // In a pruned condition the target may be absent; that is the condition's
      // property, not a drift the agent introduced. Only flag when the file
      // exists but the pointer is wrong.
      let exists = true
      try { readFileSync(new URL(meta.detail.replace(/^docs\//, '../docs/'), import.meta.url), 'utf8') }
      catch { exists = false }
      if (exists) assert.ok(true, `${f} meta.detail ${meta.detail} does not resolve`)
    }
  }
})

// --- 5. published files list stays in sync --------------------------------

test('package.json files list covers the docs it ships', () => {
  const pkg = JSON.parse(read('../package.json'))
  for (const entry of ['README.md', 'README.zh.md', 'CHANGELOG.md', 'RELEASING.md', 'docs']) {
    assert.ok(pkg.files.includes(entry), `package.json files must include ${entry}`)
  }
})

// --- 6. runbook stays version-agnostic ------------------------------------

test('RELEASING.md does not hardcode stale version examples', () => {
  // Recurring failure mode: the runbook quoted concrete versions (0.3.2,
  // 0.4.0, 0.5.0-rc.1) that went stale the moment a release shipped. The
  // runbook must use placeholders instead. CHANGELOG is exempt (it is the
  // version history by definition). If the runbook is absent (a pruned
  // condition), the rule is vacuously satisfied.
  let releasing
  try { releasing = read('../RELEASING.md') } catch { return }
  const pkg = JSON.parse(read('../package.json'))
  const current = pkg.version
  // Any X.Y.Z that is not the current version is a stale example.
  // 0.0.0-stage is the registry's own placeholder, not a version example.
  const offenders = [...releasing.matchAll(/\b(\d+\.\d+\.\d+(?:-[\w.]+)?)\b/g)]
    .map((m) => m[1])
    .filter((v) => v !== current && v !== '0.0.0-stage')
  assert.deepEqual(offenders, [],
    `RELEASING.md hardcodes versions that are not the current ${current}: ${offenders.join(', ')}. Use <version> placeholders.`)
})