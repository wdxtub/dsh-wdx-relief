/**
 * dsh-wdx-relief — Host 入口。
 *
 * 十件事：
 * 1. 注册认证路由 `POST /api/wdx-relief/predict`，按会话日志生成「下一句输入」；
 * 2. 注册认证路由 `POST /api/wdx-relief/recap`，按最近一轮生成「现在到哪」；
 * 3. 注册认证路由 `POST /api/wdx-relief/recaps` 读取某会话生成过的回顾历史；
 *    `POST /api/wdx-relief/progress` 生成并追加一条按时间窗的进度摘要（和摘要共用一份历史）；
 * 4. 注册认证路由 `POST /api/wdx-relief/btw`，回答右侧面板里的旁问；
 * 5. 把所有设置暴露成 volatile Config，供设置页读写并即时生效；
 * 6. 注册 `wdx-relief:reply-style` system prompt section，把回复风格编译成短指令；
 * 7. 挂载工具调用泄漏守卫：调用被写成正文、turn 静默结束时当场检测并在同一轮内纠正重发；
 * 8. 顾问模式：主模型每走 N 步，顾问模型只读一次对话快照并给一段短建议，
 *    建议作为运行时上下文写进会话，下一步主模型就能读到；
 * 9. 注册 `POST /api/wdx-relief/trace`：摘要、进度、顾问审阅每次触发 / 跳过 / 失败
 *    都记一条，供右侧面板的「日志」Tab 排查「为什么没出现」；
 * 10. 注册 `wdx-relief:potato-sister` system prompt section：土豆姐模式打开时注入
 *    经验主义、根因优先、先复述目标、拔高目标这几类工作要求。
 *
 * 预测、回顾、进度摘要和旁问都走 ctx.llm，不写 session log、不触发 agent loop；
 * 回顾的模型调用直接从服务流式读取，不 append 消息、不注入上下文，
 * 因此输入框上方那一行永远不会进入模型上下文。顾问审阅是唯一的例外：
 * 它的建议必须进入主模型上下文，否则审阅没有意义。
 */
import Schema from '@deepseek-ai/schemastery'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  ADVISOR_MODES,
  ADVISOR_TOOL_DESCRIPTION,
  DEFAULT_ADVISOR_INTERVAL,
  MAX_ADVICE_CHARS,
  MAX_OUTPUT_TOKENS,
  DEFAULT_ADVISOR_MODE,
  REVIEW_TIMEOUT_MS,
  ADVISOR_GUARD_STEPS,
  ADVISOR_GUARD_REPEAT,
  ADVISOR_REASONING_LEVELS,
  DEFAULT_ADVISOR_REASONING,
  adviceFingerprint,
  advisorMatchesMain,
  clampAdvisorInterval,
  clampAdvisorReasoning,
  completedSteps,
  buildAdvisorContextMessage,
  createAdvisorReviewer,
  advisorOutcomeOf,
  advisorOutcomeText,
  estimateTextTokens,
  isProactiveAdvisorMode,
  stepsSinceBoundary,
  looksChinese,
} from './src/advisor.js'
import { createAdvisorPrefs } from './src/advisorPrefs.js'
import { createBtwService } from './src/btw.js'
import { createPredictionService } from './src/prediction.js'
import { buildRecap, countUserTurns, createRecapService } from './src/recap.js'
import { createRecapHistory } from './src/recapHistory.js'
import { createProgressWatch, WATCH_TICK_MS } from './src/progressWatch.js'
import { createTrace } from './src/trace.js'
import { advisorContextOf, createLlmStats, summarizeRequest, traceContextOf } from './src/llmStats.js'
import { installToolCallRepair } from './src/toolCallRepair.js'
import { buildPotatoSisterPrompt } from './src/potatoSister.js'
import { STYLE_VALUES, VERBOSITY_VALUES, buildStylePrompt } from './src/style.js'

export const name = 'wdx-relief'

/** connection 提供认证 fetch 路由；sessions 读取会话日志；agents 由旁问惰性读取当前会话模型；tools 提供执行前/后接缝。 */
export const inject = ['connection', 'sessions', 'tools']

export const ROUTE_PATH = '/api/wdx-relief/predict'
export const RECAP_PATH = '/api/wdx-relief/recap'
export const RECAPS_PATH = '/api/wdx-relief/recaps'
export const PROGRESS_PATH = '/api/wdx-relief/progress'
export const BTW_PATH = '/api/wdx-relief/btw'
export const ADVISOR_PATH = '/api/wdx-relief/advisor'
export const TRACE_PATH = '/api/wdx-relief/trace'

export const Config = Schema.object({
  enabled: Schema.boolean()
    .default(true)
    .volatile()
    .description('根据对话在输入框下方显示下一条消息预测，Tab 填入'),
  recap: Schema.boolean()
    .default(true)
    .volatile()
    .description('输入框上方那一行的语义摘要：每轮用一次便宜模型写「现在到哪」，不进入模型上下文'),
  recapActivity: Schema.boolean()
    .default(false)
    .volatile()
    .description('输入框上方那一行的活动流水：正在读文件、跑命令、改代码，本地生成，零模型调用'),
  recapProgress: Schema.boolean()
    .default(true)
    .volatile()
    .description('一轮跑久了还没给用户回复、且有新的动作或后台任务输出时，按设置的间隔用便宜模型写一条这段时间的思路与进展（默认 10 分钟），失败退回本地摘要；整合进右侧栏的「会话回顾」，不单开 Tab'),
  recapJobs: Schema.boolean()
    .default(true)
    .volatile()
    .description('本轮结束或停在等你回答、而后台任务还在跑时，读取它的最新输出并结合本轮上下文写成一条进度；没有新输出就不记'),
  recapStallSeconds: Schema.number()
    .default(600)
    .volatile()
    .description('一轮运行中多久没给用户回复后开始记录一条进度，之后每隔这么久再记一条；默认 600 秒 = 10 分钟'),
  advisor: Schema.boolean()
    .default(false)
    .volatile()
    .description('顾问模式（Beta）的默认开关：主模型干活，更强的顾问模型按所选介入方式只读审阅并给建议；每条会话可以单独开关'),
  advisorMode: Schema.union(ADVISOR_MODES)
    .default(DEFAULT_ADVISOR_MODE)
    .volatile()
    .description('顾问介入方式：tool = 主模型需要时自己调 advisor 工具；proactive = 每 N 步由运行时审阅（periodic 是旧名字）'),
  advisorInterval: Schema.number()
    .default(DEFAULT_ADVISOR_INTERVAL)
    .volatile()
    .description('主模型每走多少步顾问审阅一次（1–100，默认 10）'),
  advisorProvider: Schema.string()
    .default('')
    .volatile()
    .description('顾问模型的默认提供方；每条会话可以单独覆盖，会话选择存在本地偏好里'),
  advisorModel: Schema.string()
    .default('')
    .volatile()
    .description('顾问模型的默认 id；每条会话可以单独覆盖，会话选择存在本地偏好里'),
  advisorReasoning: Schema.string()
    .default(DEFAULT_ADVISOR_REASONING)
    .volatile()
    .description('顾问思考强度（off/minimal/low/medium/high/xhigh/max）；每条会话可以单独覆盖，会话选择存在本地偏好里。默认 high：审阅质量取决于顾问能不能把对话稿想清楚'),
  pendingTurns: Schema.number()
    .default(3)
    .volatile()
    .description('「会话回顾」里把最近几轮标成待跟进（1–20，默认 3）'),
  /** 已移除的「摘要与进度模型」选择；摘要现在直接用当前会话模型。保留字段只为旧配置能继续通过校验。 */
  recapModel: Schema.string()
    .default('')
    .volatile()
    .description('（已移除）摘要与进度模型选择，保留仅为兼容旧配置'),
  /** 已移除的备选模型链，同上。 */
  recapModelChain: Schema.string()
    .default('')
    .volatile()
    .description('（已移除）摘要模型备选链，保留仅为兼容旧配置'),
  /** 已移除的「项目模型锁」开关；保留字段只为旧 profile 的配置能继续通过校验。 */
  modelLock: Schema.boolean()
    .default(true)
    .volatile()
    .description('（已移除）旧版项目模型锁总开关，保留仅为兼容旧配置'),
  /** 已移除的锁标签字段，同上。 */
  modelLockTag: Schema.string()
    .default('LOCAL')
    .volatile()
    .description('（已移除）旧版锁标签文字，保留仅为兼容旧配置'),
  defaultTab: Schema.union(['untouched', 'recaps', 'btw', 'trace'])
    .default('recaps')
    .volatile()
    .description('右侧 WDX Relief 面板第一次打开时默认显示哪个 Tab：会话回顾 / 旁问 / 日志'),
  /** 已移除的跨会话待跟进开关；保留字段只为旧 profile 的配置能继续通过校验。 */
  today: Schema.boolean()
    .default(true)
    .volatile()
    .description('（已移除）旧版「待跟进」总开关，保留仅为兼容旧配置'),
  verbosity: Schema.union(VERBOSITY_VALUES)
    .default('low')
    .volatile()
    .description('回复详细程度：model 表示不干预，low/medium/high 为固定偏好'),
  actionable: Schema.boolean()
    .default(true)
    .volatile()
    .description('便于行动：先给结果和下一步，少铺垫，保留风险与失败条件'),
  eli5: Schema.boolean()
    .default(true)
    .volatile()
    .description('默认用 ELI5 的方式说话：说人话、少术语，用户要求时再深入讲解'),
  potatoSister: Schema.boolean()
    .default(true)
    .volatile()
    .description('土豆姐模式：先证据后结论、先复述目标、修根因/理顺结构、用夸张的高标准逼出更彻底的解法（默认开启）'),
  style: Schema.union(STYLE_VALUES)
    .volatile()
    .description('回复风格：default / professional / friendly / blunt / follow'),
  /** 0.2.0 及更早版本的字段，仅用于旧配置迁移，界面不再展示。 */
  writingStyle: Schema.boolean().default(false).volatile(),
  baseStyle: Schema.union(['default', 'professional', 'friendly', 'blunt', 'imaginative', 'efficient', 'snarky'])
    .default('default')
    .volatile(),
  customInstructions: Schema.string()
    .default('')
    .volatile()
    .description('只影响回复表达的额外指令'),
  toolRepair: Schema.boolean()
    .default(true)
    .volatile()
    .description('工具调用被写成正文、turn 静默结束时自动检测并在同一轮内纠正重发'),
  toolRepairJson: Schema.boolean()
    .default(true)
    .volatile()
    .description('工具调用参数不是合法 JSON（截断、混入思考标记）时，往同一轮追加纠正并让模型分块重发'),
  toolRepairLang: Schema.union(['zh', 'en'])
    .default('zh')
    .volatile()
    .description('工具调用修复提示语言'),
  toolRepairMaxCorrections: Schema.number()
    .default(2)
    .volatile()
    .description('每轮最多自动纠正几次（0 表示不自动纠正）'),
  toolRepairDebugLog: Schema.boolean()
    .default(false)
    .volatile()
    .description('输出工具调用修复的诊断日志'),
})

/** 回复风格段落在 system prompt 中的顺序：放在部署 persona 之后。 */
export const STYLE_SECTION_ORDER = 10300

/** 土豆姐模式紧跟回复风格之后：它约束怎么做事，比表达偏好更靠后。 */
export const POTATO_SISTER_SECTION_ORDER = STYLE_SECTION_ORDER + 10

function jsonResponse(status, payload) {
  const body = JSON.stringify(payload)
  const bytes = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(body).byteLength
    : Buffer.byteLength(body)
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      // 定长响应：webview 对 chunked 编码的响应偶发中断
      // （ERR_INCOMPLETE_CHUNKED_ENCODING），content-length 已知就直发。
      'content-length': String(bytes),
    },
  })
}

function errorPayload(error) {
  const code = error && typeof error.code === 'string' ? error.code : 'internal'
  const raw = error && error.message ? String(error.message) : String(error)
  const message = raw.length > 2000 ? `${raw.slice(0, 2000)}…` : raw
  return { ok: false, error: { code, message } }
}

/**
 * 所有路由共用的 POST/JSON 外壳：解析 body，业务交给 run。
 * @param {Request} request
 * @param {(sessionId: unknown, signal: AbortSignal, body: object) => Promise<object>} run
 */
async function handleRequest(request, run) {
  if (request.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: { code: 'invalid-params', message: '只支持 POST' } })
  }
  let body
  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, { ok: false, error: { code: 'invalid-params', message: '请求体不是合法 JSON' } })
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(400, { ok: false, error: { code: 'invalid-params', message: '请求体必须是 JSON 对象' } })
  }
  try {
    const data = await run(body.sessionId, request.signal, body)
    return jsonResponse(200, { ok: true, data })
  } catch (error) {
    // 业务失败（模型不可用、会话不存在等）统一 200 + ok:false，前端静默隐藏。
    const status = error && error.code === 'invalid-params' ? 400 : 200
    return jsonResponse(status, errorPayload(error))
  }
}

/**
 * 读取 volatile Config 引用；缺失、非对象或 getter 抛错都回退 undefined，
 * 由调用方给默认值。插件配置在旧 profile 里可能没有新字段。
 */
function readVolatile(config, key) {
  const ref = config && config[key]
  try {
    if (ref && typeof ref === 'object' && typeof ref.get === 'function') return ref.get()
  } catch {
    /* 配置读取失败按缺失处理 */
  }
  return undefined
}

/**
 * 工具调用修复的实时配置切片；每次事件重新读取，volatile 改动立即生效。
 */
function readToolRepairConfig(config) {
  const lang = readVolatile(config, 'toolRepairLang')
  const maxCorrections = readVolatile(config, 'toolRepairMaxCorrections')
  return {
    enabled: readVolatile(config, 'toolRepair') !== false,
    recoverArguments: readVolatile(config, 'toolRepairJson') !== false,
    lang: lang === 'en' ? 'en' : 'zh',
    maxCorrectionsPerTurn: Number.isInteger(maxCorrections) && maxCorrections >= 0 ? maxCorrections : 2,
    debugLog: readVolatile(config, 'toolRepairDebugLog') === true,
  }
}

/**
 * Host 插件主体。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, { get: () => unknown }>} config - Config 的 volatile 引用集合
 */
export function apply(ctx, config) {
  const log = (message, error) => {
    const detail = error && error.message ? error.message : error === undefined ? '' : String(error)
    console.warn(`[wdx-relief] ${message}${detail === '' ? '' : `：${detail}`}`)
  }

  installToolCallRepair(ctx, () => readToolRepairConfig(config), log)

  const defaultSelection = () => {
    try {
      return ctx.get('agentDefaultModel')?.currentSelection?.() ?? null
    } catch {
      return null
    }
  }

  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')

  const prediction = createPredictionService({
    config,
    sessions: ctx.sessions,
    llm: () => ctx.get('llm'),
    defaultSelection,
    log,
  })

  // 旧版摘要把轮次记成了一百多轮；读取历史时用会话日志还原「这个 seq 落在第几轮」。
  // 结果按会话缓存，会话有新事件（seq 变了）才重新扫一遍。
  const turnSeqCache = new Map()
  function turnAtSeq(sessionId, seq) {
    if (typeof sessionId !== 'string' || sessionId === '') return 0
    if (!Number.isInteger(seq) || seq < 0) return 0
    try {
      const session = ctx.sessions.get(sessionId)
      if (session === undefined || session === null) return 0
      if (typeof session.snapshotEvents !== 'function') return 0
      const currentSeq = typeof session.seq === 'number' ? session.seq : 0
      let turns = null
      const cached = turnSeqCache.get(sessionId)
      if (cached !== undefined && cached.seq === currentSeq) turns = cached.turns
      if (turns === null) {
        turns = []
        const events = session.snapshotEvents()
        for (const event of Array.isArray(events) ? events : []) {
          if (!event || event.type !== 'turn/start') continue
          const turn = event.data && Number.isInteger(event.data.turn) ? event.data.turn : 0
          if (turn < 1 || !Number.isInteger(event.seq)) continue
          turns.push({ seq: event.seq, turn })
        }
        turns.sort((left, right) => left.seq - right.seq)
        turnSeqCache.set(sessionId, { seq: currentSeq, turns })
      }
      let best = 0
      for (const item of turns) {
        if (item.seq > seq) break
        if (item.turn > best) best = item.turn
      }
      return best
    } catch {
      return 0
    }
  }

  const recapHistory = createRecapHistory({
    file: join(dshHome, 'wdx-relief', 'recaps.json'),
    log,
    turnAtSeq,
  })
  // 插件卸载后，旧实例的 Host 兜底/摘要回调可能还在飞；别再让它落盘。
  ctx.effect(() => () => recapHistory.dispose(), 'wdx-relief: dispose recap history')

  const advisorPrefs = createAdvisorPrefs({
    file: join(dshHome, 'wdx-relief', 'advisor.json'),
    log,
  })

  /**
   * 某条会话当前生效的顾问设置（sessionId 为空时是默认值）。
   *
   * 优先级：会话显式覆盖 > 默认选择（advisor.json defaults，若设置过）> 插件 Config。
   * 会话覆盖里只有显式存在的字段才算数——「没单独设过」和「明确不用顾问」
   * 是两种状态，不能混。每次调用现读，改完立即生效。
   */
  const advisorSettings = (sessionId = '') => {
    const defaults = advisorPrefs.defaults()
    const defaultsKnown = advisorPrefs.defaultsKnown()
    // 只拨过默认开关、没选过模型时，默认选择仍回到插件 Config；否则一次开关
    // 就会把 Config 里配好的默认模型永久遮住。
    const selectionKnown = advisorPrefs.selectionKnown()
    const override = typeof sessionId === 'string' && sessionId !== '' ? advisorPrefs.session(sessionId) : null
    const overrideHasSelection = override !== null
      && (Object.prototype.hasOwnProperty.call(override, 'provider') || Object.prototype.hasOwnProperty.call(override, 'model'))
    const mode = readVolatile(config, 'advisorMode')
    let provider = ''
    let model = ''
    if (overrideHasSelection) {
      provider = override.provider
      model = override.model
    } else if (defaultsKnown && selectionKnown) {
      provider = defaults.provider
      model = defaults.model
    } else {
      provider = readVolatile(config, 'advisorProvider') || ''
      model = readVolatile(config, 'advisorModel') || ''
    }
    const overrideEnabled = override !== null && typeof override.enabled === 'boolean'
    const defaultEnabled = defaultsKnown && typeof defaults.enabled === 'boolean'
    // 思考强度：会话显式覆盖 > 默认（advisor.json defaults，若设置过）> 插件 Config。
    // 和 provider/model 一样，「没设过」回落到 Config；Config 也没有时用插件默认。
    let reasoning = ''
    if (override !== null && Object.prototype.hasOwnProperty.call(override, 'reasoning')) {
      reasoning = override.reasoning
    } else if (defaultsKnown && defaults.reasoning !== '') {
      reasoning = defaults.reasoning
    } else {
      reasoning = readVolatile(config, 'advisorReasoning') || ''
    }
    return {
      enabled: overrideEnabled
        ? override.enabled
        : (defaultEnabled ? defaults.enabled : readVolatile(config, 'advisor') === true),
      mode: ADVISOR_MODES.includes(mode) ? mode : DEFAULT_ADVISOR_MODE,
      interval: clampAdvisorInterval(readVolatile(config, 'advisorInterval')),
      provider,
      model,
      reasoning: clampAdvisorReasoning(reasoning),
    }
  }

  /**
   * 当前顾问模型实际支持的思考强度档位（如 ['low','high','max']）。
   * 弹层据此渲染选项：只列模型真正支持的档位，不出现「选了却被静默降级」的入口。
   * 查询失败或模型未选时返回 null：前端回落到全部档位 + host 侧降级兜底。
   */
  const advisorSupportedReasoning = async (provider, model) => {
    if (provider === '' || model === '') return null
    const llm = ctx.get('llm')
    if (!llm || typeof llm.resolveModelInfo !== 'function') return null
    try {
      const info = await llm.resolveModelInfo(provider, model, AbortSignal.timeout(5000))
      const efforts = info && info.reasoning && Array.isArray(info.reasoning.efforts)
        ? info.reasoning.efforts.map((effort) => effort && effort.id).filter((id) => typeof id === 'string')
        : []
      const defaultEffort = info && info.reasoning && typeof info.reasoning.defaultEffort === 'string'
        ? info.reasoning.defaultEffort : ''
      return { efforts, defaultEffort }
    } catch {
      return null
    }
  }

  const ADVISOR_CONFIG_ID = 'wdx-relief'
  const ADVISOR_CONFIG_ENTRY = 'dsh-wdx-relief'
  let advisorConfigWarned = false
  /**
   * 把**默认**顾问选择写回插件 Config（`configEditor` 只改 volatile 字段，
   * 原地生效，不重启插件）。会话级的开关/模型只写本地 `advisor.json` 的会话覆盖，
   * 不经过 Config；否则 A 会话的选择会串到 B。Config 是未单独设置的会话的兜底。
   * 编辑器不可用或写入失败只记日志，不影响本地即时生效。
   */
  async function persistAdvisorConfig(patch) {
    const editor = ctx.get('configEditor')
    if (!editor || typeof editor.edit !== 'function' || typeof editor.entries !== 'function') {
      if (!advisorConfigWarned) {
        advisorConfigWarned = true
        log('configEditor 不可用；顾问设置只写本地 advisor.json')
      }
      return false
    }
    let entry = null
    try {
      // 先按 profile 行 id（bundle patch 固定的 wdx-relief）找，找不到再按包名找；
      // 行 id 不随安装路径/别名变化。
      const rows = editor.entries()
      entry = rows.find((item) => item && item.options && item.options.id === ADVISOR_CONFIG_ID)
        ?? rows.find((item) => item && item.options && item.options.name === ADVISOR_CONFIG_ENTRY)
        ?? null
    } catch (error) {
      log('advisor config entry lookup failed', error)
      return false
    }
    if (entry === null) {
      if (!advisorConfigWarned) {
        advisorConfigWarned = true
        log('顾问配置行不在 configEditor 的可编辑列表里；顾问设置只写本地 advisor.json')
      }
      return false
    }
    try {
      await editor.edit(entry, (current) => {
        const next = { ...(current !== null && typeof current === 'object' ? current : {}) }
        if (typeof patch.enabled === 'boolean') next.advisor = patch.enabled
        if (typeof patch.provider === 'string') next.advisorProvider = patch.provider
        if (typeof patch.model === 'string') next.advisorModel = patch.model
        if (typeof patch.reasoning === 'string') next.advisorReasoning = patch.reasoning
        return next
      })
      return true
    } catch (error) {
      log('advisor config write failed', error)
      return false
    }
  }

  const advisorReviewer = createAdvisorReviewer({
    llm: () => ctx.get('llm'),
    // 顾问看到主模型看到的图片：adapter 通过附件服务取二进制，这里只确认服务在。
    attachments: () => ctx.get('attachments'),
    log,
  })

  /**
   * 建议装不装得进主模型的输入窗口（对齐 MiniMax 的 admitted probe）。
   * 用估算 token 留出最坏情况下的建议长度；装不进就不调顾问，
   * 免得花钱换来一条塞不进去的建议。窗口未知时按装得进处理。
   */
  /** 已接受完成的 Goal：MiniMax 对这种轮次不再做交付前审阅，也不再定期审。 */
  const goalCompletedOf = (agent) => {
    try {
      const goals = ctx.get('goals')
      if (!goals || typeof goals.get !== 'function') return false
      const goal = goals.get(agent)
      return Boolean(goal && goal.phase === 'complete')
    } catch {
      return false
    }
  }

  const advisorUsageDetail = (usage) => {
    if (!usage || typeof usage !== 'object') return ''
    const input = Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0
    const output = Number.isFinite(usage.outputTokens) ? usage.outputTokens : 0
    return `tokens ${input} in / ${output} out`
  }

  const advisorAdviceFits = async (session, main) => {
    try {
      if (!main || typeof main.provider !== 'string' || typeof main.model !== 'string') return true
      const service = ctx.get('llm')
      if (!service || typeof service.resolveModelInfo !== 'function') return true
      const info = await service.resolveModelInfo(main.provider, main.model)
      const contextWindow = Number(info && info.contextWindow)
      if (!Number.isFinite(contextWindow) || contextWindow <= 0) return true
      const maxOutput = Number(info && info.maxTokens)
      const outputReserve = Number.isFinite(maxOutput) && maxOutput > 0
        ? Math.min(maxOutput, MAX_OUTPUT_TOKENS)
        : MAX_OUTPUT_TOKENS
      const used = estimateTextTokens(JSON.stringify(session.deriveMessages ? session.deriveMessages() : []))
      // 建议最坏情况按 1 token/字符；中文建议不会超过这个量级。
      return used + MAX_ADVICE_CHARS <= contextWindow - outputReserve - 1024
    } catch {
      return true
    }
  }

  /** 工具模式下，这个 agent 现在是不是该看到 `advisor` 工具（对齐 MiniMax 的 per-Turn 绑定）。 */
  const advisorToolActive = (agent) => {
    try {
      if (!agent || typeof agent.id !== 'string') return false
      const session = agent.session
      if (session && session.header && session.header.origin === 'subagent') return false
      const settings = advisorSettings(agent.id)
      if (!settings.enabled || settings.mode !== 'tool') return false
      if (goalCompletedOf(agent)) return false
      if (settings.provider === '' || settings.model === '') return false
      const main = agent.model && typeof agent.model.current === 'function' ? agent.model.current() : null
      if (!main || typeof main.provider !== 'string' || typeof main.model !== 'string') return false
      return !advisorMatchesMain(
        { provider: settings.provider, model: settings.model, name: advisorModelName(settings.provider, settings.model) },
        { provider: main.provider, model: main.model, name: advisorModelName(main.provider, main.model) },
      )
    } catch {
      return false
    }
  }

  const advisorToolDefinition = {
    name: 'advisor',
    description: ADVISOR_TOOL_DESCRIPTION,
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          outcome: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          durationMs: { type: 'number' },
          omittedMessages: { type: 'number' },
          usage: {
            type: 'object',
            additionalProperties: false,
            properties: {
              inputTokens: { type: 'number' },
              outputTokens: { type: 'number' },
              cacheReadTokens: { type: 'number' },
            },
          },
        },
        required: ['text', 'outcome', 'durationMs'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value) => ({
        outcome: value.outcome,
        provider: value.provider,
        model: value.model,
        durationMs: value.durationMs,
        ...(Number.isFinite(value.omittedMessages) ? { omittedMessages: value.omittedMessages } : {}),
        ...(value.usage ? { usage: value.usage } : {}),
      }),
    },
    timeoutMs: REVIEW_TIMEOUT_MS + 5000,
    // 顾问读的是整段对话，必须顺序执行；并发调用会让两段建议互相覆盖。
    isConcurrencySafe: () => false,
    async execute(_args, exec) {
      const agent = exec && exec.agent
      if (!agent || typeof agent.id !== 'string') throw new Error('The advisor tool needs an active session.')
      const settings = advisorSettings(agent.id)
      if (!settings.enabled || settings.mode !== 'tool' || settings.provider === '' || settings.model === '') {
        throw new Error('The advisor is not available in this session.')
      }
      const session = agent.session
      if (!session || typeof session.deriveMessages !== 'function') throw new Error('The advisor tool needs a session history.')
      let settled
      try {
        settled = await advisorReviewer.review({
          session,
          provider: settings.provider,
          model: settings.model,
          turn: 0,
          step: 0,
          steps: 0,
          kind: 'tool',
          signal: exec.signal,
          reasoningEffort: settings.reasoning,
          mainProvider: agent.model && typeof agent.model.current === 'function' ? agent.model.current().provider : undefined,
          mainModel: agent.model && typeof agent.model.current === 'function' ? agent.model.current().model : undefined,
        })
      } catch (error) {
        const outcome = advisorOutcomeOf(error)
        const message = advisorOutcomeText(outcome)
        // 用户 steering 打断不是工具失败：MiniMax 的 steered 结果也是非错误，
        // 让主模型读到「先处理新消息」而不是一条红色错误。
        if (outcome === 'steered') {
          recordTrace({
            kind: 'advisor',
            event: 'skip',
            outcome,
            sessionId: agent.id,
            text: '顾问工具调用被打断：用户发来新消息',
            detail: message,
            model: advisorModelLabel(settings.provider, settings.model),
          })
          return {
            text: message,
            outcome,
            provider: settings.provider,
            model: settings.model,
            durationMs: 0,
            omittedMessages: 0,
          }
        }
        recordTrace({
          kind: 'advisor',
          event: 'error',
          outcome,
          sessionId: agent.id,
          text: `顾问工具调用失败（${outcome}）`,
          detail: [error && typeof error.code === 'string' ? error.code : '', message].filter((part) => part !== '').join(' · '),
          model: advisorModelLabel(settings.provider, settings.model),
        })
        throw new Error(message)
      }
      if (settled.advice === '') throw new Error('The advisor returned no advice. Continue with your own judgement.')
      recordTrace({
        kind: 'advisor',
        event: 'done',
        sessionId: agent.id,
        text: settled.advice,
        detail: [
          '主模型调用顾问工具',
          `建议 ${settled.advice.length} 字`,
          settled.reasoning && settled.reasoning.downgraded
            ? `思考强度 ${settled.reasoning.requested} 不被模型支持，已降到 ${settled.reasoning.effective}`
            : `思考强度 ${settled.reasoning ? settled.reasoning.effective : settings.reasoning}`,
          advisorUsageDetail(settled.usage),
          settled.omittedMessages > 0 ? `省略 ${settled.omittedMessages} 条旧消息` : '',
        ].filter((part) => part !== '').join(' · '),
        model: advisorModelLabel(settings.provider, settings.model),
        durationMs: settled.durationMs,
      })
      const usage = settled.usage && typeof settled.usage === 'object'
        ? {
            ...(Number.isFinite(settled.usage.inputTokens) ? { inputTokens: settled.usage.inputTokens } : {}),
            ...(Number.isFinite(settled.usage.outputTokens) ? { outputTokens: settled.usage.outputTokens } : {}),
            ...(Number.isFinite(settled.usage.cacheReadTokens) ? { cacheReadTokens: settled.usage.cacheReadTokens } : {}),
          }
        : null
      return {
        text: settled.advice,
        outcome: 'advice',
        provider: settings.provider,
        model: settings.model,
        durationMs: settled.durationMs,
        omittedMessages: Number.isFinite(settled.omittedMessages) ? settled.omittedMessages : 0,
        ...(usage !== null && Object.keys(usage).length > 0 ? { usage } : {}),
      }
    },
  }

  // 工具模式：把 `advisor` 工具挂到当前 Turn；`when` 随会话开关/模型/主模型动态生效。
  ctx.inject(['tools'], (scope) => {
    try {
      if (!scope || !scope.tools || typeof scope.tools.register !== 'function') return
      const dispose = scope.tools.register(advisorToolDefinition, {
        when: (activation) => advisorToolActive(activation && activation.agent),
      })
      // 插件重载/卸载时把注册摘掉，避免同一工具名残留两份。
      if (typeof dispose === 'function' && typeof ctx.effect === 'function') ctx.effect(() => dispose)
    } catch (error) {
      log('advisor tool registration failed', error)
    }
  })

  /**
   * 摘要和进度用「当前会话模型」：这条会话此刻用的那个模型，而不是另选一个。
   * 会话还没起 agent 时退回部署默认模型；两者都没有就退回本地摘要。
   */
  const modelForSession = (sessionId) => {
    if (typeof sessionId === 'string' && sessionId !== '') {
      try {
        const agent = ctx.get('agents')?.get?.(sessionId)
        const current = agent && agent.model && typeof agent.model.current === 'function'
          ? agent.model.current()
          : null
        if (current && typeof current.provider === 'string' && current.provider !== ''
          && typeof current.model === 'string' && current.model !== '') return current
      } catch {
        /* 拿不到会话模型就退回默认模型 */
      }
    }
    return defaultSelection()
  }

  // 页面不在前台（窗口被遮挡、App Nap、整页关掉）时客户端发不出 /progress，
  // 那一整段时间在「会话回顾」里就是空白。这里让 Host 自己看会话事件补一条本地进度：
  // 客户端先写、Host 晚 2 分钟才补，去重键和路由完全一致。
  // 「日志」Tab 的记录：摘要、进度、顾问审阅每次触发 / 跳过 / 失败都留一条，
  // 纯内存环形缓冲，面板按会话读。
  const trace = createTrace()
  const llmStats = createLlmStats()
  const recordTrace = (entry) => {
    try {
      return trace.record(entry)
    } catch {
      /* 诊断记录失败不影响主流程 */
    }
    return null
  }

  /** 每步都会走到、但答案不变的记录（例如「没选顾问模型」）按 key 限流。 */
  const traceThrottle = new Map()
  const recordTraceThrottled = (key, entry, everyMs = 300000) => {
    const at = Date.now()
    if (at - (traceThrottle.get(key) || 0) < everyMs) return null
    traceThrottle.set(key, at)
    return recordTrace(entry)
  }

  /**
   * 统计三类调用：agent loop 的主力请求、顾问审阅、摘要/进度。
   * 主力请求由 agent loop 组装：带 sessionId 和 toolHistory，顶层没有 system；
   * 摘要/进度由 `src/recap.js` 在调用前用 `markTraceCall` 标过（WeakMap）；
   * 标题、压缩、预测、旁问和顾问自己的请求不计。
   */
  function statsTargetOf(options) {
    if (options === null || typeof options !== 'object') return null
    const trace = traceContextOf(options)
    if (trace !== null && trace.sessionId !== '') return { kind: 'summary', sessionId: trace.sessionId }
    const advisor = advisorContextOf(options)
    if (advisor !== null && advisor.sessionId !== '') return { kind: 'advisor', sessionId: advisor.sessionId }
    if (typeof options.sessionId !== 'string' || options.sessionId === '') return null
    if (options.system !== undefined || options.toolHistory === undefined) return null
    return { kind: 'main', sessionId: options.sessionId }
  }

  /** 第一个真正的输出 token（正文 / 推理 / 工具调用都算）。 */
  function isFirstTokenChunk(chunk) {
    if (chunk === null || typeof chunk !== 'object') return false
    if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
      return typeof chunk.text === 'string' && chunk.text !== ''
    }
    if (chunk.type === 'tool-call-delta') {
      return (typeof chunk.argumentsDelta === 'string' && chunk.argumentsDelta !== '')
        || typeof chunk.name === 'string'
    }
    return false
  }

  function mergeUsage(current, next) {
    if (next === null || typeof next !== 'object') return current
    const base = current ?? {}
    const merged = { ...base }
    for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
      if (typeof next[key] === 'number' && Number.isFinite(next[key])) merged[key] = next[key]
    }
    return merged
  }

  // 日志 Tab 的模型用量：包住 llm/stream，按 chunk 时间算首 token和 tok/s，
  // 从 usage chunk 记 token；请求结构只摘要，不保存全文。
  ctx.effect(() => ctx.on('llm/stream', function (options, next) {
    const target = statsTargetOf(options)
    if (target === null) return next()
    const startedAt = Date.now()
    let firstTokenAt = 0
    let endedAt = startedAt
    let usage = null
    let error = null
    let structure = null
    try {
      structure = summarizeRequest(options, target.kind)
    } catch (failure) {
      log('llm stats structure failed', failure)
    }
    const stream = (async function* () {
      try {
        for await (const chunk of next()) {
          endedAt = Date.now()
          if (firstTokenAt === 0 && isFirstTokenChunk(chunk)) firstTokenAt = endedAt
          if (chunk !== null && chunk.type === 'usage' && chunk.usage !== undefined) usage = mergeUsage(usage, chunk.usage)
          if (chunk !== null && chunk.type === 'finish' && chunk.reason !== undefined) {
            const kind = chunk.reason && chunk.reason.kind
            if (kind === 'error' || kind === 'aborted') {
              const failure = chunk.reason.failure
              error = failure && typeof failure.message === 'string' ? failure.message : kind
            }
          }
          yield chunk
        }
      } catch (failure) {
        error = failure && typeof failure.message === 'string' ? failure.message : String(failure)
        throw failure
      } finally {
        try {
          llmStats.record({
            sessionId: target.sessionId,
            kind: target.kind,
            provider: typeof options.provider === 'string' ? options.provider : '',
            model: typeof options.model === 'string' ? options.model : '',
            startedAt,
            endedAt,
            firstTokenAt,
            usage,
            error,
            structure,
          })
        } catch (failure) {
          log('llm stats record failed', failure)
        }
      }
    })()
    return stream
  }), 'wdx-relief: model usage stats')

  /**
   * 把一次摘要结果记进「日志」：结论（写成了 / 跳过 / 模型失败）+ 模型 + 正文开头。
   * 面板上「摘要没出现」时，看这条就知道是没触发、还是触发后被跳过了。
   */
  function recordRecapTrace(source, sessionId, turn, result) {
    // 命中缓存的请求不是新的决策：同一轮已经有一条「完成」记录，结果也一样。
    // 页面刷新、插件热重载、开多个页面都会重新请求一次摘要；每次都记一条
    // 「命中缓存」只会把日志刷满，看起来像模型被反复调用（其实没有）。
    if (result && result.cached === true) return
    const disabled = Boolean(result && result.disabled)
    const skipped = result && typeof result.skipped === 'string' ? result.skipped : ''
    const degraded = Boolean(result && result.degraded)
    const summary = result && result.recap && typeof result.recap.summary === 'string' ? result.recap.summary : ''
    const details = [`来源 · ${source}`]
    if (disabled) details.push('语义摘要已关闭')
    if (skipped === 'min-turns') details.push('还没到最少轮次')
    else if (skipped === 'cooldown') details.push('冷却中，沿用上一条')
    if (degraded) details.push('模型不可用，已用本地兜底')
    recordTrace({
      kind: 'recap',
      // 模型失败退回本地拼接时，日志不能还显示「完成」；这是用户排查
      // 「为什么摘要像命令流水」的唯一入口。
      event: disabled || skipped !== '' ? 'skip' : (degraded ? 'error' : 'done'),
      sessionId,
      turn,
      text: summary === '' ? '这一轮没有写出摘要' : summary,
      detail: details.join(' · '),
      model: result && typeof result.model === 'string' ? result.model : '',
    })
  }

  // 客户端在 /progress 里带当前 UI 语言；Host 兜底记在页面隐藏之后，沿用
  // 这条会话最后一次看到的语言（没有就 zh），避免英文界面里混进中文摘要。
  const progressLangs = new Map()
  const progressWatch = createProgressWatch({
    history: recapHistory,
    config,
    log,
    trace: (item) => recordTrace({ ...item, kind: 'progress' }),
    langForSession: (sessionId) => progressLangs.get(sessionId) || 'zh',
  })

  const recapService = createRecapService({
    config,
    sessions: ctx.sessions,
    llm: () => ctx.get('llm'),
    modelForSession,
    history: recapHistory,
    log,
  })

  // 客户端只在「这个会话在前台、且刚好看到本轮结束」时请求摘要；切走、关掉面板
  // 或整页刷新都会漏掉这一轮。turn/end 时在 Host 侧补一条，快照在回调里同步拍下，
  // 避免下一轮已经开始后把两轮混在一起。若客户端也在同一刻请求，服务层缓存 /
  // inFlight 会合并成一次模型调用。
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    try {
      if (!event || event.type !== 'turn/end') return
      const sessionId = session && typeof session.id === 'string' ? session.id : ''
      if (sessionId === '') return
      // 一轮结束，顾问的守卫/关注点不再跨轮；顺手把 per-session 状态删掉，
      // 避免 advisorStates 随会话数一直长。
      advisorStates.delete(sessionId)
      if (readVolatile(config, 'recap') === false) return
      const header = session.header
      // 子会话的每一轮都补摘要只会刷屏，也不在用户看的会话列表里。
      if (header && header.origin === 'subagent') return
      let messages
      try {
        messages = session.deriveMessages()
      } catch (error) {
        // 一条会话的派生失败不能让整个 turn/end 监听器抛出去。
        log('[wdx-relief] host recap fallback derive failed', error)
        return
      }
      const eventTurn = event && event.data && Number.isInteger(event.data.turn) && event.data.turn >= 1 ? event.data.turn : 0
      // 上下文压缩后 deriveMessages 会变短，countUserTurns 会突然变小；优先用 turn/end
      // 事件自带的轮次，保证摘要和进度条目落在同一个轮次组里。
      const turn = eventTurn > 0 ? eventTurn : countUserTurns(messages)
      const recap = buildRecap(messages)
      if (turn < 1 || recap === null) return
      recapService.recapCaptured(sessionId, { turn, recap, turnSource: eventTurn > 0 ? 'event' : 'count' }).then((result) => {
        recordRecapTrace('Host 兜底（turn/end 快照）', sessionId, turn, result)
      }).catch((error) => {
        log('host recap fallback failed', error)
        recordTrace({
          kind: 'recap',
          event: 'error',
          sessionId,
          turn,
          text: 'Host 兜底摘要失败',
          detail: error && error.message ? String(error.message).slice(0, 300) : String(error),
        })
      })
    } catch (error) {
      log('host recap fallback failed', error)
    }
  }), 'wdx-relief: host recap fallback')

  // 插件可能在 turn 中途重载：第一次看到的不是 turn/start 时，从会话日志
  // 回放「最近一个 turn/start 到现在」，把观察状态补出来；只回放当前轮，
  // 避免把过去的 turn/end 也补写成新条目。
  const progressHydrated = new Set()
  const sameHostEvent = (left, right) => {
    if (!left || !right) return false
    if (typeof left.seq === 'number' && typeof right.seq === 'number') return left.seq === right.seq
    return left.type === right.type && Number(left.time) === Number(right.time)
  }
  const hydrateProgress = (session, event) => {
    if (typeof session.snapshotEvents !== 'function') return null
    let snapshot
    try {
      snapshot = session.snapshotEvents()
    } catch (error) {
      log('host progress hydrate snapshot failed', error)
      return null
    }
    if (!Array.isArray(snapshot) || snapshot.length === 0) return null
    let start = -1
    for (let index = snapshot.length - 1; index >= 0; index -= 1) {
      if (snapshot[index] && snapshot[index].type === 'turn/start') { start = index; break }
    }
    if (start === -1) return null
    let included = false
    for (let index = start; index < snapshot.length; index += 1) {
      const item = snapshot[index]
      if (item === null || typeof item !== 'object') continue
      if (sameHostEvent(item, event)) included = true
      progressWatch.observe(session, item)
    }
    return included
  }
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    const id = session && typeof session.id === 'string' ? session.id : ''
    let alreadyObserved = false
    if (id !== '' && !progressHydrated.has(id) && event && event.type !== 'turn/start') {
      const included = hydrateProgress(session, event)
      if (included !== null) {
        progressHydrated.add(id)
        // 快照已经包含当前事件时，回放里已经处理过它，不能再 observe 一次。
        alreadyObserved = included === true
      }
    }
    if (!alreadyObserved) progressWatch.observe(session, event)
    if (id !== '') progressHydrated.add(id)
  }), 'wdx-relief: host progress fallback')

  // 每 30 秒扫一次：只给「这一档有活动、客户端过了让出期还没写」的窗口补本地进度。
  ctx.effect(() => {
    const timer = setInterval(() => {
      try {
        progressWatch.sweep(Date.now())
      } catch (error) {
        log('host progress sweep failed', error)
      }
    }, WATCH_TICK_MS)
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearInterval(timer)
  }, 'wdx-relief: host progress ticker')

  const btwService = createBtwService({
    sessions: ctx.sessions,
    agents: () => ctx.get('agents'),
    llm: () => ctx.get('llm'),
    defaultSelection,
    log,
  })

  /**
   * 设置页用：把「摘要/进度到底用哪个模型」摊开，而不是让用户猜。
   * 返回模型目录（下拉选择用）、当前默认模型，以及按配置（或草稿）解析出的
   * 实际候选顺序（带来源：首选 / 备选 / 默认兜底）。
   */
  const readModelGroups = async () => {
    const llm = ctx.get('llm')
    if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return []
    let providers = []
    try {
      providers = llm.listProviders() ?? []
    } catch {
      return []
    }
    const groups = []
    for (const provider of providers) {
      const id = typeof provider === 'string'
        ? provider
        : (provider && typeof provider.id === 'string' ? provider.id : '')
      if (id === '') continue
      const name = provider && typeof provider === 'object'
        && typeof provider.name === 'string' && provider.name !== '' ? provider.name : id
      let models = []
      try {
        models = (await llm.listModels(id)) ?? []
      } catch {
        models = []
      }
      groups.push({
        id,
        name,
        models: models
          .filter((model) => model && typeof model.id === 'string' && model.id !== '')
          .map((model) => ({
            id: model.id,
            name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
          })),
      })
    }
    return groups
  }

  /** 顾问模型目录缓存：只用于把 provider/model 显示成人看的名字。 */
  let advisorCatalog = { at: 0, names: new Map() }
  const rememberAdvisorCatalog = (groups) => {
    const names = new Map()
    for (const group of groups ?? []) {
      for (const entry of group.models ?? []) names.set(`${group.id}\u0000${entry.id}`, entry.name)
    }
    advisorCatalog = { at: Date.now(), names }
  }
  const refreshAdvisorCatalog = async () => {
    try {
      rememberAdvisorCatalog(await readModelGroups())
    } catch (error) {
      advisorCatalog = { at: Date.now(), names: advisorCatalog.names }
      log('advisor catalog refresh failed', error)
    }
  }
  const advisorModelLabel = (provider, model) => advisorCatalog.names.get(`${provider}\u0000${model}`) || model
  /** 模型显示名（没有就空串）；审阅跳过判断要靠它识别被网关改写 id 的 DeepSeek。 */
  const advisorModelName = (provider, model) => advisorCatalog.names.get(`${provider}\u0000${model}`) || ''

  /**
   * 顾问模型路由：目录 + 当前选择 + 开关。
   *
   * 请求带 sessionId 时，`set` / `enable` / `reset` 只改这条会话的覆盖；
   * 不带 sessionId（还没打开会话 / 明确改默认）时才改 defaults 并同步插件 Config。
   * `set` 选空模型表示「不用顾问」，同时把这条会话的开关关掉。
   *
   * 目录按「主模型」过滤：和主模型相同的模型、以及主模型已经是 DeepSeek 时的
   * 其它 DeepSeek 模型都不列进候选——同一模型审阅同一模型没有新视角，只是多一次
   * 调用和等待。已选模型仍按完整目录解析（返回 selected），不会因为过滤而丢掉。
   * 主模型取这条会话当前的模型；没有会话时退回默认模型。
   */
  const advisorPayload = async (body, sessionId) => {
    const action = body && typeof body.action === 'string' ? body.action : 'catalog'
    const targetSession = typeof sessionId === 'string' ? sessionId : ''
    let persisted = true
    /**
     * 「恢复默认」只挂在模型选择上，所以这里只认**选择**覆盖；只有开关覆盖
     * 的会话不该在模型行出现恢复按钮——点了会连开关一起删掉，反而把顾问打开。
     */
    const overriddenOf = (id) => {
      if (id === '') return advisorPrefs.defaultsKnown()
      const entry = advisorPrefs.session(id)
      return entry !== null
        && (Object.prototype.hasOwnProperty.call(entry, 'provider') || Object.prototype.hasOwnProperty.call(entry, 'model'))
    }
    /** 思考强度有没有被显式覆盖；默认层看 defaults 是否设置过。 */
    const reasoningOverriddenOf = (id) => {
      if (id === '') return advisorPrefs.defaultsKnown() && advisorPrefs.defaults().reasoning !== ''
      const entry = advisorPrefs.session(id)
      return entry !== null && Object.prototype.hasOwnProperty.call(entry, 'reasoning')
    }
    if (action === 'set') {
      const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
      const model = typeof body.model === 'string' ? body.model.trim() : ''
      persisted = advisorPrefs.setSelection(targetSession, { provider, model }) && persisted
      // 「不用顾问」是一次明确的关闭，而不只是清空模型：否则设置页开关还显示开着。
      if (provider === '' || model === '') persisted = advisorPrefs.setEnabled(targetSession, false) && persisted
      clearAdvisorGuard(targetSession)
      // 只有默认层才同步 Config；会话选择写进 advisor.json 的会话条目。
      if (targetSession === '') {
        const next = advisorSettings('')
        await persistAdvisorConfig({ enabled: next.enabled, provider: next.provider, model: next.model, reasoning: next.reasoning })
      }
    } else if (action === 'enable') {
      if (typeof body.enabled === 'boolean') {
        // 默认层第一次开开关时，把当前从 Config 兜底出来的选择种进 defaults，
        // 否则 defaultsKnown=true 会挡住 Config 兜底，看起来像「开了开关但模型没了」。
        if (targetSession === '' && !advisorPrefs.selectionKnown()) {
          const current = advisorSettings('')
          if (current.provider !== '' && current.model !== '') {
            persisted = advisorPrefs.setSelection('', { provider: current.provider, model: current.model }) && persisted
          }
        }
        persisted = advisorPrefs.setEnabled(targetSession, body.enabled) && persisted
        clearAdvisorGuard(targetSession)
        if (targetSession === '') {
          const next = advisorSettings('')
          await persistAdvisorConfig({ enabled: next.enabled, provider: next.provider, model: next.model })
        }
      }
    } else if (action === 'set-reasoning') {
      // 思考强度单独一个动作：它不依赖模型选择，模型还没选时也应能先设好。
      const reasoning = typeof body.reasoning === 'string' ? body.reasoning.trim() : ''
      persisted = advisorPrefs.setReasoning(targetSession, reasoning) && persisted
      clearAdvisorGuard(targetSession)
      // 默认层同步 Config；会话层只写 advisor.json 的会话条目。
      if (targetSession === '') {
        const next = advisorSettings('')
        await persistAdvisorConfig({ reasoning: next.reasoning })
      }
    } else if (action === 'reset') {
      persisted = advisorPrefs.clear(targetSession) && persisted
      clearAdvisorGuard(targetSession)
      if (targetSession === '') {
        // 清空默认是明确写空串；不能回读 Config，否则会把刚清掉的值又写回去。
        await persistAdvisorConfig({ provider: '', model: '', reasoning: '' })
      }
    }
    const settings = advisorSettings(targetSession)
    if (action === 'status') {
      // 「日志」Tab 每 5 秒轮询一次，只需要开关/间隔/有没有选模型；
      // 不读模型目录，避免为一个状态行反复调用各 provider 的 listModels。
      const provider = settings.provider
      const model = settings.model
      // 状态行也要能说明「选了但和主模型相同」：否则芯片/日志显示开，实际一次都不审。
      const main = modelForSession(targetSession)
      const mainInfo = main
        ? { provider: main.provider, model: main.model, name: advisorModelName(main.provider, main.model) }
        : null
      const sameAsMain = provider !== '' && model !== ''
        && advisorMatchesMain({ provider, model, name: advisorModelName(provider, model) }, mainInfo)
      return {
        groups: [],
        selected: provider !== '' && model !== ''
          ? { provider, providerName: provider, model, name: advisorModelLabel(provider, model) || model, sameAsMain }
          : null,
        excluded: 0,
        main: main ? { provider: main.provider, model: main.model } : null,
        enabled: settings.enabled,
        mode: settings.mode,
        interval: settings.interval,
        reasoning: settings.reasoning,
        saved: provider !== '' && model !== '',
        overridden: overriddenOf(targetSession),
        reasoningOverridden: reasoningOverriddenOf(targetSession),
        persisted,
      }
    }
    const allGroups = await readModelGroups()
    rememberAdvisorCatalog(allGroups)
    const main = modelForSession(sessionId)
    // 主模型的显示名用来判断 DeepSeek 系（有些网关的模型 id 不带 deepseek）。
    // provider 偶尔和目录分组对不上，再按模型 id 兜底找一次名字。
    let mainName = main ? (advisorCatalog.names.get(`${main.provider}\u0000${main.model}`) || '') : ''
    if (main && mainName === '') {
      for (const group of allGroups) {
        const entry = group.models.find((item) => item.id === main.model)
        if (entry) { mainName = entry.name; break }
      }
    }
    const mainInfo = main ? { provider: main.provider, model: main.model, name: mainName } : null
    let excluded = 0
    const groups = allGroups
      .map((group) => ({
        ...group,
        models: group.models.filter((entry) => {
          if (!advisorMatchesMain({ provider: group.id, model: entry.id, name: entry.name }, mainInfo)) return true
          excluded += 1
          return false
        }),
      }))
      .filter((group) => group.models.length > 0)
    const provider = settings.provider
    const model = settings.model
    let selected = null
    if (provider !== '' && model !== '') {
      const group = allGroups.find((entry) => entry.id === provider)
      const match = group ? group.models.find((entry) => entry.id === model) : undefined
      selected = {
        provider,
        providerName: group ? group.name : provider,
        model,
        name: match ? match.name : model,
        sameAsMain: advisorMatchesMain({ provider, model, name: match ? match.name : '' }, mainInfo),
      }
    }
    return {
      groups,
      selected,
      excluded,
      main: main ? { provider: main.provider, model: main.model } : null,
      enabled: settings.enabled,
      mode: settings.mode,
      interval: settings.interval,
      reasoning: settings.reasoning,
      reasoningSupported: await advisorSupportedReasoning(settings.provider, settings.model),
      saved: provider !== '' && model !== '',
      overridden: overriddenOf(targetSession),
      reasoningOverridden: reasoningOverriddenOf(targetSession),
      persisted,
    }
  }

  // 每个会话的顾问步数：轮次换了就从头算；同一个 step 的重试不会重复审阅。
  // concerns 记「关注点指纹 → 出现次数」，guard 是第 N 次重复建议立起的
  // 重复调用守卫（只拦逐字重复的工具调用，见 tools/pre-execute）。
  const advisorStates = new Map()

  /** 改开关/换模型/恢复默认时，立刻放掉旧的重复调用守卫。 */
  const clearAdvisorGuard = (sessionId) => {
    // 默认层的开关/模型改动影响所有会话，不能只清 ''（那不是真实会话 key）。
    if (typeof sessionId !== 'string' || sessionId === '') {
      for (const state of advisorStates.values()) {
        state.guard = null
        state.concerns = new Map()
      }
      return
    }
    const state = advisorStates.get(sessionId)
    if (state === undefined) return
    state.guard = null
    state.concerns = new Map()
  }

  /** 工具调用签名：工具名 + 规范化参数。守卫只拦逐字重复，不做语义判断。 */
  const callSignature = (exec) => {
    const name = typeof exec.name === 'string' ? exec.name : ''
    let args = ''
    try {
      args = JSON.stringify(exec.arguments ?? null)
    } catch {
      args = String(exec.arguments ?? '')
    }
    return `${name}\u0000${args}`
  }

  /**
   * 守卫拦截：顾问第 ADVISOR_GUARD_REPEAT 次指出同一个关注点后立起。
   * 只拦这个会话里逐字重复的调用签名；新 turn、守卫到期或用户新输入
   * 都会让它失效。拦截理由就是顾问的建议原文，主模型能读到为什么。
   * 签名集合由 tools/post-execute 填：守卫立起之前执行过的调用才算「重复」。
   * 事件是全局派发的，必须按 `exec.agent.id` 找会话，不能拿别的会话的守卫去拦。
   */
  ctx.effect(() => ctx.on('tools/pre-execute', function advisorGuardPreExecute(exec, next) {
    try {
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const state = sessionId === '' ? undefined : advisorStates.get(sessionId)
      const guard = state && state.guard
      if (guard && guard.turn === state.turn) {
        // guard.currentStep 由每一步的 pre-step 更新；超过有效期就放行。
        if ((state.currentStep || 0) < guard.expiresAtStep && guard.signatures.has(callSignature(exec))) {
          return {
            kind: 'deny',
            reason: guard.advice,
          }
        }
      }
    } catch {
      /* degrade: fall through and let the call proceed */
    }
    return next()
  }), 'wdx-relief: advisor repeat-call guard')

  /** 记录实际执行过的调用签名，供守卫判断「逐字重复」；只记当前会话自己的。 */
  ctx.effect(() => ctx.on('tools/post-execute', function advisorGuardRecord(exec, result, next) {
    try {
      const sessionId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const state = sessionId === '' ? undefined : advisorStates.get(sessionId)
      if (state === undefined) return next()
      const signature = callSignature(exec)
      // 本 turn 执行过的签名先存一份：守卫立起时从这里 seed，才拦得住紧接着的第一次重复。
      if (!(state.executed instanceof Set)) state.executed = new Set()
      state.executed.add(signature)
      if (state.executed.size > 200) {
        const oldest = state.executed.values().next().value
        if (oldest !== undefined) state.executed.delete(oldest)
      }
      const guard = state.guard
      if (guard && guard.turn === state.turn) guard.signatures.add(signature)
    } catch {
      /* degrade: recording failure must not break the call */
    }
    return next()
  }), 'wdx-relief: advisor repeat-call record')

  /**
   * 定期审阅：在每次模型请求之前检查「自上一条审阅走够 N 步了吗」。
   * 到期就同步等顾问回答，再把建议作为 user/message 写进会话；
   * pre-step 之后才装配上下文，所以这一步的请求就能读到建议。
   *
   * 任何失败都不影响主流程：捕获、记日志、等下一个间隔再试。
   */
  ctx.effect(() => ctx.on('agent/pre-step', async function advisorPreStep(payload, next) {
    const decision = await next()
    try {
      const advisorSessionId = typeof payload.agent?.id === 'string'
        ? payload.agent.id
        : (typeof payload.agent?.session?.id === 'string' ? payload.agent.session.id : '')
      const settings = advisorSettings(advisorSessionId)
      // 新的用户/运行时输入：不管顾问此刻开没开，旧的关注点计数和守卫都该失效。
      // 之前这段放在 enabled 判断之后，关掉顾问后旧守卫会一直拦到 turn 结束。
      const knownState = advisorSessionId === '' ? undefined : advisorStates.get(advisorSessionId)
      // 守卫的过期时钟必须每一步都走，不能等「真正进入审阅」才更新：
      // 主模型切成和顾问相同后走的都是 sameAsMain 早退，守卫会永远停在
      // 立起它的那一步，逐字重复的调用被无限拦下去。
      const preStep = Number(payload.step)
      if (knownState && Number.isInteger(preStep)) knownState.currentStep = completedSteps(preStep)
      if (knownState && Array.isArray(payload.messages) && payload.messages.length > 0) {
        knownState.concerns = new Map()
        knownState.guard = null
        // 用户新输入是新的审阅边界（对齐 MiniMax stepsSinceReview）：
        // 下一次审阅从这条输入之后算间隔，而不是继承输入之前的步数。
        knownState.lastStep = Number.isInteger(preStep) ? completedSteps(preStep) : knownState.lastStep
      }
      if (!settings.enabled || !isProactiveAdvisorMode(settings.mode)) {
        if (knownState) knownState.guard = null
        return decision
      }
      if (settings.provider === '' || settings.model === '') {
        if (knownState) knownState.guard = null
        // 没选型号时每步都命不中；每 5 分钟最多留一条，够解释「为什么没审阅」。
        recordTraceThrottled(`advisor-no-model:${advisorSessionId}`, {
          kind: 'advisor',
          event: 'skip',
          sessionId: advisorSessionId,
          text: '顾问审阅没有触发：还没选顾问模型',
          detail: '在模型菜单或设置页的「顾问模型」里选一个',
        })
        return decision
      }
      if (!decision || decision.kind !== 'enter') return decision
      const agent = payload.agent
      const session = agent && agent.session
      const sessionId = typeof agent?.id === 'string'
        ? agent.id
        : (typeof session?.id === 'string' ? session.id : '')
      // 这一步有新的用户输入时，先把输入交出去；审阅推迟到下一步，
      // 免得建议插在用户刚说的话前面。新 turn 的第一条 pre-step 可能没有
      // 旧状态：先建一个把边界定在这条输入上的状态，下一步才不会从 0 数。
      if (Array.isArray(payload.messages) && payload.messages.length > 0) {
        const inputTurn = Number.isInteger(payload.turn) && payload.turn >= 1 ? payload.turn : 0
        if (advisorSessionId !== '' && inputTurn > 0 && Number.isInteger(preStep)) {
          let inputState = advisorStates.get(advisorSessionId)
          if (inputState === undefined || inputState.turn !== inputTurn) {
            inputState = {
              turn: inputTurn,
              lastStep: completedSteps(preStep),
              currentStep: completedSteps(preStep),
              reviewing: false,
              concerns: new Map(),
              guard: null,
              executed: new Set(),
            }
            advisorStates.set(advisorSessionId, inputState)
          } else {
            inputState.lastStep = completedSteps(preStep)
            inputState.currentStep = completedSteps(preStep)
          }
        }
        return decision
      }
      if (payload.signal && payload.signal.aborted) return decision
      if (!session || typeof session.append !== 'function') return decision
      if (sessionId === '') return decision
      const header = session.header
      if (header && header.origin === 'subagent') return decision
      const turn = Number.isInteger(payload.turn) && payload.turn >= 1 ? payload.turn : 0
      const step = Number.isInteger(payload.step) && payload.step >= 2 ? payload.step : 0
      if (turn === 0 || step === 0) return decision

      // 主模型和顾问是同一个（或同属 DeepSeek）时审阅没有新视角：不调模型，
      // 只留一条限流日志说明为什么跳过。换掉主模型后会自动恢复。
      const advisorSelection = {
        provider: settings.provider,
        model: settings.model,
        name: advisorModelName(settings.provider, settings.model),
      }
      const mainSelectionRaw = payload.modelSelection || null
      const mainSelection = mainSelectionRaw
        ? { ...mainSelectionRaw, name: advisorModelName(mainSelectionRaw.provider, mainSelectionRaw.model) }
        : null
      if (advisorMatchesMain(advisorSelection, mainSelection)) {
        const shown = mainSelectionRaw || {}
        recordTraceThrottled(`advisor-same-main:${sessionId}`, {
          kind: 'advisor',
          event: 'skip',
          sessionId,
          turn,
          step,
          text: '顾问和主模型是同一个模型，跳过审阅',
          detail: `主模型 ${shown.provider || '?'}/${shown.model || '?'} · 顾问 ${settings.provider}/${settings.model}；换一个别的模型再选`,
        })
        return decision
      }

      let state = advisorStates.get(sessionId)
      if (state === undefined || state.turn !== turn) {
        // 新 turn：关注点计数和守卫全部清零，用户的新输入就是新的开始。
        state = {
          turn,
          // 新 turn 的第一条 pre-step 如果已经带着用户输入，边界就是这条输入：
          // 不能从 0 开始数，否则会立刻审一次（MiniMax 从最近用户输入之后算）。
          lastStep: Array.isArray(payload.messages) && payload.messages.length > 0
            ? completedSteps(step)
            : 0,
          currentStep: 0,
          reviewing: false,
          concerns: new Map(),
          guard: null,
          executed: new Set(),
        }
        advisorStates.set(sessionId, state)
        recordTrace({
          kind: 'advisor',
          event: 'ready',
          sessionId,
          turn,
          step,
          text: `第 ${turn} 轮开始：主模型每走 ${settings.interval} 步审一次，这一步是第 ${step} 步`,
          detail: `首个审阅在第 ${settings.interval + 1} 步 · ${settings.provider}/${settings.model}`,
          model: advisorModelLabel(settings.provider, settings.model),
        })
      }
      // 守卫按「当前走到第几步」过期；只拿上次审阅的步数会让 interval > 10 时
      // 守卫一直拦到下一个审阅点（interval=1 时又只拦一步）。
      state.currentStep = completedSteps(step)
      if (state.reviewing) return decision
      // 已完成的 Goal 不再定期审阅（对齐 MiniMax 的 goalCompleted 跳过）。
      if (goalCompletedOf(agent)) return decision
      // 从对话历史数「上次审阅 / 最近用户输入 / 压缩点」之后的步数，
      // 对齐 MiniMax 的 stepsSinceReview：用户 steering、重启、压缩都不会丢计数。
      // 压缩点把之前的步数吞掉了，这一轮立刻审一次。
      const boundary = stepsSinceBoundary(session.deriveMessages())
      if (!boundary.compacted) state.compactionHandled = false
      if (boundary.compacted) state.lastStep = completedSteps(step)
      const gap = Math.max(0, completedSteps(step) - state.lastStep)
      // 历史边界（压缩/用户输入）优先；没有历史可数时退回绝对步数，
      // 这样重启、重放或测试里的空历史也能按间隔走。压缩只强制一次，
      // 被准入跳过后不能每一步都重试。
      const due = (boundary.compacted && state.compactionHandled !== true)
        || boundary.steps >= settings.interval
        || gap >= settings.interval
      // 没到期就直接放行，不写日志：这一步没有新信息（要等到第几步，
      // 上一次审阅时已经知道），每个间隔记一条只会把日志刷满。
      if (!due) return decision

      // 建议装不进主模型输入窗口时先不调顾问（对齐 MiniMax 的 admitted probe）。
      if (!(await advisorAdviceFits(session, mainSelectionRaw))) {
        state.lastStep = completedSteps(step)
        if (boundary.compacted) state.compactionHandled = true
        recordTrace({
          kind: 'advisor',
          event: 'skip',
          sessionId,
          turn,
          step,
          text: '顾问审阅跳过：建议装不进当前上下文',
          detail: '主模型输入窗口已接近上限；继续主模型自己的工作',
          model: advisorModelLabel(settings.provider, settings.model),
        })
        return decision
      }

      const steps = Math.max(1, boundary.steps, gap)
      state.reviewing = true
      // 先记账再调用：失败、超时或取消都不在每一步重试，等下一个间隔。
      state.lastStep = completedSteps(step)
      recordTrace({
        kind: 'advisor',
        event: 'start',
        sessionId,
        turn,
        step,
        text: '顾问审阅开始',
        detail: `距上次审阅 ${steps} 步`,
        model: advisorModelLabel(settings.provider, settings.model),
      })
      try {
        const result = await advisorReviewer.review({
          session,
          provider: settings.provider,
          model: settings.model,
          turn,
          step,
          steps,
          signal: payload.signal,
          reasoningEffort: settings.reasoning,
          mainProvider: mainSelectionRaw && mainSelectionRaw.provider,
          mainModel: mainSelectionRaw && mainSelectionRaw.model,
        })
        if (result.advice !== '') {
          const fingerprint = adviceFingerprint(result.advice)
          const count = fingerprint === '' ? 0 : (state.concerns.get(fingerprint) ?? 0) + 1
          if (fingerprint !== '') state.concerns.set(fingerprint, count)
          const repeat = count >= ADVISOR_GUARD_REPEAT
          const message = buildAdvisorContextMessage(result.advice, {
            zh: looksChinese(result.advice),
            repeat,
            count,
          })
          session.append('user/message', message, { surfaceOp: 'append' })
          // 第 N 次重复建议：立守卫，接下来 ADVISOR_GUARD_STEPS 步里
          // 逐字重复的调用会被 tools/pre-execute 拦下。
          if (repeat && fingerprint !== '') {
            state.guard = {
              fingerprint,
              advice: result.advice,
              turn,
              step: completedSteps(step),
              expiresAtStep: completedSteps(step) + ADVISOR_GUARD_STEPS,
              signatures: new Set(state.executed instanceof Set ? state.executed : []),
            }
          }
          recapHistory.append({
            sessionId,
            seq: session.seq,
            kind: 'advisor',
            turn,
            step: completedSteps(step),
            steps,
            provider: settings.provider,
            model: settings.model,
            modelName: advisorModelLabel(settings.provider, settings.model),
            summary: result.advice,
            at: Date.now(),
            durationMs: result.durationMs,
          })
          recordTrace({
            kind: 'advisor',
            event: 'done',
            sessionId,
            turn,
            step,
            text: result.advice,
            detail: [
              `距上次审阅 ${steps} 步`,
              `建议 ${result.advice.length} 字`,
              '已写进会话',
              result.reasoning && result.reasoning.downgraded
                ? `思考强度 ${result.reasoning.requested} 不被模型支持，已降到 ${result.reasoning.effective}`
                : `思考强度 ${result.reasoning ? result.reasoning.effective : settings.reasoning}`,
              advisorUsageDetail(result.usage),
            ].filter((part) => part !== '').join(' · '),
            model: advisorModelLabel(settings.provider, settings.model),
            durationMs: result.durationMs,
          })
          if (Date.now() - advisorCatalog.at > 300000) void refreshAdvisorCatalog()
        } else {
          recordTrace({
            kind: 'advisor',
            event: 'skip',
            noConcerns: true,
            sessionId,
            turn,
            step,
            text: '顾问审阅完成：没有意见（不写进会话，也不算一条审阅记录）',
            detail: `距上次审阅 ${steps} 步`,
            model: advisorModelLabel(settings.provider, settings.model),
            durationMs: result.durationMs,
          })
        }
      } catch (error) {
        const outcome = advisorOutcomeOf(error)
        if (outcome === 'steered') {
          recordTrace({
            kind: 'advisor',
            event: 'skip',
            outcome,
            sessionId,
            turn,
            step,
            text: '顾问审阅被打断：用户发来新消息',
            detail: advisorOutcomeText(outcome),
            model: advisorModelLabel(settings.provider, settings.model),
          })
        } else if (!(payload.signal && payload.signal.aborted)) {
          log('advisor review failed', error)
          recordTrace({
            kind: 'advisor',
            event: 'error',
            outcome,
            sessionId,
            turn,
            step,
            text: `顾问审阅失败（${outcome}，等下一个间隔再试）`,
            detail: [
              error && typeof error.code === 'string' ? error.code : '',
              advisorOutcomeText(outcome),
            ].filter((part) => part !== '').join(' · '),
            model: advisorModelLabel(settings.provider, settings.model),
          })
        }
      } finally {
        state.reviewing = false
      }
    } catch (error) {
      log('advisor review failed', error)
    }
    return decision
  }), 'wdx-relief: advisor periodic review')

  /** 最后一条助手消息是不是这一轮的最终回复（没有工具调用就是）。 */
  const finalReplyOf = (messages) => {
    const list = Array.isArray(messages) ? messages : []
    let index = -1
    for (let at = list.length - 1; at >= 0; at -= 1) {
      if (list[at] && list[at].role === 'assistant') { index = at; break }
    }
    if (index < 0) return null
    const assistant = list[index]
    const calls = Array.isArray(assistant.content)
      && assistant.content.some((block) => block && block.type === 'tool-call')
    if (calls) return null
    let previousUser = null
    for (let at = index - 1; at >= 0; at -= 1) {
      if (list[at] && list[at].role === 'user') { previousUser = list[at]; break }
    }
    return { assistant, previousUser }
  }

  /** 这条最终回复是不是就在回答一次「交付前审阅」——是的话不再审，免得循环。 */
  const answersFinalAdvisorReview = (message) => {
    const source = message && typeof message.source === 'object' ? message.source : null
    if (!source || source.kind !== 'runtime-context') return false
    return source.summary === '顾问交付前审阅' || source.summary === 'Advisor final review'
  }

  /**
   * 交付前审阅：对齐 MiniMax 的 final review。轮次本可以结束（模型不再调工具、
   * 也没有新的用户输入）时，如果这一轮还有顾问没看过的步数/最终回复，就让顾问
   * 再看一次；有建议就 `agent.steer()` 一条运行时消息，轮次继续，主模型重写
   * 最终回复。直接回答这条建议的回复不再触发（和 MiniMax 的 no-step-between 一致）。
   */
  ctx.effect(() => ctx.on('agent/turn-stopping', async function advisorFinalReview(payload) {
    try {
      const agent = payload && payload.agent
      const session = agent && agent.session
      const sessionId = typeof agent?.id === 'string'
        ? agent.id
        : (typeof session?.id === 'string' ? session.id : '')
      if (sessionId === '' || !session || typeof session.deriveMessages !== 'function') return
      if (payload.signal && payload.signal.aborted) return
      const header = session.header
      if (header && header.origin === 'subagent') return
      const settings = advisorSettings(sessionId)
      if (!settings.enabled || !isProactiveAdvisorMode(settings.mode)) return
      if (settings.provider === '' || settings.model === '') return
      const turn = Number.isInteger(payload.turn) && payload.turn >= 1 ? payload.turn : 0
      if (turn === 0) return
      const reply = finalReplyOf(session.deriveMessages())
      if (reply === null) return
      if (answersFinalAdvisorReview(reply.previousUser)) return
      const main = agent.model && typeof agent.model.current === 'function' ? agent.model.current() : null
      if (main && advisorMatchesMain(
        { provider: settings.provider, model: settings.model, name: advisorModelName(settings.provider, settings.model) },
        { provider: main.provider, model: main.model, name: advisorModelName(main.provider, main.model) },
      )) return

      let state = advisorStates.get(sessionId)
      if (state === undefined || state.turn !== turn) {
        state = {
          turn,
          lastStep: 0,
          currentStep: 0,
          reviewing: false,
          finalReviewing: false,
          concerns: new Map(),
          guard: null,
          executed: new Set(),
        }
        advisorStates.set(sessionId, state)
      }
      if (state.finalReviewing) return
      // 已接受完成的 Goal 不再做交付前审阅（对齐 MiniMax 的 finalReviewSteps）。
      if (goalCompletedOf(agent)) return
      // 和 MiniMax 的 finalReviewSteps 一样：从最终回复之前的历史数，
      // 至少一步实际工作、或刚发生过压缩，才值得再审一次；一问一答不审，
      // 直接回答交付前建议也不审（那一步的边界就是建议本身）。
      const history = session.deriveMessages()
      // 不能用对象引用找最终回复：deriveMessages() 可能返回投影后的新对象。
      // 最后一个 assistant 消息就是这次 turn-stopping 的最终回复。
      let replyIndex = -1
      for (let index = history.length - 1; index >= 0; index -= 1) {
        if (history[index] && history[index].role === 'assistant') { replyIndex = index; break }
      }
      const beforeReply = replyIndex >= 0 ? history.slice(0, replyIndex) : history
      const boundary = stepsSinceBoundary(beforeReply)
      if (boundary.steps < 1 && boundary.compacted !== true) return
      const completed = Number.isInteger(state.currentStep) ? state.currentStep + 1 : Math.max(1, boundary.steps)
      const steps = Math.max(1, boundary.steps)
      if (!(await advisorAdviceFits(session, main))) {
        recordTrace({
          kind: 'advisor',
          event: 'skip',
          final: true,
          sessionId,
          turn,
          step: completed,
          text: '交付前审阅跳过：建议装不进当前上下文',
          detail: '主模型输入窗口已接近上限；轮次照常结束',
          model: advisorModelLabel(settings.provider, settings.model),
        })
        return
      }
      state.finalReviewing = true
      recordTrace({
        kind: 'advisor',
        event: 'start',
        final: true,
        sessionId,
        turn,
        step: completed,
        text: '交付前审阅开始',
        detail: `距上次审阅 ${steps} 步`,
        model: advisorModelLabel(settings.provider, settings.model),
      })
      try {
        const result = await advisorReviewer.review({
          session,
          provider: settings.provider,
          model: settings.model,
          turn,
          step: completed,
          steps,
          kind: 'final',
          signal: payload.signal,
          reasoningEffort: settings.reasoning,
          mainProvider: main && main.provider,
          mainModel: main && main.model,
        })
        if (result.advice !== '') {
          const message = buildAdvisorContextMessage(result.advice, {
            zh: looksChinese(result.advice),
            final: true,
          })
          if (typeof agent.steer === 'function') agent.steer(message)
          else session.append('user/message', message, { surfaceOp: 'append' })
          recapHistory.append({
            sessionId,
            seq: session.seq,
            kind: 'advisor',
            final: true,
            turn,
            step: completed,
            steps,
            provider: settings.provider,
            model: settings.model,
            modelName: advisorModelLabel(settings.provider, settings.model),
            summary: result.advice,
            at: Date.now(),
            durationMs: result.durationMs,
          })
          recordTrace({
            kind: 'advisor',
            event: 'done',
            sessionId,
            turn,
            step: completed,
            final: true,
            text: result.advice,
            detail: [
              '交付前审阅',
              `距上次审阅 ${steps} 步`,
              `建议 ${result.advice.length} 字`,
              typeof agent.steer === 'function' ? '已 steer，轮次继续' : '已写进会话',
              result.reasoning && result.reasoning.downgraded
                ? `思考强度 ${result.reasoning.requested} 不被模型支持，已降到 ${result.reasoning.effective}`
                : `思考强度 ${result.reasoning ? result.reasoning.effective : settings.reasoning}`,
              advisorUsageDetail(result.usage),
            ].filter((part) => part !== '').join(' · '),
            model: advisorModelLabel(settings.provider, settings.model),
            durationMs: result.durationMs,
          })
        } else {
          recordTrace({
            kind: 'advisor',
            event: 'skip',
            noConcerns: true,
            final: true,
            sessionId,
            turn,
            step: completed,
            text: '交付前审阅完成：没有意见（不写进会话）',
            detail: `距上次审阅 ${steps} 步`,
            model: advisorModelLabel(settings.provider, settings.model),
            durationMs: result.durationMs,
          })
        }
      } catch (error) {
        const outcome = advisorOutcomeOf(error)
        if (outcome === 'steered') {
          recordTrace({
            kind: 'advisor',
            event: 'skip',
            outcome,
            final: true,
            sessionId,
            turn,
            step: completed,
            text: '交付前审阅被打断：用户发来新消息',
            detail: advisorOutcomeText(outcome),
            model: advisorModelLabel(settings.provider, settings.model),
          })
        } else if (!(payload.signal && payload.signal.aborted)) {
          log('advisor final review failed', error)
          recordTrace({
            kind: 'advisor',
            event: 'error',
            outcome,
            final: true,
            sessionId,
            turn,
            step: completed,
            text: `交付前审阅失败（${outcome}，轮次照常结束）`,
            detail: [
              error && typeof error.code === 'string' ? error.code : '',
              advisorOutcomeText(outcome),
            ].filter((part) => part !== '').join(' · '),
            model: advisorModelLabel(settings.provider, settings.model),
          })
        }
      } finally {
        state.finalReviewing = false
      }
    } catch (error) {
      log('advisor final review failed', error)
    }
  }), 'wdx-relief: advisor final review')

  ctx.inject(['systemPrompt'], (scope) => {
    scope.systemPrompt.section({
      name: 'wdx-relief:reply-style',
      order: STYLE_SECTION_ORDER,
      interpolate: false,
      text: () => buildStylePrompt(config),
    })
    scope.systemPrompt.section({
      name: 'wdx-relief:potato-sister',
      order: POTATO_SISTER_SECTION_ORDER,
      interpolate: false,
      text: () => buildPotatoSisterPrompt(config),
    })
    console.log('[wdx-relief] 回复风格 / 土豆姐模式 prompt section 已注册')
  })

  // 本插件有自己的配置页（plugins.bundle.config）；关掉 Settings 的 schema 自动页，
  // 避免同一份配置在「设置 → 内置插件」里再出现一张表单。
  ctx.inject(['settings'], (scope) => {
    if (!scope.settings || typeof scope.settings.configure !== 'function') return
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber), 'wdx-relief: settings auto page')
  })

  ctx.effect(() => {
    const disposePredict = ctx.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal) => prediction.predict(sessionId, signal)),
    })
    const disposeRecap = ctx.connection.fetch.register({
      path: RECAP_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, async (sessionId, signal, body) => {
        const requestedTurn = Number(body && body.turn)
        try {
          const result = await recapService.recap(sessionId, signal, body.turn)
          recordRecapTrace('客户端请求', sessionId, Number(result && result.turn) || (Number.isInteger(requestedTurn) ? requestedTurn : 0), result)
          return result
        } catch (error) {
          recordTrace({
            kind: 'recap',
            event: 'error',
            sessionId,
            turn: Number.isInteger(requestedTurn) ? requestedTurn : 0,
            text: '摘要请求失败',
            detail: error && error.message ? String(error.message).slice(0, 300) : String(error),
          })
          throw error
        }
      }),
    })
    const disposeRecaps = ctx.connection.fetch.register({
      path: RECAPS_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => {
        if (typeof sessionId !== 'string' || sessionId === '') {
          const error = new Error('sessionId is required')
          error.code = 'invalid-params'
          throw error
        }
        return { items: recapHistory.list(sessionId) }
      }),
    })
    const disposeProgress = ctx.connection.fetch.register({
      path: PROGRESS_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, async (sessionId, signal, body) => {
        if (typeof sessionId !== 'string' || sessionId === '') {
          const error = new Error('sessionId is required')
          error.code = 'invalid-params'
          throw error
        }
        const session = ctx.sessions.get(sessionId)
        if (session === undefined) {
          const error = new Error(`session "${sessionId}" is unavailable`)
          error.code = 'not-found'
          throw error
        }
        const entry = body && typeof body.entry === 'object' && body.entry !== null ? body.entry : body
        progressLangs.set(sessionId, entry.lang === 'en' ? 'en' : 'zh')
        const requestedTurn = Number(entry.turn)
        const bucket = Number(entry.bucket)
        const summary = typeof entry.summary === 'string' ? entry.summary.slice(0, 500) : ''
        if (!Number.isInteger(requestedTurn) || requestedTurn < 1 || !Number.isInteger(bucket) || bucket < 1 || summary.trim() === '') {
          const error = new Error('turn, bucket and summary are required')
          error.code = 'invalid-params'
          throw error
        }
        const anchor = Number(entry.anchor) || 0
        const jobId = typeof entry.jobId === 'string' ? entry.jobId.slice(0, 80) : ''
        const jobName = typeof entry.jobName === 'string' ? entry.jobName.slice(0, 120) : ''
        // 同一个后台任务的进度都落在它启动的那一轮：客户端每次可能处在不同轮次，
        // 历史里按任务起点（anchor）找到最早的轮次并沿用；旧条目也一并收拢，
        // 免得同一个任务在回顾里被拆到好几个轮次组。
        let turn = requestedTurn
        if (jobId !== '') {
          const priorTurn = recapHistory.jobTurnFor(sessionId, anchor, jobId)
          if (priorTurn > 0) turn = priorTurn
          if (entry.digest && typeof entry.digest === 'object') {
            // 任务起点那一轮的摘要里存了真实的用户目标和最后回复；优先用它，
            // 比「最早一条任务进度的 jobGoal」可靠（后者可能是任务启动后才写的）。
            const originUser = recapHistory.turnUserFor(sessionId, turn)
            const originReply = recapHistory.turnReplyFor(sessionId, turn)
            if (originUser !== '') entry.digest.goal = originUser
            else {
              const originGoal = recapHistory.jobGoalFor(sessionId, anchor)
              if (originGoal !== '') entry.digest.goal = originGoal
            }
            if (originReply !== '') entry.digest.turnReply = originReply
          }
        }
        // 页面刷新后客户端可能重发同一档；历史里已有就不再调一次模型。
        // 例外：这一档只有 Host 的本地兜底摘要，而客户端带了 digest 可以生成模型版本；
        // 放行一次，让 recapHistory 用模型版本替换它（turn 刚好卡在档尾结束时常见）。
        // 页面刷新后 turn/start 可能已滚出事件窗口，客户端算出的 anchor 会偏移；
        // 同一轮的同一档不能因为 anchor 不同就重复写。后台任务按 jobId 分辨，
        // 非任务进度按 (turn, bucket) 分辨。
        const duplicate = recapHistory.list(sessionId).find((item) => item.kind === 'progress'
          && item.turn === turn
          && item.bucket === bucket
          && (jobId !== '' ? item.jobId === jobId : (item.jobId || '') === ''))
        const canUpgradeHostLocal = duplicate !== undefined
          && duplicate.host === true
          && duplicate.generated !== true
          && (duplicate.anchor || 0) === anchor
          && entry.digest !== null && typeof entry.digest === 'object'
        if (duplicate !== undefined && !canUpgradeHostLocal) {
          recordTrace({
            kind: 'progress',
            event: 'skip',
            sessionId,
            turn,
            step: Number(entry.steps) || 0,
            text: '这一档已经有记录，不再重复写',
            detail: `客户端请求 · 第 ${bucket} 档`,
          })
          return { appended: false }
        }
        // 记录时间按「收到这一档的时刻」算。模型生成可能慢几十秒，用生成完成时间
        // 会让面板上的两条进度看起来更挤，也会让组头「用时」偏长。
        const capturedAt = Date.now()
        // 新客户端会带一段「这 10 分钟的思考/动作」；有 digest 时让 Host 用便宜模型
        // 写成叙述性进展。模型不可用或摘要功能关闭时保留客户端兜底文案。
        const generated = entry.digest && typeof entry.digest === 'object'
          ? await recapService.summarizeProgress(sessionId, entry, request.signal).catch(() => null)
          : null
        const finalSummary = generated !== null ? generated.summary : summary
        const appended = recapHistory.append({
          sessionId,
          seq: session.seq,
          kind: 'progress',
          turn,
          bucket,
          anchor,
          jobId,
          jobName,
          jobGoal: entry.digest && typeof entry.digest.goal === 'string' ? entry.digest.goal.slice(0, 200) : '',
          status: entry.status === 'running' ? 'running' : 'stalled',
          summary: finalSummary,
          activity: typeof entry.activity === 'string' ? entry.activity.slice(0, 300) : '',
          elapsedMs: Number(entry.elapsedMs) || 0,
          silenceMs: Number(entry.silenceMs) || 0,
          steps: Number(entry.steps) || 0,
          windowMs: Number(entry.windowMs) || 0,
          windowFromMs: Number(entry.windowFromMs) || 0,
          windowToMs: Number(entry.windowToMs) || 0,
          turnStartedAt: Number(entry.turnStartedAt) || 0,
          generated: generated !== null,
          at: capturedAt,
        })
        recordTrace({
          kind: 'progress',
          event: appended ? 'done' : 'error',
          sessionId,
          turn,
          step: Number(entry.steps) || 0,
          text: finalSummary,
          detail: [
            '客户端请求',
            `第 ${bucket} 档`,
            generated !== null ? '模型改写' : '用客户端兜底文案',
            jobName !== '' ? `后台任务 · ${jobName}` : '',
            appended ? '' : '历史写盘失败（重启/权限？）',
          ].filter((part) => part !== '').join(' · '),
          model: generated !== null && typeof generated.model === 'string' ? generated.model : '',
        })
        return appended ? { appended: true } : { appended: false, reason: 'write-failed' }
      }),
    })
    const disposeBtw = ctx.connection.fetch.register({
      path: BTW_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => btwService.ask(sessionId, body.question, signal, { provider: body.provider, model: body.model })),
    })
    const disposeAdvisor = ctx.connection.fetch.register({
      path: ADVISOR_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => advisorPayload(body, sessionId)),
    })
    // 「日志」Tab：摘要 / 进度 / 顾问审阅每次触发、跳过、失败都在这里读得到。
    // clear 只清这一份内存记录，不动 recaps.json 里的历史。
    const disposeTrace = ctx.connection.fetch.register({
      path: TRACE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => {
        const clear = body && body.clear === true
        if (clear) {
          // 只在有会话时清这个会话的记录；空 sessionId 不能变成「清空全部会话」。
          if (typeof sessionId !== 'string' || sessionId === '') {
            const error = new Error('sessionId is required to clear the log')
            error.code = 'invalid-params'
            throw error
          }
          const removed = trace.clear({ sessionId })
          return { items: [], removed }
        }
        const limit = Number(body && body.limit)
        return {
          items: trace.list({
            sessionId: typeof sessionId === 'string' && sessionId !== '' ? sessionId : '',
            limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : undefined,
          }),
          total: trace.size(),
          stats: llmStats.snapshot(sessionId),
        }
      }),
    })
    return () => {
      void disposePredict()
      void disposeRecap()
      void disposeRecaps()
      void disposeProgress()
      void disposeBtw()
      void disposeAdvisor()
      void disposeTrace()
    }
  }, 'wdx-relief: prediction, recap, progress, btw and advisor routes')
  console.log(`[wdx-relief] 路由已注册：${ROUTE_PATH}、${RECAP_PATH}、${RECAPS_PATH}、${PROGRESS_PATH}、${BTW_PATH}、${ADVISOR_PATH}、${TRACE_PATH}`)
}
