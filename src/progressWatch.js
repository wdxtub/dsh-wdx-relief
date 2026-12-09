/**
 * Host 侧的进度兜底：页面不在前台（窗口被遮挡、App Nap、整页关掉）时，客户端
 * 根本发不出 /progress，那一整段时间就在「会话回顾」里留下空白。
 *
 * 这里改成 Host 自己看会话事件，按同一个间隔补一条**本地**进度（不调模型）：
 * - 客户端还在时它先写，Host 晚了 `graceMs` 才补，谁先写谁算，去重键完全一致；
 * - 这一档没有事件（等你回答、等审批、长命令没吐字）就不写，和客户端同一规则；
 * - 摘要只用动作动词，不复述思考片段：草稿里常是英文、代码和半句话，
 *   贴到面板上读起来像乱码，也不该把模型的内部草稿当作给用户看的进展。
 */

export const DEFAULT_STALL_MS = 600000
export const MIN_STALL_MS = 60000
export const MAX_STALL_MS = 3600000
/** 客户端在边界后几秒就写；Host 让出这段时间，别把它那次模型摘要挤掉。 */
export const WATCH_GRACE_MS = 120000
export const WATCH_TICK_MS = 30000

const MAX_SESSIONS = 32
const MAX_SAMPLES = 240
const MAX_REASONING = 3000

const VERBS = {
  bash: 'command',
  shell: 'command',
  exec: 'command',
  run: 'command',
  read: 'read',
  write: 'write',
  edit: 'write',
  patch: 'write',
  create: 'write',
  grep: 'search',
  glob: 'search',
  find: 'search',
  search: 'search',
  web_search: 'web',
  web_fetch: 'web',
  fetch: 'web',
  todo_write: 'todo',
  todo: 'todo',
  subagent: 'delegate',
  subagent_fork: 'delegate',
  workflow: 'delegate',
  present: 'present',
  ask_user_question: 'ask',
  skill: 'skill',
}

const VERB_LABELS = {
  read: '读文件',
  write: '改文件',
  command: '跑命令',
  search: '查代码',
  web: '查网页',
  todo: '更新待办',
  delegate: '派子任务',
  present: '整理交付',
  ask: '等你回答',
  skill: '加载技能',
  other: '调用工具',
}

const VERB_LABELS_EN = {
  read: 'reading files',
  write: 'editing files',
  command: 'running commands',
  search: 'searching code',
  web: 'reading the web',
  todo: 'updating the todo list',
  delegate: 'delegating subtasks',
  present: 'preparing deliverables',
  ask: 'waiting for your answer',
  skill: 'loading a skill',
  other: 'calling tools',
}

/** cordis 的 Config 字段可能是 volatile ref（`.get()`），静态值和 ref 都要能读。 */
function configValue(config, key, fallback) {
  const ref = config && typeof config === 'object' ? config[key] : undefined
  try {
    if (ref && typeof ref === 'object' && typeof ref.get === 'function') {
      const value = ref.get()
      return value === undefined ? fallback : value
    }
  } catch {
    return fallback
  }
  return ref === undefined ? fallback : ref
}

/** 和客户端 `lineSettings` 用同一套钳制，两边算出来的档位边界才对得上。 */
export function stallMsOf(config) {
  const raw = Number(configValue(config, 'recapStallSeconds', 600))
  const seconds = Number.isFinite(raw) && raw >= 60 ? Math.min(3600, raw) : 600
  return seconds * 1000
}

export function progressWatchEnabled(config) {
  if (!config || typeof config !== 'object') return true
  // 只跟「实时进度」这个开关走。`enabled` 是下一句预测，`recap` 是输入框上方
  // 的语义摘要；关掉它们不该让页面不在前台时的进度兜底一起消失。
  return configValue(config, 'recapProgress', true) !== false
}

function readReasoning(message) {
  const content = message && Array.isArray(message.content) ? message.content : []
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'reasoning' && typeof block.text === 'string' && block.text !== '') parts.push(block.text)
  }
  return parts.join('\n')
}

/** 这一步有没有给用户正文（有才算「回复过」，进度窗口从这里重新开始）。 */
function hasReplyText(message) {
  const content = message && Array.isArray(message.content) ? message.content : []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return true
  }
  return false
}

function toolVerbOf(name) {
  const raw = typeof name === 'string' ? name : ''
  if (raw === '') return 'other'
  const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
  return VERBS[tail] || VERBS[raw] || 'other'
}

/** 这一段时间窗里的思考 + 动作，压成摘要模型（以及本地兜底）能吃的两段。 */
export function digestOfSamples(samples, from, to) {
  let reasoning = ''
  const actions = []
  let events = 0
  for (const sample of Array.isArray(samples) ? samples : []) {
    if (!sample || typeof sample !== 'object') continue
    const time = Number(sample.t)
    if (!Number.isFinite(time) || time < from || time >= to) continue
    events += 1
    if (sample.kind === 'reason') {
      reasoning = reasoning === '' ? String(sample.text ?? '') : `${reasoning}\n${sample.text}`
      continue
    }
    const verb = typeof sample.text === 'string' ? sample.text : ''
    if (verb !== '' && !actions.includes(verb)) actions.push(verb)
  }
  if (reasoning.length > MAX_REASONING) reasoning = reasoning.slice(-MAX_REASONING)
  return { reasoning, actions, events }
}

/**
 * 本地兜底文案：只用动作动词，不抄思考原文。
 *
 * 思考片段是模型自己的草稿（常常是英文、夹着代码和只写了一半的句子），
 * Host 没有模型可以改写它，所以只说「这段时间在做什么」，能核对、也不会
 * 把草稿里的半句话当成进展。
 */
export function hostProgressSummaryOf(digest, lang = 'zh') {
  const english = lang === 'en'
  const table = english ? VERB_LABELS_EN : VERB_LABELS
  const labels = (digest && Array.isArray(digest.actions) ? digest.actions : [])
    .map((verb) => table[verb] || table.other)
    .slice(0, 3)
  if (labels.length > 0) {
    return english ? `Still working: ${labels.join(', ')}` : `还在${labels.join('、')}`
  }
  return english ? 'Still running; no new explanation yet' : '还在推进，暂时没有新的说明'
}

/**
 * 会话事件 -> 观察状态。纯函数，测试可以直接喂事件序列。
 * @param {object|null} state
 * @param {object} event
 * @param {number} seq
 */
export function reduceSessionEvent(state, event, seq) {
  if (!event || typeof event.type !== 'string') return state
  const time = typeof event.time === 'number' ? event.time : 0
  if (time <= 0) return state
  const data = event.data && typeof event.data === 'object' ? event.data : {}

  if (event.type === 'turn/start') {
    const turn = Number(data.turn)
    return {
      turn: Number.isInteger(turn) && turn >= 1 ? turn : 1,
      seq,
      startedAt: time,
      lastReplyAt: time,
      anchor: time,
      lastEventAt: time,
      steps: 0,
      samples: [],
      awaiting: false,
      ended: false,
    }
  }
  if (state === null || typeof state !== 'object' || state.turn === undefined) {
    // 没看到 turn/start 就没有可靠的「这一轮从哪开始」，宁可不记。
    return state
  }
  if (event.type === 'turn/end') {
    return { ...state, seq, lastEventAt: time, ended: true }
  }

  const next = { ...state, seq, lastEventAt: time }
  if (event.type === 'step/start') {
    next.steps = (Number(state.steps) || 0) + 1
    return next
  }
  if (event.type === 'tool/call') {
    next.samples = pushSample(state.samples, { t: time, kind: 'action', text: toolVerbOf(data.name) })
    if (toolVerbOf(data.name) === 'ask') {
      next.awaiting = true
      next.askCallId = typeof data.callId === 'string' ? data.callId : ''
    }
    return next
  }
  if (event.type === 'tool/result') {
    const source = data.message && typeof data.message === 'object' ? data.message.source : undefined
    const callId = source && typeof source === 'object' ? source.callId : undefined
    // 提问工具的结果回来了就算回答已到；没有 callId 的旧格式也按回答已到处理。
    if (state.awaiting === true && (typeof callId !== 'string' || callId === '' || callId === state.askCallId)) {
      return { ...next, awaiting: false, askCallId: undefined }
    }
    return next
  }
  if (event.type === 'approval/asked') return { ...next, awaiting: true }
  if (event.type === 'approval/decided') return { ...next, awaiting: false }
  if (event.type === 'user/message') {
    // 用户回答完提问，等待就结束了；不影响进度窗口（窗口只跟助手正文走）。
    if (!state.awaiting) return next
    return { ...next, awaiting: false }
  }
  if (event.type === 'assistant/live-chunk') {
    const chunk = data.chunk && typeof data.chunk === 'object' ? data.chunk : {}
    if (chunk.type === 'reasoning-delta' && typeof chunk.text === 'string') {
      next.samples = pushSample(state.samples, { t: time, kind: 'reason', text: chunk.text.slice(0, 600) })
      return next
    }
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text.trim() !== '') {
      return replyState(next, time)
    }
    return next
  }
  if (event.type === 'assistant/message') {
    const message = data.message && typeof data.message === 'object' ? data.message : {}
    const reasoning = readReasoning(message)
    if (reasoning !== '') next.samples = pushSample(state.samples, { t: time, kind: 'reason', text: reasoning.slice(-1200) })
    if (hasReplyText(message)) return replyState(next, time)
    return next
  }
  return next
}

function pushSample(samples, sample) {
  const list = Array.isArray(samples) ? samples : []
  list.push(sample)
  return list.length > MAX_SAMPLES ? list.slice(-MAX_SAMPLES) : list
}

function replyState(state, time) {
  // 回复过用户：下一次等待从这里重新算，旧窗口的动作和思考不再属于新的一档。
  return { ...state, lastReplyAt: time, anchor: time, samples: [], awaiting: false }
}

/**
 * 这一档该不该由 Host 补一条；该补时返回时间窗，不该补返回 null。
 * 规则和客户端一致：有事件、这一档还没记过、已经过了让出期。
 * @param {object|null} state
 * @param {number|undefined} bucket - 指定档位；省略时用当前档
 * @param {number} nowMs
 * @param {number} stallMs
 * @param {{graceMs?: number}} [options] - 轮次结束时 graceMs=0，允许补记刚走完的档
 */
export function watchEntryOf(state, bucket, nowMs, stallMs, options = {}) {
  if (state === null || typeof state !== 'object' || state.ended === true) return null
  if (state.awaiting === true) return null
  const span = Math.max(MIN_STALL_MS, Number(stallMs) || DEFAULT_STALL_MS)
  const anchor = Number(state.anchor) || 0
  const turn = Number(state.turn) || 0
  if (anchor <= 0 || turn < 1) return null
  const now = typeof nowMs === 'number' ? nowMs : Date.now()
  const quiet = Math.max(0, now - anchor)
  const current = bucket === undefined ? Math.floor(quiet / span) : bucket
  if (current < 1) return null
  const from = anchor + (current - 1) * span
  const to = anchor + current * span
  const graceMs = Number.isFinite(options.graceMs) ? Math.max(0, options.graceMs) : WATCH_GRACE_MS
  if (now < to + graceMs) return null
  const digest = digestOfSamples(state.samples, from, to)
  if (digest.events === 0) return null
  return { bucket: current, from, to, digest }
}

export function createProgressWatch({ history, config, log = () => {}, trace = () => {}, langForSession = () => 'zh' }) {
  /** sessionId -> 观察状态 */
  const states = new Map()
  /** 「这一档已经有记录」的 trace 每档只留一条；否则 30 秒扫一次会把日志刷满。 */
  const skipTraced = new Map()
  const MAX_SKIP_TRACES = 500

  const enabled = () => progressWatchEnabled(config)

  function traceSkipOnce(sessionId, state, entry) {
    const key = `${sessionId}\u0000${state.turn}\u0000${entry.bucket}`
    if (skipTraced.has(key)) return
    skipTraced.set(key, true)
    if (skipTraced.size > MAX_SKIP_TRACES) {
      const oldest = skipTraced.keys().next().value
      if (oldest !== undefined) skipTraced.delete(oldest)
    }
    trace({
      kind: 'progress',
      event: 'skip',
      sessionId,
      turn: state.turn,
      step: Number(state.steps) || 0,
      text: `Host 兜底：第 ${state.turn} 轮第 ${entry.bucket} 档已有记录，跳过`,
      detail: (entry.digest.actions || []).map((verb) => VERB_LABELS[verb] || VERB_LABELS.other).join('；'),
    })
  }

  /** 已有同一条：同一轮、同一档、时间窗起点相差不到一分钟。 */
  function existingOf(sessionId, state, entry) {
    // 同一轮同一档就算已有记录，不再要求 anchor/窗口起点一致：页面刷新后
    // turn/start 可能滚出事件窗口，anchor 会偏移一截，但仍然是一条重复进度。
    return history.list(sessionId).some((item) => item.kind === 'progress'
      && item.turn === state.turn
      && item.bucket === entry.bucket
      && (item.jobId || '') === '')
  }

  function writeEntry(sessionId, state, entry, at, source) {
    if (existingOf(sessionId, state, entry)) {
      traceSkipOnce(sessionId, state, entry)
      return 0
    }
    const span = stallMsOf(config)
    let lang = 'zh'
    try { lang = langForSession(sessionId) === 'en' ? 'en' : 'zh' } catch { /* default zh */ }
    const summary = hostProgressSummaryOf(entry.digest, lang)
    const actions = (entry.digest.actions || []).map((verb) => VERB_LABELS[verb] || VERB_LABELS.other).join('；')
    const written = history.append({
      sessionId,
      seq: state.seq,
      kind: 'progress',
      turn: state.turn,
      bucket: entry.bucket,
      anchor: state.anchor,
      status: 'stalled',
      summary,
      activity: actions,
      elapsedMs: Math.max(0, at - state.startedAt),
      silenceMs: Math.max(0, at - state.anchor),
      steps: Number(state.steps) || 0,
      windowMs: span,
      windowFromMs: entry.from,
      windowToMs: entry.to,
      turnStartedAt: state.startedAt,
      generated: false,
      host: true,
      at,
    })
    if (written) {
      trace({
        kind: 'progress',
        event: 'done',
        sessionId,
        turn: state.turn,
        step: Number(state.steps) || 0,
        text: summary,
        detail: `Host 兜底（${source}）· 第 ${entry.bucket} 档 · ${actions}`,
      })
      return 1
    }
    trace({
      kind: 'progress',
      event: 'error',
      sessionId,
      turn: state.turn,
      step: Number(state.steps) || 0,
      text: 'Host 兜底写入失败（历史里已有同一条？）',
    })
    return 0
  }

  /**
   * 轮次结束时收尾：页面前台时客户端会在边界写；页面不在前台时，刚跨过的
   * 整档原本要等「档尾 + 让出期」才由 sweep 补，但 turn 一结束状态就删了，
   * 10–12 分钟的一轮会一条都没有。这里忽略让出期，把已经走完的档补齐。
   */
  function flushTurnEnd(session, state, at) {
    if (!history || typeof history.append !== 'function' || typeof history.list !== 'function') return 0
    const stallMs = stallMsOf(config)
    const anchor = Number(state.anchor) || 0
    if (anchor <= 0 || !(at > anchor)) return 0
    // 一轮最长按 24 档收口（4 小时）；再长的窗口用户也不需要一次补几十条。
    const fullBuckets = Math.min(24, Math.floor((at - anchor) / stallMs))
    let written = 0
    for (let bucket = 1; bucket <= fullBuckets; bucket += 1) {
      const entry = watchEntryOf(state, bucket, at, stallMs, { graceMs: 0 })
      if (entry === null) continue
      // 回填的条目时间落在档尾，而不是 turn/end：否则面板里同一轮的几条进度
      // 会全部显示成结束那一分钟，看不出它们分别覆盖哪段时间窗。
      written += writeEntry(session.id, state, entry, Math.min(at, entry.to), '轮次结束补记')
    }
    return written
  }

  function observe(session, event) {
    try {
      if (!enabled()) return
      if (!session || typeof session.id !== 'string' || session.id === '') return
      const header = session.header
      if (header && header.origin === 'subagent') return
      const seq = typeof session.seq === 'number' ? session.seq : 0
      const previous = states.get(session.id) ?? null
      const next = reduceSessionEvent(previous, event, seq)
      // 没看到 turn/start 之前收到的其它事件（插件后加载、恢复会话）不建状态：
      // 没有可靠的「这一轮从哪开始」，写进去的档位边界全会偏。
      if (next === null || next === undefined || typeof next !== 'object') return
      if (next.ended === true) {
        const endedAt = Number(event && event.time) > 0 ? Number(event.time) : Date.now()
        flushTurnEnd(session, { ...next, ended: false }, endedAt)
        states.delete(session.id)
        return
      }
      if (states.size >= MAX_SESSIONS && !states.has(session.id)) {
        const oldest = states.keys().next().value
        if (oldest !== undefined) states.delete(oldest)
      }
      // 新的一轮开始：日志里留个记号，之后「没写进度」就能分清是没进这一档还是没触发。
      if (previous === null || (previous.turn || 0) !== (next.turn || 0)) {
        trace({
          kind: 'progress',
          event: 'ready',
          sessionId: session.id,
          turn: next.turn,
          text: `Host 侧开始观察第 ${next.turn} 轮（页面不在前台也能补记录）`,
        })
      }
      // 重新插入以刷新 Map 顺序；否则 32 个会话上限淘汰的是「最早开始」的，
      // 可能正好是还在活跃、但开始得早的那条。
      if (states.has(session.id)) states.delete(session.id)
      states.set(session.id, next)
    } catch (error) {
      log('[wdx-relief] progress watch observe failed', error)
    }
  }

  /** 每 `WATCH_TICK_MS` 跑一次：给所有还在跑、且客户端没写上的当前档补一条本地进度。 */
  function sweep(nowMs) {
    if (!enabled() || !history || typeof history.append !== 'function') return 0
    let written = 0
    const now = typeof nowMs === 'number' ? nowMs : Date.now()
    const stallMs = stallMsOf(config)
    for (const [sessionId, state] of states) {
      try {
        const entry = watchEntryOf(state, undefined, now, stallMs)
        if (entry === null) continue
        // 时间也落在档尾：这是补记，不是「现在才发生」；面板时间轴才对得上。
        written += writeEntry(sessionId, state, entry, entry.to, '页面不在前台')
      } catch (error) {
        log('[wdx-relief] progress watch sweep failed', error)
      }
    }
    return written
  }

  return { observe, sweep }
}
