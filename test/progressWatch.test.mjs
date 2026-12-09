import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_STALL_MS,
  WATCH_GRACE_MS,
  createProgressWatch,
  digestOfSamples,
  hostProgressSummaryOf,
  progressWatchEnabled,
  reduceSessionEvent,
  stallMsOf,
  watchEntryOf,
} from '../src/progressWatch.js'

const T0 = 1_800_000_000_000
const SPAN = DEFAULT_STALL_MS

function turnStart(turn = 2, time = T0) {
  return { type: 'turn/start', time, data: { turn } }
}

function toolCall(name, time, callId = 'c1') {
  return { type: 'tool/call', time, data: { turn: 2, step: 1, callId, name, arguments: '{"command":"rm -rf /tmp/x"}' } }
}

function assistantReply(text, time) {
  return {
    type: 'assistant/message',
    time,
    data: { turn: 2, step: 1, message: { role: 'assistant', content: [{ type: 'text', text }] } },
  }
}

function reasoningEvent(text, time) {
  return { type: 'assistant/live-chunk', time, data: { turn: 2, step: 1, chunk: { type: 'reasoning-delta', text } } }
}

function feed(events, seqStart = 1) {
  let state = null
  let seq = seqStart
  for (const event of events) {
    state = reduceSessionEvent(state, event, seq)
    seq += 1
  }
  return state
}

test('stall interval clamps like the client and reads volatile refs', () => {
  assert.equal(stallMsOf(undefined), 600000)
  assert.equal(stallMsOf({ recapStallSeconds: 90 }), 90000)
  assert.equal(stallMsOf({ recapStallSeconds: 5 }), 600000)
  assert.equal(stallMsOf({ recapStallSeconds: 9000 }), 3600000)
  assert.equal(stallMsOf({ recapStallSeconds: { get: () => 120 } }), 120000)
  assert.equal(stallMsOf({ recapStallSeconds: { get: () => { throw new Error('boom') } } }), 600000)
})

test('the fallback watches progress only when the progress switch is on', () => {
  assert.equal(progressWatchEnabled(undefined), true)
  assert.equal(progressWatchEnabled({ recapProgress: false }), false)
  // 下一句预测和语义摘要各自独立：关掉它们不该让页面不在前台时的进度兜底一起消失。
  assert.equal(progressWatchEnabled({ recap: false }), true)
  assert.equal(progressWatchEnabled({ enabled: false }), true)
  assert.equal(progressWatchEnabled({ recapProgress: { get: () => false } }), false)
})

test('session events build one turn window with actions and a reply anchor', () => {
  const state = feed([
    turnStart(2, T0),
    { type: 'step/start', time: T0 + 1000, data: { turn: 2, step: 1 } },
    toolCall('bash', T0 + 2000),
    { type: 'tool/result', time: T0 + 3000, data: { turn: 2, step: 1, message: { source: { callId: 'c1' } } } },
    reasoningEvent('先核对配图路径，再逐篇成文。', T0 + 4000),
  ])
  assert.equal(state.turn, 2)
  assert.equal(state.steps, 1)
  assert.equal(state.anchor, T0)
  assert.equal(state.lastReplyAt, T0)
  assert.equal(state.awaiting, false)
  assert.deepEqual(state.samples.map((sample) => sample.kind), ['action', 'reason'])

  // 助手给了正文，等待从这一刻重新开始，旧窗口的动作不再算进新的一档。
  const replied = reduceSessionEvent(state, assistantReply('先说明一下当前进展。', T0 + 5 * 60000), 10)
  assert.equal(replied.anchor, T0 + 5 * 60000)
  assert.equal(replied.lastReplyAt, T0 + 5 * 60000)
  assert.deepEqual(replied.samples, [])
})

test('waiting on the user suppresses the fallback and a result clears it', () => {
  const state = feed([
    turnStart(2, T0),
    toolCall('ask_user_question', T0 + 1000, 'ask-1'),
  ])
  assert.equal(state.awaiting, true)
  const answered = reduceSessionEvent(state, { type: 'tool/result', time: T0 + 2000, data: { turn: 2, step: 1, message: { source: { callId: 'ask-1' } } } }, 5)
  assert.equal(answered.awaiting, false)
})

test('turn end stops the watch and subagent sessions are ignored', () => {
  const ended = feed([turnStart(2, T0), { type: 'turn/end', time: T0 + 60000, data: { turn: 2, reason: { kind: 'completed' } } }])
  assert.equal(ended.ended, true)

  const history = { entries: [], list() { return this.entries }, append(entry) { this.entries.push(entry); return true } }
  const watch = createProgressWatch({ history, config: {} })
  watch.observe({ id: 'session-sub', seq: 1, header: { origin: 'subagent' } }, turnStart(2, T0))
  watch.observe({ id: 'session-main', seq: 2, header: {} }, turnStart(2, T0))
  assert.equal(watch.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 0)
  assert.deepEqual(history.entries, [])
})

test('a turn ending after a full interval still gets its progress entry', () => {
  const history = { entries: [], list() { return this.entries }, append(entry) { this.entries.push(entry); return true } }
  const watch = createProgressWatch({ history, config: {} })
  const session = { id: 'session-end', seq: 1, header: {} }
  watch.observe(session, turnStart(2, T0))
  watch.observe(session, toolCall('bash', T0 + 1000))

  // 10–12 分钟就结束的轮次：以前状态一删，这一档要等「档尾 + 让出期」的补记就永远丢了。
  watch.observe(session, { type: 'turn/end', time: T0 + 11 * 60000, data: { turn: 2, reason: { kind: 'completed' } } })
  assert.equal(history.entries.length, 1)
  assert.equal(history.entries[0].bucket, 1)
  assert.equal(history.entries[0].windowFromMs, T0)
  assert.equal(history.entries[0].windowToMs, T0 + SPAN)
  assert.equal(history.entries[0].host, true)
  // 回填条目的时间落在档尾，不是 turn/end；面板时间轴才对得上。
  assert.equal(history.entries[0].at, T0 + SPAN)
  // 状态已经删掉，之后的 sweep 不会再补。
  assert.equal(watch.sweep(T0 + 15 * 60000), 0)
  assert.equal(history.entries.length, 1)
})

test('turn-end flush fills every full interval and skips entries the client already wrote', () => {
  const history = { entries: [], list() { return this.entries }, append(entry) { this.entries.push(entry); return true } }
  const watch = createProgressWatch({ history, config: {} })
  const session = { id: 'session-long', seq: 1, header: {} }
  watch.observe(session, turnStart(2, T0))
  // 客户端已经写过第一档（anchor/时间窗完全一致）：轮次结束补记不能再写一条。
  history.entries.push({
    kind: 'progress', turn: 2, bucket: 1, anchor: T0,
    windowFromMs: T0, windowToMs: T0 + SPAN, windowMs: SPAN,
    summary: '客户端写的第一档', at: T0 + SPAN,
  })
  watch.observe(session, toolCall('bash', T0 + 1000))
  watch.observe(session, reasoningEvent('第二档还在核对输出。', T0 + 12 * 60000))
  watch.observe(session, toolCall('read', T0 + 13 * 60000, 'c2'))
  watch.observe(session, { type: 'turn/end', time: T0 + 25 * 60000, data: { turn: 2, reason: { kind: 'completed' } } })
  // 第二档由 Host 补上，第一档保持客户端那条。
  assert.equal(history.entries.length, 2)
  assert.equal(history.entries[1].bucket, 2)
  assert.equal(history.entries[1].windowFromMs, T0 + SPAN)
  assert.equal(history.entries[1].at, T0 + 2 * SPAN)
  assert.equal(history.entries[1].summary, '还在读文件')
})


test('events before turn/start never create a watch state', () => {
  const history = { entries: [], list() { return this.entries }, append(entry) { this.entries.push(entry); return true } }
  const watch = createProgressWatch({ history, config: {} })
  const session = { id: 'session-1', seq: 1, header: {} }
  watch.observe(session, toolCall('bash', T0 + 1000))
  watch.observe(session, reasoningEvent('插件是这一轮中途才加载的。', T0 + 2000))
  watch.observe(session, { type: 'turn/end', time: T0 + 3000, data: { turn: 2 } })
  assert.equal(watch.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 0)
  assert.deepEqual(history.entries, [])

  // 中途接上之后，下一个 turn/start 仍然能正常观察。
  watch.observe(session, turnStart(2, T0 + 4 * SPAN))
  watch.observe({ ...session, seq: 2 }, toolCall('bash', T0 + 4 * SPAN + 1000))
  assert.equal(watch.sweep(T0 + 5 * SPAN + WATCH_GRACE_MS), 1)
  assert.equal(history.entries[0].bucket, 1)
})

test('the digest keeps only this window and drops command-shaped reasoning', () => {
  const samples = [
    { t: T0 + 1000, kind: 'action', text: 'command' },
    { t: T0 + 2000, kind: 'action', text: 'read' },
    { t: T0 + 3000, kind: 'reason', text: '先核对配图路径，再逐篇成文。' },
    { t: T0 + SPAN + 1000, kind: 'reason', text: '下一档的思考不该算进来。' },
  ]
  const digest = digestOfSamples(samples, T0, T0 + SPAN)
  assert.equal(digest.events, 3)
  assert.deepEqual(digest.actions, ['command', 'read'])
  assert.equal(digest.reasoning, '先核对配图路径，再逐篇成文。')

  // 兜底不复述思考原文：草稿是英文 / 代码 / 半句话时不带上屏，只说动作。
  const commandOnly = hostProgressSummaryOf({ reasoning: '运行 cd /Users/wdxtub/blog && npm test。', actions: ['read'] })
  assert.equal(commandOnly, '还在读文件')
  assert.equal(hostProgressSummaryOf({ reasoning: '', actions: [] }), '还在推进，暂时没有新的说明')
  const englishScratchpad = hostProgressSummaryOf({
    reasoning: 'Or use unzip XML. Simpler use pandas?',
    actions: ['command', 'read'],
  })
  assert.equal(englishScratchpad, '还在跑命令、读文件')
  assert.doesNotMatch(englishScratchpad, /unzip|pandas/)
})

test('the fallback waits out the client grace period and skips empty windows', () => {
  const base = feed([turnStart(2, T0), toolCall('bash', T0 + 60000)])
  // 客户端刚写完一整档，Host 还不到出场时间。
  assert.equal(watchEntryOf(base, undefined, T0 + SPAN + 1000, SPAN), null)
  // 过了让出期、这一档又有事件：该补。
  const due = watchEntryOf(base, undefined, T0 + SPAN + WATCH_GRACE_MS + 1000, SPAN)
  assert.equal(due.bucket, 1)
  assert.equal(due.from, T0)
  assert.equal(due.to, T0 + SPAN)
  assert.equal(due.digest.events, 1)
  // 这一档里没有事件就不写（长命令没吐字、模型在空转都不算进展）。
  const idle = feed([turnStart(2, T0)])
  assert.equal(watchEntryOf(idle, undefined, T0 + 2 * SPAN + WATCH_GRACE_MS, SPAN), null)
  // 结束的轮次、等用户回答的轮次也不补。
  assert.equal(watchEntryOf({ ...base, ended: true }, undefined, T0 + 2 * SPAN + WATCH_GRACE_MS, SPAN), null)
  assert.equal(watchEntryOf({ ...base, awaiting: true }, undefined, T0 + 2 * SPAN + WATCH_GRACE_MS, SPAN), null)
})

test('sweep writes one local entry per window and never duplicates the client', () => {
  function fakeHistory() {
    return {
      entries: [],
      list() { return this.entries },
      append(entry) {
        const dup = this.entries.some((item) => item.kind === entry.kind
          && item.turn === entry.turn
          && (item.anchor || 0) === (entry.anchor || 0)
          && item.bucket === entry.bucket)
        if (dup) return false
        this.entries.push(entry)
        return true
      },
    }
  }

  const history = fakeHistory()
  const watch = createProgressWatch({ history, config: { recapStallSeconds: 600 } })
  const session = { id: 'session-1', seq: 1, header: {} }
  watch.observe(session, turnStart(2, T0))
  watch.observe({ ...session, seq: 2 }, toolCall('bash', T0 + 60000))
  assert.equal(watch.sweep(T0 + SPAN + 1000), 0)
  assert.equal(watch.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 1)
  const entry = history.entries[0]
  assert.equal(entry.kind, 'progress')
  assert.equal(entry.host, true)
  assert.equal(entry.generated, false)
  assert.equal(entry.turn, 2)
  assert.equal(entry.bucket, 1)
  assert.equal(entry.anchor, T0)
  assert.equal(entry.windowMs, SPAN)
  assert.equal(entry.summary, '还在跑命令')
  // 同一档再扫一次不会写第二条。
  assert.equal(watch.sweep(T0 + SPAN + WATCH_GRACE_MS + 60000), 0)
  // 第二档有活动、过了让出期，才补下一条。
  watch.observe({ ...session, seq: 3 }, reasoningEvent('这一档把配图都转成 webp 了。', T0 + SPAN + 1000))
  assert.equal(watch.sweep(T0 + 2 * SPAN + WATCH_GRACE_MS), 1)
  assert.equal(history.entries.length, 2)
  assert.equal(history.entries[1].bucket, 2)
  // 没有新活动的档位不再补。
  assert.equal(watch.sweep(T0 + 3 * SPAN + WATCH_GRACE_MS), 0)
  assert.equal(history.entries.length, 2)

  // 客户端已经写过这一档时，Host 不再补（同一套去重键）。
  const sharedHistory = fakeHistory()
  sharedHistory.entries.push({ kind: 'progress', turn: 2, anchor: T0, bucket: 1 })
  const shared = createProgressWatch({ history: sharedHistory, config: {} })
  shared.observe(session, turnStart(2, T0))
  shared.observe({ ...session, seq: 2 }, toolCall('bash', T0 + 60000))
  assert.equal(shared.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 0)
  assert.equal(sharedHistory.entries.length, 1)

  // 关掉进度就整段不写。
  const offHistory = fakeHistory()
  const off = createProgressWatch({ history: offHistory, config: { recapProgress: false } })
  off.observe(session, turnStart(2, T0))
  off.observe({ ...session, seq: 2 }, toolCall('bash', T0 + 60000))
  assert.equal(off.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 0)
  assert.deepEqual(offHistory.entries, [])
})

test('host fallback progress follows the last UI language', () => {
  function fakeHistory() {
    return {
      entries: [],
      list() { return this.entries },
      append(entry) { this.entries.push(entry); return true },
    }
  }
  const history = fakeHistory()
  const watch = createProgressWatch({ history, config: { recapStallSeconds: 600 }, langForSession: (id) => (id === 'session-en' ? 'en' : 'zh') })
  const session = { id: 'session-en', seq: 1, header: {} }
  watch.observe(session, turnStart(2, T0))
  watch.observe({ ...session, seq: 2 }, toolCall('bash', T0 + 60000))
  assert.equal(watch.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 1)
  assert.equal(history.entries[0].summary, 'Still working: running commands')
})

test('a client progress with a shifted anchor still blocks a host duplicate', () => {
  const history = {
    entries: [{ kind: 'progress', sessionId: 'session-shift', turn: 2, bucket: 1, anchor: T0 + 10000, windowFromMs: T0 + 10000, windowToMs: T0 + 610000, at: T0 + 610000 }],
    list() { return this.entries },
    append(entry) { this.entries.push(entry); return true },
  }
  const watch = createProgressWatch({ history, config: { recapStallSeconds: 600 } })
  const session = { id: 'session-shift', seq: 1, header: {} }
  watch.observe(session, turnStart(2, T0))
  watch.observe({ ...session, seq: 2 }, toolCall('bash', T0 + 30000))
  assert.equal(watch.sweep(T0 + SPAN + WATCH_GRACE_MS + 1000), 0)
  assert.equal(history.entries.length, 1)
})
