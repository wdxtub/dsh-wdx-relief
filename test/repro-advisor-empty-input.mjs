// 复现脚本（诊断留档，不被 npm test 的 *.test.mjs glob 收进去）：
// 对比「顾问请求实际发出的 payload」和「统计记账结果」。
// 场景 = 截图里的失败：模型回了全是 reasoning 的流，然后以 PLAI_ERROR 结束，
// 没有 usage chunk。验证两件事：
//  1. stream 收到的 options.messages 是否非空（payload 有没有输入）；
//  2. 同一次失败在 llmStats 里记成什么（input/output 是不是 0）。
import assert from 'node:assert'
import { createAdvisorReviewer, buildAdvisorTranscript } from '../src/advisor.js'
import { createLlmStats } from '../src/llmStats.js'

const sessionId = 'repro-session'

// 模拟一段有内容的会话（system + user + assistant），转成 deriveMessages 的输出。
const messages = [
  { role: 'system', content: [{ type: 'text', text: 'You are a coding agent.' }] },
  { role: 'user', content: [{ type: 'text', text: 'Fix the bug in parser.ts' }] },
  { role: 'assistant', content: [{ type: 'text', text: 'I will read the file first.' }] },
]
const transcript = buildAdvisorTranscript(messages)
assert.ok(transcript.length > 0, 'transcript 应该非空')

// 模拟 llm 服务：记录收到的 payload；流只发 reasoning，然后 finish/error（无 usage chunk）。
let receivedPayload = null
const llm = {
  stream(options) {
    receivedPayload = options
    return (async function* () {
      yield { type: 'reasoning-delta', text: 'let me think about this at length…' }
      // PLAI_ERROR 形态：finish reason error，没有 usage chunk。
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'PLAI_ERROR', message: 'an empty reply — the whole output spent on reasoning' } } }
    })()
  },
}

const reviewer = createAdvisorReviewer({ llm, log: () => {} })

// 同时挂一个和 index.js 相同的 llm/stream 包装逻辑：记 structure、merge usage、finally record。
const stats = createLlmStats()
function summarizeLikeIndex() {
  // 直接借用 llmStats 的 summarizeRequest（index.js 同一份实现）
  return import('../src/llmStats.js').then((m) => m.summarizeRequest(receivedPayload, 'advisor'))
}

await assert.rejects(
  reviewer.review({
    session: { id: sessionId, deriveMessages: () => messages },
    provider: 'volc-ap',
    model: 'deepseek-v4.1-flash',
    turn: 20,
    step: 11,
    steps: 10,
  }),
  /empty reply|PLAI_ERROR|advisor stream/,
)

// —— 对比 1：payload ——
assert.ok(receivedPayload !== null, 'stream 应该被调用了')
assert.ok(Array.isArray(receivedPayload.messages) && receivedPayload.messages.length === 1, 'messages 应该有 1 条 user')
const promptText = receivedPayload.messages[0].content[0].text
assert.ok(promptText.includes('Transcript:'), 'prompt 应该带 transcript')
assert.ok(promptText.includes('Fix the bug in parser.ts'), 'prompt 应该包含用户原文')
console.log('[payload] messages =', receivedPayload.messages.length,
  '· prompt 字符数 =', promptText.length,
  '· maxTokens =', receivedPayload.maxTokens,
  '· reasoningEffort =', receivedPayload.reasoningEffort)

// —— 对比 2：记账 ——
const structure = await summarizeLikeIndex()
stats.record({
  sessionId,
  kind: 'advisor',
  provider: receivedPayload.provider,
  model: receivedPayload.model,
  startedAt: Date.now() - 1000,
  endedAt: Date.now(),
  firstTokenAt: 0,
  usage: null, // 失败流没有 usage chunk
  error: 'an empty reply — the whole output spent on reasoning',
  structure,
})
const snap = stats.snapshot(sessionId)
console.log('[stats] calls =', snap.advisor.calls,
  '· errors =', snap.advisor.errors,
  '· usageCalls =', snap.advisor.usageCalls,
  '· inputTokens =', snap.advisor.inputTokens,
  '· outputTokens =', snap.advisor.outputTokens)
console.log('[stats] structure recorded =', snap.input.advisor !== null,
  '· systemChars =', snap.input.advisor.systemChars,
  '· messageCount =', snap.input.advisor.messageCount,
  '· totalChars =', snap.input.advisor.totalChars)

// 结论断言：payload 非空（输入确实发了），但 usage 记账为 0（卡片显示输入 0 的原因）。
assert.equal(snap.advisor.inputTokens, 0, '失败无 usage 时 inputTokens 记 0 —— 这就是卡片「输入 0」')
assert.equal(snap.advisor.usageCalls, 0)
assert.equal(snap.advisor.usageKnown, false, '无 usage 的失败调用不算已知，前端显示「—」')
assert.ok(promptText.length > 100, '实际发出的 prompt 远大于 0')
console.log('\n结论：请求侧 payload 非空（有完整 transcript）；统计侧因无 usage chunk 记 0，')
console.log('但 usageKnown=false 让前端显示「—」而不是「输入 0」。')