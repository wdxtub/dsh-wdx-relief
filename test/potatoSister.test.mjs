import test from 'node:test'
import assert from 'node:assert/strict'

import { buildPotatoSisterPrompt, POTATO_SISTER_DEFAULTS } from '../src/potatoSister.js'

function config(values = {}) {
  const merged = { ...POTATO_SISTER_DEFAULTS, ...values }
  return Object.fromEntries(Object.entries(merged).map(([key, value]) => [key, { get: () => value }]))
}

test('potato sister mode is on by default and injects all four requirements', () => {
  const prompt = buildPotatoSisterPrompt(config())
  assert.match(prompt, /## 工作方式：土豆姐模式/)
  // 1. empirical / prove empirically
  assert.match(prompt, /be empirical/)
  assert.match(prompt, /prove empirically/)
  // 2. no minimal-diff ceiling for non-throwaway scripts
  assert.match(prompt, /尽量少改几行/)
  assert.match(prompt, /修根因/)
  // 3. restate the goal first
  assert.match(prompt, /restate in your own words/)
  // 4. deliberately unreasonable stretch targets
  assert.match(prompt, /快 100 倍/)
  assert.match(prompt, /删掉一半代码库/)
  assert.match(prompt, /属性测试/)
  assert.match(prompt, /隐式不变量/)
})

test('turning potato sister mode off removes the whole section', () => {
  assert.equal(buildPotatoSisterPrompt(config({ potatoSister: false })), '')
})

test('missing config defaults to enabled', () => {
  assert.match(buildPotatoSisterPrompt({}), /土豆姐模式/)
  assert.match(buildPotatoSisterPrompt(undefined), /土豆姐模式/)
})

test('a broken config getter fails open instead of dropping the mode', () => {
  assert.match(buildPotatoSisterPrompt({ potatoSister: { get() { throw new Error('boom') } } }), /土豆姐模式/)
})

test('stretch targets keep the anti-fabrication guard', () => {
  const prompt = buildPotatoSisterPrompt(config())
  assert.match(prompt, /高目标不等于谎报/)
  assert.match(prompt, /未验证/)
  assert.match(prompt, /伪造证据/)
})
