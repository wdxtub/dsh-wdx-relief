/**
 * 日志 Tab 的模型用量账本（Host 侧、内存）。
 *
 * 只记三类会话调用：
 * - 主力模型：agent loop 发出的模型请求（`GenerateOptions.sessionId` + `toolHistory`，
 *   没有顶层 `system`）；
 * - 顾问模型：`src/advisor.js` 在调用 `llm.stream` 前用 `markAdvisorCall` 标过的对象，
 *   通过 WeakMap 关联到会话，不需要往请求里塞额外字段；
 * - 摘要 / 进度：`src/recap.js` 在调用 `llm.stream` 前用 `markTraceCall` 标过的对象
 *   （`kind: 'summary'`），日志 Tab 因此也能看到摘要/进度模型的 token、TTFT 和 tok/s。
 *
 * 每次调用拿 `usage` chunk 记 token（输入 / 输出 / 缓存读 / 缓存写 / 推理），
 * 用首 token 时间算 TTFT，用解码窗口算 tok/s；同时把最近一次请求的**结构**
 * （角色、块类型、字符数、工具、参数）摘要下来，方便在日志页调试输入，而不保存全文。
 *
 * 容量有界：每会话三个桶 + 每类最近一份结构，最多 80 个会话。
 */

const MAX_SESSIONS = 80
const MAX_MESSAGES = 24
const MAX_TOOL_NAMES = 40
const PREVIEW_CHARS = 160

/** 标记顾问请求；同一次 llm/stream 拿到的是同一个 options 对象。 */
const advisorCalls = new WeakMap()
const traceCalls = new WeakMap()

/** 标记摘要 / 进度这类「有 trace 条目」的请求，让日志 Tab 也能记它的用量。 */
export function markTraceCall(options, context = {}) {
  if (options !== null && typeof options === 'object') {
    traceCalls.set(options, {
      sessionId: typeof context.sessionId === 'string' ? context.sessionId : '',
      kind: typeof context.kind === 'string' && context.kind !== '' ? context.kind : 'summary',
    })
  }
  return options
}

export function traceContextOf(options) {
  if (options === null || typeof options !== 'object') return null
  return traceCalls.get(options) ?? null
}

export function markAdvisorCall(options, context = {}) {
  if (options !== null && typeof options === 'object') {
    advisorCalls.set(options, {
      sessionId: typeof context.sessionId === 'string' ? context.sessionId : '',
      turn: Number.isInteger(context.turn) ? context.turn : 0,
      step: Number.isInteger(context.step) ? context.step : 0,
    })
  }
  return options
}

export function advisorContextOf(options) {
  if (options === null || typeof options !== 'object') return null
  return advisorCalls.get(options) ?? null
}

function textOf(value) {
  return typeof value === 'string' ? value : ''
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function compactText(value) {
  const text = textOf(value).replace(/\s+/g, ' ').trim()
  return text.length > PREVIEW_CHARS ? text.slice(0, PREVIEW_CHARS) + '…' : text
}

function jsonLength(value) {
  try {
    return value === undefined ? 0 : JSON.stringify(value).length
  } catch {
    return 0
  }
}

/**
 * 把一次 GenerateOptions 摘要成可展示的结构。不保留全文，只留短预览。
 * @param {object} options - llm/stream 看到的完整请求。
 * @param {'main'|'advisor'|'summary'} kind
 */
export function summarizeRequest(options, kind = 'main') {
  const normalizedKind = kind === 'advisor' ? 'advisor' : (kind === 'summary' ? 'summary' : 'main')
  const request = options !== null && typeof options === 'object' ? options : {}
  const messages = Array.isArray(request.messages) ? request.messages : []
  const roles = {}
  const shown = []
  const keepFirst = messages.length > MAX_MESSAGES ? 4 : messages.length
  const keepLast = messages.length > MAX_MESSAGES ? MAX_MESSAGES - keepFirst : 0
  let totalChars = 0
  let systemChars = textOf(request.system).length
  let systemMessages = 0
  let attachments = 0

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index] !== null && typeof messages[index] === 'object' ? messages[index] : {}
    const role = typeof message.role === 'string' ? message.role : 'unknown'
    roles[role] = (roles[role] ?? 0) + 1
    const blocks = Array.isArray(message.content) ? message.content : []
    const blockTypes = {}
    const toolNames = []
    let chars = 0
    let preview = ''
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
      const block = blocks[blockIndex]
      if (block === null || typeof block !== 'object') continue
      const type = typeof block.type === 'string' ? block.type : 'unknown'
      blockTypes[type] = (blockTypes[type] ?? 0) + 1
      if (type === 'text' || type === 'reasoning') {
        const text = textOf(block.text)
        chars += text.length
        if (preview === '') preview = text
        if (role === 'system' && type === 'text') systemChars += text.length
      } else if (type === 'tool-call') {
        chars += textOf(block.arguments).length
        if (typeof block.name === 'string' && block.name !== '') toolNames.push(block.name)
      } else if (type === 'tool-addition' || type === 'tool-removal') {
        if (typeof block.toolName === 'string' && block.toolName !== '') toolNames.push(block.toolName)
      } else if (type === 'image' || type === 'file') {
        attachments += 1
      }
    }
    totalChars += chars
    if (role === 'system') systemMessages += 1
    if (messages.length <= MAX_MESSAGES || index < keepFirst || index >= messages.length - keepLast) {
      shown.push({
        index,
        role,
        chars,
        blocks: blockTypes,
        tools: toolNames.slice(0, 8).join(','),
        preview: compactText(preview),
      })
    }
  }

  const tools = Array.isArray(request.tools) ? request.tools : []
  const toolNames = tools.slice(0, MAX_TOOL_NAMES)
    .map((tool) => textOf(tool?.name))
    .filter((name) => name !== '')
  let toolChars = 0
  for (const tool of tools) {
    toolChars += textOf(tool?.description).length + jsonLength(tool?.parameters)
  }
  const history = request.toolHistory !== null && typeof request.toolHistory === 'object' ? request.toolHistory : null
  const historyTools = Array.isArray(history?.tools) ? history.tools.length : 0
  const historyUpdates = Array.isArray(history?.updates) ? history.updates.length : 0

  return {
    kind: normalizedKind,
    provider: textOf(request.provider),
    model: textOf(request.model),
    systemChars,
    systemMessages,
    messageCount: messages.length,
    messages: shown,
    omitted: messages.length - shown.length,
    roles,
    totalChars,
    attachments,
    tools: {
      count: tools.length,
      names: toolNames,
      omitted: Math.max(0, tools.length - toolNames.length),
      chars: toolChars,
    },
    toolHistory: { tools: historyTools, updates: historyUpdates },
    params: {
      temperature: finite(request.temperature),
      maxTokens: finite(request.maxTokens),
      reasoningEffort: textOf(request.reasoningEffort),
      stop: Array.isArray(request.stop) ? request.stop.length : 0,
    },
  }
}

function emptyBucket() {
  return {
    provider: '',
    model: '',
    calls: 0,
    usageCalls: 0,
    errors: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    durationMs: 0,
    ttftMs: 0,
    ttftCalls: 0,
    decodeMs: 0,
    outputForTps: 0,
    lastAt: 0,
    lastError: '',
    usageKnown: false,
  }
}

function publicBucket(bucket) {
  return {
    provider: bucket.provider,
    model: bucket.model,
    calls: bucket.calls,
    usageCalls: bucket.usageCalls,
    // token 数是否「已知」：失败调用常带全 0 的 usage chunk（pi-ai 错误事件
    // 也发 usage），全 0 不是已知事实；前端靠这个字段决定显示数字还是「—」。
    usageKnown: bucket.usageKnown,
    errors: bucket.errors,
    lastError: bucket.lastError,
    inputTokens: bucket.inputTokens,
    outputTokens: bucket.outputTokens,
    cacheReadTokens: bucket.cacheReadTokens,
    cacheWriteTokens: bucket.cacheWriteTokens,
    reasoningTokens: bucket.reasoningTokens,
    durationMs: bucket.durationMs,
    avgTtftMs: bucket.ttftCalls > 0 ? bucket.ttftMs / bucket.ttftCalls : null,
    tokensPerSecond: bucket.decodeMs > 0 && bucket.outputForTps > 0 ? bucket.outputForTps / (bucket.decodeMs / 1000) : null,
    lastAt: bucket.lastAt,
  }
}

/**
 * 这次调用的 usage 有没有携带任何真实 token 信息。
 * pi-ai 在错误事件里也会发 usage chunk（dsh-llm-pi-ai stream.ts 的 error 分支），
 * 网关失败时常常是全 0；这种 usage 不能让卡片把「输入 0」当成已知事实显示。
 */
export function usageHasTokens(usage) {
  if (usage === null || typeof usage !== 'object') return false
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    const value = usage[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return true
  }
  return false
}

export function createLlmStats({ now = () => Date.now(), sessionLimit = MAX_SESSIONS } = {}) {
  const sessions = new Map()

  function stateFor(sessionId) {
    const existing = sessions.get(sessionId)
    if (existing !== undefined) {
      sessions.delete(sessionId)
      sessions.set(sessionId, existing)
      return existing
    }
    const state = {
      main: emptyBucket(),
      advisor: emptyBucket(),
      summary: emptyBucket(),
      input: { main: null, advisor: null, summary: null },
      updatedAt: 0,
    }
    sessions.set(sessionId, state)
    while (sessions.size > sessionLimit) {
      const oldest = sessions.keys().next().value
      sessions.delete(oldest)
    }
    return state
  }

  /**
   * 记一次调用。字段：sessionId、kind、provider、model、startedAt、endedAt、
   * firstTokenAt（可空）、usage、error（可空）、structure（可空）。
   */
  function record(call) {
    if (call === null || typeof call !== 'object') return false
    if (typeof call.sessionId !== 'string' || call.sessionId === '') return false
    const at = finite(call.at) ?? now()
    const state = stateFor(call.sessionId)
    const kind = call.kind === 'advisor' ? 'advisor' : (call.kind === 'summary' ? 'summary' : 'main')
    const bucket = state[kind]
    const startedAt = finite(call.startedAt) ?? at
    const endedAt = finite(call.endedAt) ?? at
    const rawFirstTokenAt = finite(call.firstTokenAt)
    // 没有首 token（失败/中止）时上游会传 0；把它当真实时间戳会把
    // TTFT 拉成 0、tok/s 的分母拉成整段 wall time。
    const firstTokenAt = rawFirstTokenAt === null || rawFirstTokenAt <= 0 ? null : rawFirstTokenAt
    const durationMs = Math.max(0, endedAt - startedAt)
    const ttftMs = firstTokenAt === null ? null : Math.max(0, firstTokenAt - startedAt)
    const decodeMs = firstTokenAt === null ? durationMs : Math.max(0, endedAt - firstTokenAt)
    const usage = call.usage !== null && typeof call.usage === 'object' ? call.usage : null
    const inputTokens = finite(usage?.inputTokens) ?? 0
    const outputTokens = finite(usage?.outputTokens) ?? 0

    bucket.calls += 1
    if (usage !== null) bucket.usageCalls += 1
    // 只有携带真实 token 的 usage 才算「已知」：失败调用带的全 0 usage
    // 不能把卡片从「—」变成「输入 0」。
    if (usageHasTokens(usage)) bucket.usageKnown = true
    if (typeof call.error === 'string' && call.error !== '') {
      bucket.errors += 1
      bucket.lastError = call.error.slice(0, 300)
    }
    bucket.inputTokens += inputTokens
    bucket.outputTokens += outputTokens
    bucket.cacheReadTokens += finite(usage?.cacheReadTokens) ?? 0
    bucket.cacheWriteTokens += finite(usage?.cacheWriteTokens) ?? 0
    bucket.reasoningTokens += finite(usage?.reasoningTokens) ?? 0
    bucket.durationMs += durationMs
    if (ttftMs !== null) {
      bucket.ttftMs += ttftMs
      bucket.ttftCalls += 1
    }
    // 只把真的产生了输出 token 的调用计入解码窗口；失败/零输出的调用
    // 不该拉低 tok/s。
    if (outputTokens > 0) bucket.decodeMs += decodeMs
    bucket.outputForTps += outputTokens
    bucket.provider = textOf(call.provider) || bucket.provider
    bucket.model = textOf(call.model) || bucket.model
    bucket.lastAt = at
    if (call.structure !== null && typeof call.structure === 'object') state.input[kind] = call.structure
    state.updatedAt = at
    return true
  }

  function snapshot(sessionId) {
    const state = typeof sessionId === 'string' && sessionId !== '' ? sessions.get(sessionId) : undefined
    if (state === undefined) return null
    return {
      main: publicBucket(state.main),
      advisor: publicBucket(state.advisor),
      summary: publicBucket(state.summary),
      input: { main: state.input.main, advisor: state.input.advisor, summary: state.input.summary },
      updatedAt: state.updatedAt,
    }
  }

  return { record, snapshot, size: () => sessions.size }
}
