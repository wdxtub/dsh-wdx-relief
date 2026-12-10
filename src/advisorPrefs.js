/**
 * 顾问选择与开关的本地偏好（即时缓存）。
 *
 * 顾问是**会话级**的：每条会话可以单独开关、单独选模型；没单独设过的会话
 * 继承「默认」选择。默认选择来自旧版全局 `advisor.json`（v1 自动迁移），
 * 因此升级后已有会话不会丢配置。
 *
 * 文件 `$DSH_HOME/wdx-relief/advisor.json` v2 结构：
 * - `defaults`: 新会话 / 未单独设置的会话用的默认 provider/model/enabled；
 * - `defaultsKnown`: defaults 的开关是否真的被用户设置过（false 时回落到插件 Config）；
 * - `selectionKnown`: defaults 的**模型选择**是否被用户设置过。它和 `defaultsKnown`
 *   分开：只拨过默认开关、没选过模型时，模型仍应回落到插件 Config；
 * - `sessions[sessionId]`: 该会话的覆盖项，只存显式设置过的字段：
 *   - 有 `provider`/`model` 键：显式选择（空串表示「不用顾问」）；
 *   - 有 `enabled`：显式开关；没有则沿用 defaults / Config。
 *
 * 会话动作只写这条会话，不碰 defaults；默认动作（没有 sessionId，例如还没打开
 * 任何会话时）才写 defaults，并由 index.js 同步到插件 Config。
 *
 * 约束：文件不上报、不外发；写入用临时文件 + rename；最多保留 200 个会话条目。
 */
import fs from 'node:fs'
import path from 'node:path'

const MAX_REF_CHARS = 260
const MAX_SESSION_ID_CHARS = 200
const MAX_SESSIONS = 200

function cleanRef(value) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, MAX_REF_CHARS)
}

function cleanSessionId(value) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, MAX_SESSION_ID_CHARS)
}

/** 思考强度合法档位；和 advisor.js 的 ADVISOR_REASONING_LEVELS 保持一致。 */
const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

function cleanReasoning(value) {
  return REASONING_LEVELS.includes(value) ? value : ''
}

function emptyDefaults() {
  return { provider: '', model: '', enabled: null, reasoning: '' }
}

function normalizeDefaults(source) {
  const parsed = source !== null && typeof source === 'object' && !Array.isArray(source) ? source : {}
  return {
    provider: cleanRef(parsed.provider),
    model: cleanRef(parsed.model),
    enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : null,
    reasoning: cleanReasoning(parsed.reasoning),
  }
}

/** 会话覆盖项只保留显式存在的字段，用来区分「没设过」和「明确不用顾问」。 */
function normalizeSession(source) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null
  const entry = {}
  if (typeof source.provider === 'string' || typeof source.model === 'string') {
    entry.provider = cleanRef(source.provider)
    entry.model = cleanRef(source.model)
  }
  if (typeof source.enabled === 'boolean' || source.enabled === null) {
    entry.enabled = typeof source.enabled === 'boolean' ? source.enabled : null
  }
  // 思考强度是会话级覆盖：只有显式设置过（合法档位或空串=回落默认）才存。
  if (typeof source.reasoning === 'string') {
    entry.reasoning = cleanReasoning(source.reasoning)
  }
  entry.updatedAt = typeof source.updatedAt === 'number' && Number.isFinite(source.updatedAt) ? source.updatedAt : 0
  // 一个只有时间戳的条目没有意义。
  if (!('provider' in entry) && !('enabled' in entry) && !('reasoning' in entry)) return null
  return entry
}

function normalizeSessions(source) {
  const sessions = Object.create(null)
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return sessions
  for (const key of Object.keys(source)) {
    const id = cleanSessionId(key)
    if (id === '') continue
    const entry = normalizeSession(source[key])
    if (entry !== null) sessions[id] = entry
  }
  return sessions
}

/**
 * @param {{file: string, log?: (message: string, error?: unknown) => void}} options
 */
export function createAdvisorPrefs({ file, log = () => {} }) {
  let defaults = emptyDefaults()
  let defaultsKnown = false
  let selectionKnown = false
  let sessions = Object.create(null)

  let cantWrite = false

  /** 读不懂的偏好先改名保存；下一次 save 不能把它覆盖成空文件。 */
  function preserveUnreadable(error) {
    log('advisor prefs read/parse failed; preserving the unreadable file', error)
    try {
      fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
    } catch (backupError) {
      log('advisor prefs backup failed; refusing to overwrite it', backupError)
      cantWrite = true
    }
    defaults = emptyDefaults()
    defaultsKnown = false
    selectionKnown = false
    sessions = Object.create(null)
  }

  function load() {
    defaults = emptyDefaults()
    defaultsKnown = false
    selectionKnown = false
    sessions = Object.create(null)
    let text = ''
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch (error) {
      if (error && error.code !== 'ENOENT') preserveUnreadable(error)
      return
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      preserveUnreadable(error)
      return
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      preserveUnreadable(null)
      return
    }
    const version = Number(parsed.version)
    // 旧文件可能把 version 写成字符串，或者根本没有 version；结构里有 defaults /
    // sessions 的也按 v2 读，避免把整份会话覆盖误当 v1 丢掉。
    const v2 = (Number.isFinite(version) && version >= 2)
      || (parsed.defaults !== null && typeof parsed.defaults === 'object')
      || (parsed.sessions !== null && typeof parsed.sessions === 'object')
    if (v2) {
      defaults = normalizeDefaults(parsed.defaults)
      defaultsKnown = parsed.defaultsKnown === true
      // 老 v2 文件没有 selectionKnown：有 provider/model 就视为选过。
      const explicit = typeof parsed.selectionKnown === 'boolean' ? parsed.selectionKnown : null
      selectionKnown = explicit === null
        ? (defaults.provider !== '' || defaults.model !== '')
        : explicit
      sessions = normalizeSessions(parsed.sessions)
      return
    }
    // v1：整份文件就是一份全局选择；迁移为「默认」，已有会话继续继承。
    defaults = normalizeDefaults(parsed)
    defaultsKnown = true
    selectionKnown = defaults.provider !== '' || defaults.model !== ''
  }

  function save() {
    if (cantWrite) {
      log('advisor prefs write skipped: the unreadable file could not be backed up')
      return false
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify({
        version: 2,
        defaults,
        defaultsKnown,
        selectionKnown,
        sessions,
      }, null, 1))
      fs.renameSync(temp, file)
      return true
    } catch (error) {
      log('advisor prefs write failed', error)
      return false
    }
  }

  function pruneSessions() {
    const ids = Object.keys(sessions)
    if (ids.length <= MAX_SESSIONS) return
    ids.sort((left, right) => (sessions[left].updatedAt || 0) - (sessions[right].updatedAt || 0))
    for (const id of ids.slice(0, ids.length - MAX_SESSIONS)) delete sessions[id]
  }

  function ensureSession(sessionId) {
    if (sessions[sessionId] === undefined) sessions[sessionId] = { updatedAt: 0 }
    return sessions[sessionId]
  }

  load()

  return {
    /** defaults 的开关是否被用户显式设置过；false 时调用方回落到插件 Config。 */
    defaultsKnown() {
      return defaultsKnown
    },

    /** defaults 的模型选择是否被用户显式设置过；false 时模型回落到插件 Config。 */
    selectionKnown() {
      return selectionKnown
    },

    /** 默认选择（新会话 / 未单独设置的会话）。 */
    defaults() {
      return { ...defaults }
    },

    /** 某个会话的覆盖项；没有返回 null。字段可能缺省。 */
    session(sessionId) {
      const id = cleanSessionId(sessionId)
      if (id === '') return null
      const entry = sessions[id]
      return entry === undefined ? null : { ...entry }
    },

    /**
     * 设置选择。sessionId 为空时改默认；否则只改这条会话（显式空串=不用顾问）。
     * 不改变 enabled；调用方需要「不用顾问就关掉」时再调 setEnabled。
     */
    setSelection(sessionId, { provider, model } = {}) {
      const id = cleanSessionId(sessionId)
      if (id === '') {
        defaults = { ...defaults, provider: cleanRef(provider), model: cleanRef(model) }
        defaultsKnown = true
        selectionKnown = true
      } else {
        const entry = ensureSession(id)
        entry.provider = cleanRef(provider)
        entry.model = cleanRef(model)
        entry.updatedAt = Date.now()
        pruneSessions()
      }
      return save() ? true : false
    },

    /**
     * 设置开关。sessionId 为空时改默认；否则只改这条会话。
     * 没有显式选择时，`advisorSettings` 会沿用 defaults / Config，所以这里不复制
     * provider/model——避免一次开开关把某条会话的选择钉死。
     */
    setEnabled(sessionId, value) {
      const id = cleanSessionId(sessionId)
      if (id === '') {
        defaults = { ...defaults, enabled: typeof value === 'boolean' ? value : null }
        defaultsKnown = true
      } else {
        const entry = ensureSession(id)
        entry.enabled = typeof value === 'boolean' ? value : null
        entry.updatedAt = Date.now()
        pruneSessions()
      }
      return save() ? true : false
    },

    /**
     * 设置思考强度。sessionId 为空时改默认；否则只改这条会话。
     * 传空串表示「回落默认」，存成空串以便和「没设过」区分。
     */
    setReasoning(sessionId, value) {
      const id = cleanSessionId(sessionId)
      const reasoning = cleanReasoning(value)
      if (id === '') {
        defaults = { ...defaults, reasoning }
        defaultsKnown = true
      } else {
        const entry = ensureSession(id)
        entry.reasoning = reasoning
        entry.updatedAt = Date.now()
        pruneSessions()
      }
      return save() ? true : false
    },

    /**
     * 清掉某个会话的覆盖项（回到默认）；sessionId 为空时清默认选择，
     * 不删除其它会话的覆盖项。
     */
    clear(sessionId = '') {
      const id = cleanSessionId(sessionId)
      if (id === '') {
        defaults = emptyDefaults()
        defaultsKnown = true
        // 显式清空默认选择：之后即使 Config 里还有模型，也不能把它又翻出来。
        selectionKnown = true
      } else {
        delete sessions[id]
      }
      return save() ? true : false
    },
  }
}
