/**
 * 摘要与进度模型的本地偏好。
 *
 * 为什么单独存一份：插件 Config 的写入要走 Host 设置表单（暂存 → 保存），
 * 而模型选择是「选完就该立刻生效」的开关；存本地 JSON 既不受 Host 配置
 * schema 版本差异影响，也能在设置页下拉里即时回显。
 *
 * 约束：
 * - 文件是 `$DSH_HOME/wdx-relief/recap-model.json`，不上报、不外发；
 * - Config 里的 `recapModel` / `recapModelChain` 仍然作为缺省值：本地文件
 *   不存在时用它（兼容旧配置）；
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
 * 本地偏好存储。
 * @param {{file: string, log?: (message: string, error?: unknown) => void}} options
 */
export function createRecapPrefs({ file, log = () => {} }) {
  /** @type {{model: string, chain: string}|null} */
  let prefs = null

  function load() {
    prefs = null
    try {
      const text = fs.readFileSync(file, 'utf8')
      const parsed = JSON.parse(text)
      if (parsed === null || typeof parsed !== 'object') return
      prefs = {
        model: cleanRef(parsed.model),
        chain: cleanRef(parsed.chain),
      }
    } catch (error) {
      if (error && error.code !== 'ENOENT') log('recap-model prefs read failed', error)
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
      log('recap-model prefs write failed', error)
      return false
    }
  }

  load()

  return {
    /** 本地偏好；没写过返回 null（调用方退回 Config 缺省值）。 */
    get() {
      return prefs === null ? null : { ...prefs }
    },

    /** 写入模型和备选（空串表示显式不用）。 */
    set({ model, chain } = {}) {
      prefs = { model: cleanRef(model), chain: cleanRef(chain) }
      return save() ? { ...prefs } : null
    },

    /** 清空本地偏好，回到 Config 缺省值。 */
    clear() {
      prefs = null
      try {
        fs.unlinkSync(file)
      } catch (error) {
        if (error && error.code !== 'ENOENT') log('recap-model prefs clear failed', error)
      }
      return true
    },
  }
}
