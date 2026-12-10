import test from 'node:test'
import assert from 'node:assert/strict'

import { advisorContextOf, createLlmStats, markAdvisorCall, markTraceCall, summarizeRequest, traceContextOf } from '../src/llmStats.js'

function textBlock(text) {
  return { type: 'text', text }
}

test('summarizeRequest describes the main request structure without full text', () => {
  const options = {
    provider: 'p',
    model: 'm',
    sessionId: 's',
    messages: [
      { role: 'system', content: [textBlock('S'.repeat(100))] },
      { role: 'user', content: [textBlock('hello world')] },
      {
        role: 'assistant',
        content: [textBlock('ok'), { type: 'tool-call', id: 't1', name: 'bash', arguments: '{"command":"ls"}' }],
      },
      { role: 'tool', content: [textBlock('a\nb')], toolCallId: 't1' },
    ],
    tools: [
      { name: 'bash', description: 'run a command', parameters: { type: 'object' } },
      { name: 'read', description: 'read a file', parameters: { type: 'object' } },
    ],
    toolHistory: { tools: [{ name: 'bash' }], updates: [{ messageId: 'm1', additions: [] }] },
    temperature: 0.7,
    maxTokens: 1000,
    reasoningEffort: 'low',
  }
  const summary = summarizeRequest(options, 'main')
  assert.equal(summary.kind, 'main')
  assert.equal(summary.provider, 'p')
  assert.equal(summary.model, 'm')
  assert.equal(summary.messageCount, 4)
  assert.equal(summary.systemChars, 100)
  assert.equal(summary.systemMessages, 1)
  assert.equal(summary.messages.length, 4)
  assert.equal(summary.messages[1].role, 'user')
  assert.equal(summary.messages[1].preview, 'hello world')
  assert.equal(summary.messages[2].blocks['tool-call'], 1)
  assert.equal(summary.messages[2].tools, 'bash')
  assert.equal(summary.roles.user, 1)
  assert.equal(summary.roles.assistant, 1)
  assert.equal(summary.tools.count, 2)
  assert.deepEqual(summary.tools.names, ['bash', 'read'])
  assert.equal(summary.toolHistory.updates, 1)
  assert.equal(summary.params.temperature, 0.7)
  assert.equal(summary.params.maxTokens, 1000)
  assert.equal(summary.params.reasoningEffort, 'low')
  // 全文不保留，只留短预览；总字符数是精确的。
  assert.ok(summary.totalChars > 0)
  assert.ok(summary.messages.every((message) => message.preview.length <= 161))
})

test('summarizeRequest caps previews but keeps totals for long transcripts', () => {
  const messages = []
  for (let index = 0; index < 30; index += 1) {
    messages.push({ role: index === 0 ? 'system' : 'user', content: [textBlock(`message ${index} `.repeat(20))] })
  }
  const summary = summarizeRequest({ messages, provider: 'p', model: 'm' }, 'main')
  assert.equal(summary.messageCount, 30)
  assert.equal(summary.messages.length, 24)
  assert.equal(summary.omitted, 6)
  assert.equal(summary.messages[0].index, 0)
  assert.equal(summary.messages[1].index, 1)
  assert.equal(summary.messages[2].index, 2)
  assert.equal(summary.messages[3].index, 3)
  assert.equal(summary.messages[4].index, 10)
  assert.equal(summary.messages[summary.messages.length - 1].index, 29)
})

test('summarizeRequest handles the advisor system and transcript prompt', () => {
  const prompt = 'Transcript:\n\nuser: fix it\n\nReply with NO_CONCERNS'
  const summary = summarizeRequest({
    provider: 'p',
    model: 'advisor',
    system: 'You are an advisor.',
    messages: [{ role: 'user', content: [textBlock(prompt)] }],
    maxTokens: 400,
    temperature: 0.2,
  }, 'advisor')
  assert.equal(summary.kind, 'advisor')
  assert.equal(summary.systemChars, 'You are an advisor.'.length)
  assert.equal(summary.messageCount, 1)
  assert.equal(summary.messages[0].preview, prompt.replace(/\s+/g, ' '))
  assert.equal(summary.tools.count, 0)
  assert.equal(summary.params.temperature, 0.2)
})

test('advisor calls are marked on the exact options object', () => {
  const options = { provider: 'p' }
  assert.equal(markAdvisorCall(options, { sessionId: 's', turn: 2, step: 11 }), options)
  assert.deepEqual(advisorContextOf(options), { sessionId: 's', turn: 2, step: 11 })
  assert.equal(advisorContextOf({}), null)
  assert.equal(advisorContextOf(null), null)
})

test('summary/progress calls are marked and recorded in their own bucket', () => {
  const options = { provider: 'p', model: 'm', messages: [] }
  assert.equal(markTraceCall(options, { sessionId: 's', kind: 'summary' }), options)
  assert.deepEqual(traceContextOf(options), { sessionId: 's', kind: 'summary' })
  assert.equal(traceContextOf({}), null)

  const stats = createLlmStats()
  stats.record({
    sessionId: 's',
    kind: 'summary',
    provider: 'p',
    model: 'm',
    startedAt: 1000,
    endedAt: 1100,
    firstTokenAt: 1040,
    usage: { inputTokens: 500, outputTokens: 40, cacheReadTokens: 200, cacheWriteTokens: 0 },
    structure: { kind: 'summary' },
  })
  const snap = stats.snapshot('s')
  assert.equal(snap.summary.calls, 1)
  assert.equal(snap.summary.inputTokens, 500)
  assert.equal(snap.summary.outputTokens, 40)
  assert.equal(snap.summary.cacheReadTokens, 200)
  assert.equal(snap.summary.avgTtftMs, 40)
  assert.deepEqual(snap.input.summary, { kind: 'summary' })
})

test('stats snapshot sums usage, TTFT and decode throughput per kind', () => {
  let clock = 2000
  const stats = createLlmStats({ now: () => clock })
  const structure = { kind: 'main' }
  stats.record({
    sessionId: 's',
    kind: 'main',
    provider: 'p',
    model: 'm',
    startedAt: 1000,
    endedAt: 1100,
    firstTokenAt: 1040,
    usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 30, cacheWriteTokens: 10, reasoningTokens: 5 },
    structure,
  })
  stats.record({
    sessionId: 's',
    kind: 'advisor',
    provider: 'p',
    model: 'a',
    startedAt: 1200,
    endedAt: 1300,
    firstTokenAt: 1250,
    usage: { inputTokens: 80, outputTokens: 5, cacheReadTokens: 20 },
  })
  clock = 1400
  const snap = stats.snapshot('s')
  assert.equal(snap.main.calls, 1)
  assert.equal(snap.main.usageCalls, 1)
  assert.equal(snap.main.provider, 'p')
  assert.equal(snap.main.model, 'm')
  assert.equal(snap.main.inputTokens, 100)
  assert.equal(snap.main.outputTokens, 50)
  assert.equal(snap.main.cacheReadTokens, 30)
  assert.equal(snap.main.cacheWriteTokens, 10)
  assert.equal(snap.main.reasoningTokens, 5)
  assert.equal(snap.main.avgTtftMs, 40)
  assert.ok(Math.abs(snap.main.tokensPerSecond - 50 / (60 / 1000)) < 0.001)
  assert.equal(snap.main.durationMs, 100)
  assert.equal(snap.main.lastAt, 2000)
  assert.equal(snap.main.errors, 0)
  assert.deepEqual(snap.input.main, structure)
  assert.equal(snap.advisor.calls, 1)
  assert.equal(snap.advisor.inputTokens, 80)
  assert.equal(snap.advisor.outputTokens, 5)
  assert.equal(snap.advisor.cacheWriteTokens, 0)
  assert.equal(snap.advisor.avgTtftMs, 50)
  assert.equal(snap.input.advisor, null)
  assert.equal(stats.snapshot('other'), null)
})

test('stats count failures, keep the latest structure, and bound sessions', () => {
  const stats = createLlmStats({ sessionLimit: 2 })
  stats.record({ sessionId: 'a', kind: 'main', startedAt: 1, endedAt: 2, firstTokenAt: 1, error: 'boom', structure: { v: 1 } })
  stats.record({ sessionId: 'a', kind: 'main', startedAt: 3, endedAt: 5, firstTokenAt: 4, structure: { v: 2 } })
  stats.record({ sessionId: 'b', kind: 'advisor', startedAt: 6, endedAt: 7, usage: { inputTokens: 1 } })
  const snap = stats.snapshot('a')
  assert.equal(snap.main.calls, 2)
  assert.equal(snap.main.errors, 1)
  assert.equal(snap.main.lastError, 'boom')
  assert.equal(snap.main.usageCalls, 0)
  assert.equal(snap.main.avgTtftMs, 0.5)
  assert.equal(snap.input.main.v, 2)
  stats.record({ sessionId: 'c', kind: 'main', startedAt: 8, endedAt: 9 })
  // 最多两个会话：a 是最老的，被 c 挤掉；b、c 保留。
  assert.equal(stats.snapshot('a'), null)
  assert.equal(stats.snapshot('b') !== null, true)
  assert.equal(stats.snapshot('c') !== null, true)
})

test('failed calls with no first token do not pollute TTFT or tokens-per-second', () => {
  const stats = createLlmStats()
  stats.record({ sessionId: 's', kind: 'main', provider: 'p', model: 'm', startedAt: 1, endedAt: 2, firstTokenAt: 0, error: 'boom' })
  stats.record({ sessionId: 's', kind: 'main', provider: 'p', model: 'm', startedAt: 3, endedAt: 5, firstTokenAt: 4, usage: { outputTokens: 10 } })
  const snap = stats.snapshot('s')
  assert.equal(snap.main.calls, 2)
  assert.equal(snap.main.errors, 1)
  assert.equal(snap.main.avgTtftMs, 1, 'only the call with a real first token counts')
  assert.ok(Math.abs(snap.main.tokensPerSecond - 10000) < 1, 'failed call does not inflate decode time')
})

test('all-zero usage from a failed call is not treated as known token data', () => {
  // pi-ai 的错误事件也发 usage chunk；网关失败时常常是全 0。
  // 这种 usage 不能让日志页把「输入 0」当成已知事实显示。
  const stats = createLlmStats()
  stats.record({
    sessionId: 's', kind: 'advisor', provider: 'p', model: 'a',
    startedAt: 1, endedAt: 2, firstTokenAt: 0,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    error: 'an empty reply',
  })
  const snap = stats.snapshot('s')
  assert.equal(snap.advisor.calls, 1)
  assert.equal(snap.advisor.usageCalls, 1, 'usage chunk 确实到达，计数不变')
  assert.equal(snap.advisor.usageKnown, false, '全 0 usage 不是已知 token 数据')
  assert.equal(snap.advisor.inputTokens, 0)

  // 同一次调用如果带了真实 token，就是已知。
  stats.record({
    sessionId: 's2', kind: 'advisor', provider: 'p', model: 'a',
    startedAt: 1, endedAt: 2, firstTokenAt: 1,
    usage: { inputTokens: 100, outputTokens: 5 },
  })
  assert.equal(stats.snapshot('s2').advisor.usageKnown, true)

  // 只有缓存读、没有输入输出的调用也算已知。
  stats.record({
    sessionId: 's3', kind: 'main', provider: 'p', model: 'm',
    startedAt: 1, endedAt: 2, firstTokenAt: 1,
    usage: { cacheReadTokens: 50 },
  })
  assert.equal(stats.snapshot('s3').main.usageKnown, true)
})
