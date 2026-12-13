import test from 'node:test'
import assert from 'node:assert/strict'

import { createTrace, DEFAULT_TRACE_LIMIT, MAX_TRACE_TEXT } from '../src/trace.js'

test('trace keeps newest entries first and filters by session', () => {
  let clock = 1000
  const trace = createTrace({ now: () => { clock += 10; return clock } })
  trace.record({ kind: 'advisor', event: 'done', sessionId: 'a', turn: 1, text: '第一轮审阅' })
  trace.record({ kind: 'advisor', event: 'done', sessionId: 'b', turn: 2, text: '另一会话' })
  trace.record({ kind: 'advisor', event: 'done', sessionId: 'a', turn: 1, step: 3, text: '先核对断言' })

  const all = trace.list({})
  assert.equal(all.length, 3)
  assert.equal(all[0].text, '先核对断言')
  assert.equal(all[2].text, '第一轮审阅')

  const mine = trace.list({ sessionId: 'a' })
  assert.equal(mine.length, 2)
  assert.deepEqual(mine.map((item) => item.kind), ['advisor', 'advisor'])

  const limited = trace.list({ sessionId: 'a', limit: 1 })
  assert.equal(limited.length, 1)
  assert.equal(limited[0].kind, 'advisor')
})

test('trace drops the oldest entries past its capacity', () => {
  const trace = createTrace({ limit: 3 })
  for (let index = 1; index <= 5; index += 1) {
    trace.record({ kind: 'advisor', event: 'done', sessionId: 's', turn: index, text: `第 ${index} 条` })
  }
  assert.equal(trace.size(), 3)
  const items = trace.list({})
  assert.deepEqual(items.map((item) => item.turn), [5, 4, 3])

  const defaultTrace = createTrace()
  for (let index = 0; index < DEFAULT_TRACE_LIMIT + 10; index += 1) defaultTrace.record({ kind: 'advisor', event: 'done' })
  assert.equal(defaultTrace.size(), DEFAULT_TRACE_LIMIT)
})

test('trace normalizes hostile entries instead of storing them raw', () => {
  const trace = createTrace()
  const item = trace.record({
    kind: 'not-a-kind',
    event: 'not-an-event',
    sessionId: 42,
    turn: -3,
    step: 1.5,
    text: `  ${'x'.repeat(MAX_TRACE_TEXT + 50)}  `,
    detail: 'a\n\nb',
    model: 'p/m',
    durationMs: -20,
    // 不该被存下来的字段
    secret: 'should not be stored',
  })
  assert.equal(item.kind, 'advisor')
  assert.equal(item.event, 'done')
  assert.equal(item.sessionId, '')
  assert.equal(item.turn, 0)
  assert.equal(item.step, 0)
  assert.equal(item.durationMs, 0)
  assert.ok(item.text.length <= MAX_TRACE_TEXT + 1)
  assert.ok(item.text.endsWith('…'))
  assert.equal(item.detail, 'a b')
  assert.equal('secret' in item, false)
})

test('trace keeps the no-concerns flag for folding consecutive reviews', () => {
  const trace = createTrace()
  const flagged = trace.record({ kind: 'advisor', event: 'skip', noConcerns: true, sessionId: 's', turn: 1, step: 11 })
  const plain = trace.record({ kind: 'advisor', event: 'skip', sessionId: 's', turn: 1, step: 21 })
  assert.equal(flagged.noConcerns, true)
  assert.equal(plain.noConcerns, false)
})

test('trace clear keeps other sessions and can wipe everything', () => {
  const trace = createTrace()
  trace.record({ kind: 'advisor', event: 'done', sessionId: 'a' })
  trace.record({ kind: 'advisor', event: 'done', sessionId: 'b' })
  trace.record({ kind: 'advisor', event: 'done', sessionId: 'a' })

  assert.equal(trace.clear({ sessionId: 'a' }), 2)
  assert.equal(trace.size(), 1)
  assert.equal(trace.list({ sessionId: 'a' }).length, 0)
  assert.equal(trace.list({ sessionId: 'b' }).length, 1)

  assert.equal(trace.clear(), 1)
  assert.equal(trace.size(), 0)
})
