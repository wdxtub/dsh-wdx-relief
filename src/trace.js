/**
 * 「日志」Tab 的数据源：摘要、进度、顾问审阅每次「触发/跳过/失败」都留一条。
 *
 * 为什么需要它：这三件事都在后台跑，界面上只看得到结果——摘要没出现、审阅没
 * 出现，用户没法判断是「没触发」「触发了但没意见」「模型报错」，还是「选了顾问
 * 模型但下一步还没到审阅」。这里把决策点写成一条条带时间的短记录，面板里按会话
 * 列出；「还没到审阅步」这种每一步都一样、不带新信息的等待不写。
 *
 * 约束：
 * - 纯内存环形缓冲，不写盘、不上报；进程重启即清空（排查当下行为用的）；
 * - 上限 `limit` 条，超出丢最旧的；
 * - 字段白名单 + 截断，避免把整段对话或建议全文塞进内存和响应里。
 */

export const DEFAULT_TRACE_LIMIT = 400
export const MAX_TRACE_TEXT = 400

const KINDS = ['recap', 'progress', 'advisor']
const EVENTS = ['ready', 'start', 'done', 'skip', 'error']

function shortText(value, max = MAX_TRACE_TEXT) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function positiveInt(value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : 0
}

/**
 * @param {{limit?: number, now?: () => number}} [options]
 */
export function createTrace({ limit, now = () => Date.now() } = {}) {
  const capacity = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_TRACE_LIMIT
  /** @type {Array<object>} */
  const entries = []
  let nextId = 1

  function record(entry) {
    const source = entry !== null && typeof entry === 'object' ? entry : {}
    const kind = KINDS.includes(source.kind) ? source.kind : 'recap'
    const event = EVENTS.includes(source.event) ? source.event : 'done'
    const item = {
      id: nextId,
      at: now(),
      kind,
      event,
      // 顾问审阅「没有意见」：面板把连续多次折成一组，靠这个标记识别。
      noConcerns: source.noConcerns === true,
      sessionId: typeof source.sessionId === 'string' ? source.sessionId : '',
      turn: positiveInt(source.turn),
      step: positiveInt(source.step),
      text: shortText(source.text),
      detail: shortText(source.detail),
      model: shortText(source.model, 120),
      outcome: shortText(source.outcome, 40),
      durationMs: Number.isFinite(Number(source.durationMs)) ? Math.max(0, Math.round(Number(source.durationMs))) : 0,
    }
    nextId += 1
    entries.push(item)
    if (entries.length > capacity) entries.splice(0, entries.length - capacity)
    return item
  }

  /**
   * 最新在前。`sessionId` 为空时返回全部（跨会话排查用）。
   */
  function list({ sessionId, limit: max } = {}) {
    const wanted = typeof sessionId === 'string' ? sessionId : ''
    const count = Number.isInteger(max) && max > 0 ? Math.min(max, capacity) : capacity
    const out = []
    for (let index = entries.length - 1; index >= 0 && out.length < count; index -= 1) {
      const item = entries[index]
      if (wanted !== '' && item.sessionId !== wanted) continue
      out.push(item)
    }
    return out
  }

  /** 清掉某会话的记录；不传 sessionId 时清空全部。返回删掉的条数。 */
  function clear({ sessionId } = {}) {
    const wanted = typeof sessionId === 'string' ? sessionId : ''
    if (wanted === '') {
      const removed = entries.length
      entries.length = 0
      return removed
    }
    let removed = 0
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      if (entries[index].sessionId !== wanted) continue
      entries.splice(index, 1)
      removed += 1
    }
    return removed
  }

  return {
    record,
    list,
    clear,
    size: () => entries.length,
  }
}
