/**
 * 项目模型锁：把某个项目目录绑定到一个模型，之后这个项目里的会话只用它。
 *
 * 约束：
 * - 锁只存在本地 JSON（$DSH_HOME/wdx-relief/model-locks.json），不上报、不外发；
 * - 按目录前缀匹配，子目录里的会话也算在这个项目里；命中多个锁时取最深的那条；
 * - 锁里的 provider/model 只做路由校验，写进会话的仍是 DSH 自己的 model/selection 事件。
 *
 * 纯函数（normalizeProjectPath / pathIsUnder / findLock）单独导出，供测试和其他模块复用。
 */
import fs from 'node:fs'
import path from 'node:path'

export const MAX_LOCKS = 50
export const MAX_TAG_CHARS = 12

/** 绝对路径规范化：解析 `.`/`..`、去掉尾部分隔符；非绝对路径返回空串。 */
export function normalizeProjectPath(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text === '' || !path.isAbsolute(text)) return ''
  let resolved = path.resolve(text)
  if (resolved.length > 1 && resolved.endsWith(path.sep)) resolved = resolved.slice(0, -1)
  return resolved
}

/** child 是否在 parent 目录内（含 parent 自身）。 */
export function pathIsUnder(child, parent) {
  const target = normalizeProjectPath(child)
  const root = normalizeProjectPath(parent)
  if (target === '' || root === '') return false
  if (target === root) return true
  const prefix = root.endsWith(path.sep) ? root : root + path.sep
  return target.startsWith(prefix)
}

/**
 * 找出覆盖 cwd 的锁；多个锁同时命中时返回路径最长（最深）的那条。
 * @param {Array<object>} locks
 * @param {string} cwd
 * @returns {object|null}
 */
export function findLock(locks, cwd) {
  if (!Array.isArray(locks)) return null
  let best = null
  for (const entry of locks) {
    if (entry === null || typeof entry !== 'object') continue
    if (!pathIsUnder(cwd, entry.path)) continue
    if (best === null || String(entry.path).length > String(best.path).length) best = entry
  }
  return best
}

/** 锁条目 → 可直接交给 ctx.llm / agent.model.select 的选择对象。 */
export function lockSelection(entry) {
  if (entry === null || typeof entry !== 'object') return null
  if (typeof entry.provider !== 'string' || entry.provider === '') return null
  if (typeof entry.model !== 'string' || entry.model === '') return null
  return {
    provider: entry.provider,
    model: entry.model,
    ...typeof entry.reasoningEffort === 'string' && entry.reasoningEffort !== ''
      ? { reasoningEffort: entry.reasoningEffort }
      : {},
  }
}

/** 两个选择是否同一条路由（不比较推理强度）。 */
export function sameRoute(left, right) {
  return left !== null && right !== null
    && typeof left === 'object' && typeof right === 'object'
    && left.provider === right.provider && left.model === right.model
}

/** 锁条目的展示文案：配置的 tag，缺省 LOCAL。 */
export function lockTagOf(entry) {
  const tag = entry && typeof entry.tag === 'string' ? entry.tag.trim() : ''
  return tag === '' ? 'LOCAL' : tag.slice(0, MAX_TAG_CHARS)
}

function normalizeEntry(value) {
  if (value === null || typeof value !== 'object') return null
  const projectPath = normalizeProjectPath(value.path)
  if (projectPath === '') return null
  if (typeof value.provider !== 'string' || value.provider === '') return null
  if (typeof value.model !== 'string' || value.model === '') return null
  const tag = typeof value.tag === 'string' ? value.tag.trim().slice(0, MAX_TAG_CHARS) : ''
  const reasoningEffort = typeof value.reasoningEffort === 'string' && value.reasoningEffort !== ''
    ? value.reasoningEffort
    : undefined
  return {
    path: projectPath,
    provider: value.provider,
    model: value.model,
    ...reasoningEffort === undefined ? {} : { reasoningEffort },
    tag,
    at: Number(value.at) || 0,
  }
}

function clone(entry) {
  return entry === null || entry === undefined ? null : { ...entry }
}

/**
 * 本地锁文件；读失败按空表处理（不阻塞插件启动）。
 * @param {{file: string, log?: (message: string, error?: unknown) => void}} options
 */
export function createModelLockStore({ file, log = () => {} }) {
  /** @type {Array<object>} */
  let entries = []

  function load() {
    entries = []
    try {
      const text = fs.readFileSync(file, 'utf8')
      const parsed = JSON.parse(text)
      const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.locks) ? parsed.locks : [])
      for (const item of list.slice(0, MAX_LOCKS)) {
        const entry = normalizeEntry(item)
        if (entry !== null) entries.push(entry)
      }
    } catch (error) {
      if (error && error.code !== 'ENOENT') log('model-lock file read failed', error)
    }
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify({ version: 1, locks: entries }, null, 1))
      fs.renameSync(temp, file)
    } catch (error) {
      log('model-lock file write failed', error)
    }
  }

  load()

  return {
    /** 所有锁（副本，调用方随便改）。 */
    list() {
      return entries.map((entry) => ({ ...entry }))
    },

    /** 命中某目录的锁（副本）。 */
    get(cwd) {
      return clone(findLock(entries, cwd))
    },

    /** 在多个目录中找最深的命中（会话原始项目目录 + 当前工作目录）。 */
    lockForPaths(paths) {
      if (!Array.isArray(paths)) return null
      let best = null
      for (const projectPath of paths) {
        const hit = findLock(entries, projectPath)
        if (hit === null) continue
        if (best === null || String(hit.path).length > String(best.path).length) best = hit
      }
      return clone(best)
    },

    /**
     * 写入/覆盖一条锁。path 必须是绝对路径；provider/model 必填。
     * @returns {object|null} 规范化后的锁，非法输入返回 null
     */
    lock(value) {
      const entry = normalizeEntry({ ...value, at: Date.now() })
      if (entry === null) return null
      const index = entries.findIndex((item) => item.path === entry.path)
      if (index === -1) {
        while (entries.length >= MAX_LOCKS) entries.shift()
        entries.push(entry)
      } else {
        entries[index] = entry
      }
      save()
      return { ...entry }
    },

    /** 解除某个目录的锁。 */
    unlock(projectPath) {
      const target = normalizeProjectPath(projectPath)
      if (target === '') return false
      const next = entries.filter((entry) => entry.path !== target)
      if (next.length === entries.length) return false
      entries = next
      save()
      return true
    },

    /** 测试用：从磁盘重新读。 */
    reload() {
      load()
    },
  }
}
