/**
 * 回顾历史：每次真正生成一条 recap、或运行中每 10 分钟记录一条进度时留一份，
 * 供侧边栏「会话回顾」回看和筛选。
 *
 * 约束：
 * - 只存本地 JSON（$DSH_HOME/wdx-relief/recaps.json），不写会话、不外发；
 * - 摘要按 (sessionId, turn / seq) 去重；同一轮的本地兜底可被之后模型恢复
 *   生成的真摘要替换。进度按 (sessionId, turn, anchor, bucket) 去重，
 *   页面刷新或重复请求都不会刷屏；
 * - 最多保留 maxEntries 条，超出丢最旧的。
 */

import fs from 'node:fs'
import path from 'node:path'

export const MAX_ENTRIES = 600
export const MAX_PER_SESSION = 100

function text(value, maxChars) {
  return typeof value === 'string' ? value.slice(0, maxChars) : ''
}

function nonNegative(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0
}

function positiveInteger(value) {
  const number = Number(value)
  return Number.isInteger(number) && number >= 1 ? number : 0
}

/**
 * 轮次编号应该随时间递增；上下文压缩会让 Host 的 countUserTurns 突然变小
 * （44 → 13），旧记录里就出现「更晚的记录反而轮次更小」。这里在读取时
 * 做一次只增不减的修正：晚于同一会话历史最大轮次的记录，若编号更小就顺延到
 * 最大 + 1。后台任务条目（jobId / jobGrouped）故意沿用任务起点的轮次，跳过。
 *
 * 最大值必须按会话分开算：早先用的是一份全局 maxTurn，别的会话残留的大编号
 * 会把本会话每一条新摘要都顶到 max + 1，摘要生成得越多编号越大，最后就出现
 * 「突然跳到一百多轮」。而且一旦某条被抬到 100+，后面每条都继续 +1，再也回不去。
 * @returns {boolean} 是否改动了内存里的记录
 */
function normalizeTurnLabels(list) {
  const maxBySession = new Map()
  let changed = false
  const ordered = [...list].sort((left, right) => (left.at || 0) - (right.at || 0) || (left.seq || 0) - (right.seq || 0))
  for (const item of ordered) {
    if (!Number.isInteger(item.turn) || item.turn < 1) continue
    if (typeof item.jobId === 'string' && item.jobId !== '') continue
    if (item.jobGrouped === true) continue
    // 事件轮次是可靠编号：晚到的摘要不能按写入时间被顺延成「新的一轮」。
    if (item.turnSource === 'event') continue
    const sessionId = typeof item.sessionId === 'string' ? item.sessionId : ''
    let maxTurn = maxBySession.get(sessionId) || 0
    // 进度条目的轮次来自客户端的 turn/start 事件，是可靠的；只修正摘要这类
    // Host 用 countUserTurns 算出来的编号，别把延迟到达的进度也一起改掉。
    if (item.kind === 'progress') {
      if (item.turn > maxTurn) maxBySession.set(sessionId, item.turn)
      continue
    }
    if (item.turn < maxTurn) {
      item.turn = maxTurn + 1
      changed = true
    }
    if (item.turn > maxTurn) maxBySession.set(sessionId, item.turn)
  }
  return changed
}

/**
 * 旧版本没有拿到事件轮次时写入过大编号（100、196……）：同一会话的真实轮次只有
 * 个位数，这些条目在「会话回顾」里会排在最新几轮上面，看起来像突然跳轮。
 *
 * 用会话日志把「条目写入时的 seq 落在哪一轮」还原出来（turn/start 事件带轮次），
 * 只把明显偏大的编号降回去，绝不上调：偏小是压缩造成的旧问题，交给
 * normalizeTurnLabels 顺延；后台任务条目故意挂任务起点轮次，不碰。
 * @returns {boolean} 是否改动了内存里的记录
 */
function repairTurnLabels(list, turnAtSeq) {
  if (typeof turnAtSeq !== 'function') return false
  let changed = false
  for (const item of list) {
    if (!Number.isInteger(item.turn) || item.turn < 1) continue
    if (!Number.isInteger(item.seq) || item.seq < 0) continue
    if (typeof item.jobId === 'string' && item.jobId !== '') continue
    if (item.jobGrouped === true) continue
    let actual = 0
    try {
      actual = Number(turnAtSeq(item.sessionId, item.seq))
    } catch {
      actual = 0
    }
    if (!Number.isInteger(actual) || actual < 1) continue
    // 只修「编大了」；真实轮次比记录还大说明是压缩后的旧编号或日志被裁剪，别动。
    if (item.turn > actual) {
      item.turn = actual
      changed = true
    }
  }
  return changed
}

/** 旧版本没有 jobId，只能从 activity 文案认出这是后台任务进度。 */
function isLegacyJobEntry(item) {
  return item.kind === 'progress'
    && typeof item.activity === 'string'
    && /后台任务|background job/i.test(item.activity)
}

/**
 * 旧版本的同一个后台任务会按「当时所在轮次」记进度，被拆到 44/46 等多个组。
 * 同一任务起点（anchor）的条目统一收拢到最早的轮次，并打上 jobGrouped，
 * 免得下一次 normalizeTurnLabels 又把它拆回去。
 * @returns {boolean} 是否改动了内存里的记录
 */
function regroupJobEntries(list) {
  const byAnchor = new Map()
  for (const item of list) {
    if (item.kind !== 'progress') continue
    if (typeof item.jobId === 'string' && item.jobId !== '') {
      item.jobGrouped = true
      continue
    }
    if (!isLegacyJobEntry(item)) continue
    const anchor = item.anchor || 0
    if (anchor <= 0) continue
    const bucket = byAnchor.get(anchor)
    if (bucket === undefined) byAnchor.set(anchor, [item])
    else bucket.push(item)
  }
  let changed = false
  for (const [anchor, items] of byAnchor.entries()) {
    let min = 0
    for (const item of items) {
      if (!Number.isInteger(item.turn) || item.turn < 1) continue
      if (min === 0 || item.turn < min) min = item.turn
    }
    if (min === 0) continue
    // 合成一个稳定的 jobId，旧条目在「会话回顾」里才能和后续条目合成一组。
    const legacyId = `legacy-${anchor}`
    for (const item of items) {
      if (item.jobGrouped !== true) { item.jobGrouped = true; changed = true }
      if (typeof item.jobId !== 'string' || item.jobId === '') {
        item.jobId = legacyId
        changed = true
      }
      if (item.turn !== min) { item.turn = min; changed = true }
    }
  }
  return changed
}

export function createRecapHistory({ file, maxEntries = MAX_ENTRIES, maxPerSession = MAX_PER_SESSION, log = () => {}, turnAtSeq = null }) {
  let entries = null
  /** 坏文件备份失败时不再写回，避免把原文件覆盖掉。 */
  let cantWrite = false
  /** 插件重载后，旧实例的 in-flight 回调不再落盘。 */
  let disposed = false

  /** 读不懂的历史先改名保存，不能在下一次 append 时被空数组静默覆盖。 */
  function preserveUnreadable(error) {
    if (error && error.code === 'ENOENT') return
    log('recap history read failed; preserving the unreadable file', error)
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
    } catch (backupError) {
      log('recap history backup failed; refusing to overwrite it', backupError)
      cantWrite = true
    }
  }

  function load() {
    if (entries !== null) return entries
    let raw
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
      preserveUnreadable(error)
      entries = []
    }
    if (entries === null) {
      if (!Array.isArray(raw?.entries)) {
        preserveUnreadable(null)
        entries = []
      } else {
        entries = raw.entries
      }
    }
    const repaired = repairTurnLabels(entries, turnAtSeq)
    normalizeTurnLabels(entries)
    regroupJobEntries(entries)
    if (repaired) save()
    return entries
  }

  function entryKey(item) {
    const session = typeof item.sessionId === 'string' ? item.sessionId : ''
    // 轮次和 jobId 都可能被修复/收拢改动，合并键必须用不变的身份字段：
    // 进度看 (anchor, bucket)，摘要看 seq（旧数据没有 seq 才退回 turn）。
    if (item.kind === 'progress') {
      return `p|${session}|${item.anchor || 0}|${item.bucket || 0}`
    }
    if (item.kind === 'advisor') return `a|${session}|${item.turn}|${item.step}`
    if (Number.isInteger(item.seq)) return `s|${session}|${item.seq}`
    return `s|${session}|${item.turn || 0}`
  }

  /**
   * 另一个进程/旧实例可能已经写过新条目；落盘前合并一遍，同一 key 以时间更新的
   * 那条为准。不能完全消除 read→rename 之间的竞态（没有锁），但不会因为内存里
   * 的旧快照把别人刚写的东西整份覆盖。
   */
  function mergeFromDisk(next) {
    let disk
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!Array.isArray(raw?.entries)) return next
      disk = raw.entries
    } catch {
      return next
    }
    const keys = new Map()
    for (let index = 0; index < next.length; index += 1) keys.set(entryKey(next[index]), index)
    for (const item of disk) {
      if (item === null || typeof item !== 'object') continue
      const key = entryKey(item)
      const index = keys.get(key)
      if (index === undefined) {
        keys.set(key, next.length)
        next.push(item)
        continue
      }
      const current = next[index]
      if ((Number(item.at) || 0) > (Number(current.at) || 0)) next[index] = item
    }
    return next
  }

  /** 每会话留 maxPerSession 条；全局超额先淘汰 degraded，再淘汰最旧。 */
  function enforceCaps(list) {
    if (Number.isFinite(maxPerSession) && maxPerSession >= 1) {
      const counts = new Map()
      for (const item of list) {
        const session = typeof item.sessionId === 'string' ? item.sessionId : ''
        counts.set(session, (counts.get(session) || 0) + 1)
      }
      for (const [session, count] of counts.entries()) {
        let excess = count - maxPerSession
        for (let index = 0; index < list.length && excess > 0;) {
          if (list[index].sessionId === session) {
            list.splice(index, 1)
            excess -= 1
          } else {
            index += 1
          }
        }
      }
    }
    const cap = Number.isFinite(maxEntries) && maxEntries >= 1 ? maxEntries : MAX_ENTRIES
    while (list.length > cap) {
      const degraded = list.findIndex((item) => item && item.degraded === true)
      if (degraded === -1) list.shift()
      else list.splice(degraded, 1)
    }
  }

  /**
   * 原子落盘并替换内存快照。失败时保留旧快照，append 返回 false；
   * 不再出现「磁盘写失败但调用方以为写成功」。
   */
  function persist(next, options = {}) {
    if (disposed || cantWrite) return false
    const merged = options.merge === false ? next.slice() : mergeFromDisk(next.slice())
    // 合并进来的外来条目可能排在末尾；统一按时间（再按 seq）排序，列表的
    // 「最新在前」和淘汰的「最旧」都以这个顺序为准。
    merged.sort((left, right) => (Number(left.at) || 0) - (Number(right.at) || 0)
      || (Number(left.seq) || 0) - (Number(right.seq) || 0))
    enforceCaps(merged)
    const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(temp, JSON.stringify({ version: 2, entries: merged }, null, 1))
      fs.renameSync(temp, file)
      entries = merged
      return true
    } catch (error) {
      log('recap history write failed', error)
      try { fs.rmSync(temp, { force: true }) } catch { /* ignore */ }
      return false
    }
  }

  /** 轮次修正等原地修改后的保存：失败就保留内存，下一次再试。 */
  function save() {
    return persist(entries)
  }

  return {
    /** @returns {boolean} 是否真的写入了（重复条目 / 写盘失败返回 false） */
    append(entry) {
      if (disposed) return false
      if (!entry || typeof entry.sessionId !== 'string' || entry.sessionId === '') return false
      const list = load()
      const next = list.slice()

      // 顾问审阅：一轮里可以有多条（每 N 步一条），按 (turn, step) 去重，
      // 不能沿用「每轮只留一条摘要」的规则，否则会挤掉这一轮的摘要。
      if (entry.kind === 'advisor') {
        const turn = positiveInteger(entry.turn)
        const step = positiveInteger(entry.step)
        const summary = text(entry.summary, 6000).trim()
        if (turn === 0 || step === 0 || summary === '') return false
        if (list.some((item) => item.kind === 'advisor'
          && item.sessionId === entry.sessionId
          && item.turn === turn
          && item.step === step)) return false
        next.push({
          sessionId: entry.sessionId,
          seq: entry.seq,
          kind: 'advisor',
          turn,
          step,
          at: typeof entry.at === 'number' ? entry.at : Date.now(),
          summary,
          provider: text(entry.provider, 80),
          model: text(entry.model, 120),
          modelName: text(entry.modelName, 160),
          steps: nonNegative(entry.steps),
          durationMs: nonNegative(entry.durationMs),
        })
        return persist(next)
      }

      if (entry.kind === 'progress') {
        const turn = positiveInteger(entry.turn)
        const bucket = positiveInteger(entry.bucket)
        const anchor = nonNegative(entry.anchor)
        const summary = text(entry.summary, 500).trim()
        if (turn === 0 || bucket === 0 || summary === '') return false
        const index = list.findIndex((item) => item.kind === 'progress' && item.sessionId === entry.sessionId && item.turn === turn && (item.anchor || 0) === anchor && item.bucket === bucket)
        const existing = index === -1 ? null : list[index]
        // Host 兜底已经写了这一档（本地摘要），而客户端刚拿到模型写出的版本：
        // 用模型版本替换它，否则「轮次刚好卡在边界结束」时会永久留下本地摘要。
        // 反过来（客户端先写、Host 后补）由 route 的 duplicate 检查直接跳过。
        if (existing !== null && !(entry.generated === true && existing.host === true && existing.generated !== true)) return false
        const record = {
          sessionId: entry.sessionId,
          seq: entry.seq,
          kind: 'progress',
          turn,
          bucket,
          anchor,
          jobId: text(entry.jobId, 80),
          jobName: text(entry.jobName, 120),
          jobGoal: text(entry.jobGoal, 200),
          status: entry.status === 'running' ? 'running' : 'stalled',
          at: typeof entry.at === 'number' ? entry.at : Date.now(),
          summary,
          activity: text(entry.activity, 300),
          elapsedMs: nonNegative(entry.elapsedMs),
          silenceMs: nonNegative(entry.silenceMs),
          steps: nonNegative(entry.steps),
          windowMs: nonNegative(entry.windowMs),
          windowFromMs: nonNegative(entry.windowFromMs),
          windowToMs: nonNegative(entry.windowToMs),
          turnStartedAt: nonNegative(entry.turnStartedAt),
          generated: entry.generated === true,
          // Host 兜底写的那一条（页面不在前台时补记），面板可以据此标注来源。
          host: entry.host === true,
        }
        if (index === -1) next.push(record)
        else next[index] = record
        return persist(next)
      }

      const turn = positiveInteger(entry.turn)
      if (turn > 0) {
        // 每组轮次只留一条摘要；文字沿用上一轮时也保留当轮这一条。
        const index = list.findIndex((item) => item.kind !== 'progress' && item.kind !== 'advisor' && item.sessionId === entry.sessionId && item.turn === turn)
        if (index !== -1) {
          const existing = list[index]
          // 模型失败时的本地兜底已经显示在输入框上方；之后模型恢复并给出同轮摘要时，
          // 用真摘要替换它，而不是让低质量的本地拼接占住这一轮。
          if (existing.degraded === true && entry.degraded !== true) {
            next[index] = {
              ...existing,
              kind: entry.kind ?? existing.kind,
              at: typeof entry.at === 'number' ? entry.at : Date.now(),
              turnSource: typeof entry.turnSource === 'string' ? text(entry.turnSource, 20) : existing.turnSource,
              summary: typeof entry.summary === 'string' ? entry.summary : existing.summary,
              user: typeof entry.user === 'string' ? entry.user : existing.user,
              assistant: typeof entry.assistant === 'string' ? entry.assistant : existing.assistant,
              question: typeof entry.question === 'string' ? entry.question : existing.question,
              degraded: false,
            }
            return persist(next)
          }
          return false
        }
      } else {
        if (list.some((item) => item.sessionId === entry.sessionId && item.kind !== 'progress' && item.kind !== 'advisor' && item.seq === entry.seq)) return false
        // 旧记录没有 turn：重启后同一轮可能重新生成一次，摘要没变就不再记一条。
        let lastRecap = null
        for (let index = list.length - 1; index >= 0; index -= 1) {
          if (list[index].sessionId === entry.sessionId && list[index].kind !== 'progress' && list[index].kind !== 'advisor') {
            lastRecap = list[index]
            break
          }
        }
        if (lastRecap && lastRecap.summary === entry.summary) return false
      }
      next.push({
        sessionId: entry.sessionId,
        seq: entry.seq,
        kind: entry.kind ?? null,
        turn: turn || null,
        at: typeof entry.at === 'number' ? entry.at : Date.now(),
        summary: typeof entry.summary === 'string' ? entry.summary : '',
        user: typeof entry.user === 'string' ? entry.user : '',
        assistant: typeof entry.assistant === 'string' ? entry.assistant : '',
        question: typeof entry.question === 'string' ? entry.question : '',
        degraded: entry.degraded === true,
        turnSource: text(entry.turnSource, 20),
      })
      return persist(next)
    },

    /** 删除一个会话的全部回顾条目（归档清理时用）；返回是否真的删了东西。 */
    removeSession(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return false
      const list = load()
      const kept = list.filter((item) => item.sessionId !== sessionId)
      if (kept.length === list.length) return false
      // 删除是显式意图，不能被磁盘合并把刚删的条目又加回来。
      return persist(kept, { merge: false })
    },

    /** 最新的在前；默认返回这个会话保存的全部条目，避免面板「共 N 条」与实际只显示最近 80 条不一致。 */
    list(sessionId, limit = maxEntries) {
      if (typeof sessionId !== 'string' || sessionId === '') return []
      const list = load()
      const sessionEntries = list.filter((item) => item.sessionId === sessionId)
      if (repairTurnLabels(sessionEntries, turnAtSeq)) save()
      return sessionEntries.slice(-limit).reverse()
    },

    jobTurnFor(sessionId, anchor, jobId = '') {
      if (typeof sessionId !== 'string' || sessionId === '') return 0
      if (!Number.isFinite(anchor) || anchor <= 0) return 0
      const items = load().filter((item) => item.kind === 'progress'
        && item.sessionId === sessionId
        && (item.anchor || 0) === anchor
        && Number.isInteger(item.turn)
        && item.turn >= 1)
      if (items.length === 0) return 0
      let min = 0
      for (const item of items) {
        if (min === 0 || item.turn < min) min = item.turn
      }
      let changed = false
      for (const item of items) {
        if (item.jobGrouped !== true) { item.jobGrouped = true; changed = true }
        if (jobId !== '' && item.jobId !== jobId) { item.jobId = jobId; changed = true }
        if (item.turn !== min) { item.turn = min; changed = true }
      }
      if (changed) save()
      return min
    },

    jobGoalFor(sessionId, anchor) {
      if (typeof sessionId !== 'string' || sessionId === '') return ''
      if (!Number.isFinite(anchor) || anchor <= 0) return ''
      let best = null
      for (const item of load()) {
        if (item.kind !== 'progress' || item.sessionId !== sessionId) continue
        if ((item.anchor || 0) !== anchor) continue
        if (typeof item.jobGoal !== 'string' || item.jobGoal === '') continue
        if (best === null || (item.at || 0) < (best.at || 0)) best = item
      }
      return best === null ? '' : best.jobGoal
    },

    /** 某一轮摘要里记录的回复正文；后台任务跨轮后仍用它做上下文。 */
    turnReplyFor(sessionId, turn) {
      if (typeof sessionId !== 'string' || sessionId === '' || !Number.isInteger(turn)) return ''
      let best = null
      for (const item of load()) {
        if (item.kind === 'progress' || item.kind === 'advisor') continue
        if (item.sessionId !== sessionId || item.turn !== turn) continue
        if (typeof item.assistant !== 'string' || item.assistant === '') continue
        if (best === null || (item.at || 0) > (best.at || 0)) best = item
      }
      return best === null ? '' : best.assistant
    },

    /** 某一轮摘要里记录的用户目标；后台任务跨轮后的目标以它为准。 */
    turnUserFor(sessionId, turn) {
      if (typeof sessionId !== 'string' || sessionId === '' || !Number.isInteger(turn)) return ''
      let best = null
      for (const item of load()) {
        if (item.kind === 'progress' || item.kind === 'advisor') continue
        if (item.sessionId !== sessionId || item.turn !== turn) continue
        if (typeof item.user !== 'string' || item.user === '') continue
        if (best === null || (item.at || 0) > (best.at || 0)) best = item
      }
      return best === null ? '' : best.user
    },

    /** 插件卸载时调用：阻止旧实例的 in-flight 回调再写盘。 */
    dispose() {
      disposed = true
    },
  }
}
