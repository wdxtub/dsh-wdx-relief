import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { createAdvisorPrefs } from '../src/advisorPrefs.js'

function tempFile() {
  const root = mkdtempSync(join(tmpdir(), 'wdx-prefs-'))
  const dir = join(root, 'wdx-relief')
  mkdirSync(dir, { recursive: true })
  return { root, file: join(dir, 'advisor.json') }
}

test('v1 global prefs migrate to defaults, and sessions inherit until overridden', () => {
  const { root, file } = tempFile()
  writeFileSync(file, JSON.stringify({ version: 1, provider: 'p', model: 'm', enabled: true }))
  const prefs = createAdvisorPrefs({ file })
  assert.equal(prefs.defaultsKnown(), true)
  assert.deepEqual(prefs.defaults(), { provider: 'p', model: 'm', enabled: true, reasoning: '' })
  assert.equal(prefs.session('session-a'), null)

  prefs.setSelection('session-a', { provider: 'p', model: 'strong' })
  const a = prefs.session('session-a')
  assert.equal(a.provider, 'p')
  assert.equal(a.model, 'strong')
  // defaults 不被会话动作改动。
  assert.deepEqual(prefs.defaults(), { provider: 'p', model: 'm', enabled: true, reasoning: '' })
  assert.equal(prefs.session('session-b'), null)

  prefs.setEnabled('session-a', true)
  assert.equal(prefs.session('session-a').enabled, true)
  // 没有显式选择字段的会话只覆盖开关，模型继续继承 defaults。
  prefs.setEnabled('session-b', false)
  assert.equal(prefs.session('session-b').enabled, false)
  assert.equal('provider' in prefs.session('session-b'), false)

  rmSync(root, { recursive: true, force: true })
})

test('explicit none is stored separately from "never configured"', () => {
  const { root, file } = tempFile()
  const prefs = createAdvisorPrefs({ file })
  assert.equal(prefs.defaultsKnown(), false)
  prefs.setSelection('session-a', { provider: 'p', model: 'strong' })
  prefs.setSelection('session-b', { provider: '', model: '' })
  prefs.setEnabled('session-b', false)
  assert.equal(prefs.session('session-b').provider, '')
  assert.equal(prefs.session('session-b').model, '')
  assert.equal(prefs.session('session-b').enabled, false)
  assert.equal('provider' in prefs.session('session-a'), true)

  // 重新从文件读，会话覆盖和 defaultsKnown 都保留。
  const reloaded = createAdvisorPrefs({ file })
  assert.equal(reloaded.defaultsKnown(), false)
  assert.equal(reloaded.session('session-a').model, 'strong')
  assert.equal(reloaded.session('session-b').provider, '')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).version, 2)
  rmSync(root, { recursive: true, force: true })
})

test('toggling the default switch does not mark the model selection as configured', () => {
  const { root, file } = tempFile()
  const prefs = createAdvisorPrefs({ file })
  prefs.setEnabled('', true)
  assert.equal(prefs.defaultsKnown(), true)
  assert.equal(prefs.selectionKnown(), false, 'a switch-only action leaves the model on Config')
  prefs.setSelection('', { provider: 'p', model: 'm' })
  assert.equal(prefs.selectionKnown(), true)
  prefs.setEnabled('', false)
  assert.equal(prefs.selectionKnown(), true, 'toggling later must not erase the selection flag')

  const reloaded = createAdvisorPrefs({ file })
  assert.equal(reloaded.selectionKnown(), true)
  assert.deepEqual(reloaded.defaults(), { provider: 'p', model: 'm', enabled: false, reasoning: '' })
  rmSync(root, { recursive: true, force: true })
})

test('a v2 file with a string version or missing version keeps its session overrides', () => {
  const { root, file } = tempFile()
  writeFileSync(file, JSON.stringify({
    version: '2',
    defaults: { provider: '', model: '', enabled: true },
    defaultsKnown: true,
    sessions: { 'session-a': { provider: 'p', model: 'strong', updatedAt: 1 } },
  }))
  const prefs = createAdvisorPrefs({ file })
  assert.equal(prefs.session('session-a').model, 'strong')
  assert.equal(prefs.selectionKnown(), false)

  writeFileSync(file, JSON.stringify({
    defaults: { provider: 'p', model: 'm', enabled: false },
    defaultsKnown: true,
    sessions: { 'session-b': { enabled: false, updatedAt: 1 } },
  }))
  const noVersion = createAdvisorPrefs({ file })
  assert.equal(noVersion.session('session-b').enabled, false)
  assert.equal(noVersion.selectionKnown(), true)
  rmSync(root, { recursive: true, force: true })
})

test('clearing a session keeps the defaults; clearing defaults keeps session overrides', () => {
  const { root, file } = tempFile()
  const prefs = createAdvisorPrefs({ file })
  prefs.setEnabled('', true)
  prefs.setSelection('', { provider: 'p', model: 'm' })
  prefs.setSelection('session-a', { provider: 'p', model: 'a' })
  prefs.setEnabled('session-a', true)
  assert.deepEqual(prefs.defaults(), { provider: 'p', model: 'm', enabled: true, reasoning: '' })

  prefs.clear('session-a')
  assert.equal(prefs.session('session-a'), null)
  assert.deepEqual(prefs.defaults(), { provider: 'p', model: 'm', enabled: true, reasoning: '' })

  prefs.clear('')
  assert.deepEqual(prefs.defaults(), { provider: '', model: '', enabled: null, reasoning: '' })
  assert.equal(prefs.defaultsKnown(), true)
  rmSync(root, { recursive: true, force: true })
})

test('an unreadable advisor file is preserved before the next save', () => {
  const { root, file } = tempFile()
  writeFileSync(file, '{"version":2,"defaults":', 'utf8')
  const prefs = createAdvisorPrefs({ file })
  assert.equal(prefs.defaultsKnown(), false)
  const backups = readdirSync(join(root, 'wdx-relief')).filter((name) => name.startsWith('advisor.json.corrupt-'))
  assert.equal(backups.length, 1)
  assert.match(readFileSync(join(root, 'wdx-relief', backups[0]), 'utf8'), /defaults/)
  assert.equal(prefs.setSelection('session-a', { provider: 'p', model: 'm' }), true)
  const now = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(now.version, 2)
  assert.equal(now.sessions['session-a'].model, 'm')
})

test('advisor preference writes report failure instead of pretending success', () => {
  const { root, file } = tempFile()
  const prefs = createAdvisorPrefs({ file })
  chmodSync(join(root, 'wdx-relief'), 0o555)
  try {
    assert.equal(prefs.setSelection('session-a', { provider: 'p', model: 'm' }), false)
    assert.equal(prefs.setEnabled('session-a', true), false)
  } finally {
    chmodSync(join(root, 'wdx-relief'), 0o755)
  }
})
