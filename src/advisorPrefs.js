/**
 * 顾问模型的本地偏好。
 *
 * 和摘要模型一样，顾问选择是「选完就该立刻生效」的开关：存本地 JSON，
 * 不走插件 Config 的暂存-保存表单，避免保存时丢字段和旧 profile 迁移问题。
 *
 * 约束：
 * - 文件是 `$DSH_HOME/wdx-relief/advisor.json`，不上报、不外发；
 * - `{ provider: '', model: '' }` 表示明确「无顾问」；
 * - `enabled` 也存这里：开关按一下就生效，不用等设置表单的「保存」；
 * - 文件不存在时返回 null，调用方按未选择处理；
 * - 写入用临时文件 + rename，避免半个 JSON。
 */
import fs from 'node:fs'
import path from 'node:path'

const MAX_REF_CHARS = 260

function cleanRef(value) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, MAX_REF_CHARS)
}

/**
 * @param {{file: string, log?: (message: string, error?: unknown) => void}} options
 */
export function createAdvisorPrefs({ file, log = () => {} }) {
  /** @type {{provider: string, model: string, enabled: boolean|null}|null} */
  let prefs = null

  function load() {
    prefs = null
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return
      prefs = {
        provider: cleanRef(parsed.provider),
        model: cleanRef(parsed.model),
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : null,
      }
    } catch (error) {
      if (error && error.code !== 'ENOENT') log('advisor prefs read failed', error)
    }
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(temp, JSON.stringify({ version: 1, ...prefs }, null, 1))
      fs.renameSync(temp, file)
      return true
    } catch (error) {
      log('advisor prefs write failed', error)
      return false
    }
  }

  load()

  return {
    /** 本地偏好；没写过返回 null。空 provider/model 表示明确不用顾问。 */
    get() {
      return prefs === null ? null : { ...prefs }
    },

    set({ provider, model } = {}) {
      const enabled = prefs === null ? null : prefs.enabled
      prefs = { provider: cleanRef(provider), model: cleanRef(model), enabled }
      return save() ? { ...prefs } : null
    },

    /** 开关状态：写入即生效；`null` 表示没写过，回落到插件 Config。 */
    setEnabled(value) {
      if (prefs === null) prefs = { provider: '', model: '', enabled: null }
      prefs.enabled = typeof value === 'boolean' ? value : null
      return save() ? { ...prefs } : null
    },

    clear() {
      prefs = null
      try {
        fs.unlinkSync(file)
      } catch (error) {
        if (error && error.code !== 'ENOENT') log('advisor prefs clear failed', error)
      }
      return true
    },
  }
}
