/**
 * dsh-wdx-relief — Host 入口。
 *
 * 七件事：
 * 1. 注册认证路由 `POST /api/wdx-relief/predict`，按会话日志生成「下一句输入」；
 * 2. 注册认证路由 `POST /api/wdx-relief/recap`，按最近一轮生成「现在到哪」；
 * 3. 注册认证路由 `POST /api/wdx-relief/recaps` 读取某会话生成过的回顾历史；
 *    `POST /api/wdx-relief/progress` 生成并追加一条按时间窗的进度摘要（和摘要共用一份历史）；
 * 4. 注册认证路由 `POST /api/wdx-relief/btw`，回答右侧面板里的旁问；
 * 5. 把所有设置暴露成 volatile Config，供设置页读写并即时生效；
 * 6. 注册 `wdx-relief:reply-style` system prompt section，把回复风格编译成短指令；
 * 7. 挂载工具调用泄漏守卫：调用被写成正文、turn 静默结束时当场检测并在同一轮内纠正重发。
 *
 * 预测、回顾、进度摘要和旁问都走 ctx.llm，不写 session log、不触发 agent loop；
 * 回顾的模型调用直接从服务流式读取，不 append 消息、不注入上下文，
 * 因此输入框上方那一行永远不会进入模型上下文。
 */
import Schema from '@deepseek-ai/schemastery'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createBtwService } from './src/btw.js'
import { createModelLockStore, lockSelection, normalizeProjectPath, sameRoute } from './src/modelLock.js'
import { createPredictionService } from './src/prediction.js'
import { buildRecap, countUserTurns, createRecapService, resolveModelCandidates } from './src/recap.js'
import { createRecapHistory } from './src/recapHistory.js'
import { createProgressWatch, WATCH_TICK_MS } from './src/progressWatch.js'
import { createRecapPrefs } from './src/recapPrefs.js'
import { installToolCallRepair } from './src/toolCallRepair.js'
import { STYLE_VALUES, VERBOSITY_VALUES, buildStylePrompt } from './src/style.js'

export const name = 'wdx-relief'

/** connection 提供认证 fetch 路由；sessions 读取会话日志；agents 由旁问惰性读取当前会话模型；tools 提供执行前/后接缝。 */
export const inject = ['connection', 'sessions', 'tools']

export const ROUTE_PATH = '/api/wdx-relief/predict'
export const RECAP_PATH = '/api/wdx-relief/recap'
export const RECAPS_PATH = '/api/wdx-relief/recaps'
export const PROGRESS_PATH = '/api/wdx-relief/progress'
export const BTW_PATH = '/api/wdx-relief/btw'
export const MODEL_LOCK_PATH = '/api/wdx-relief/model-lock'
export const RECAP_MODELS_PATH = '/api/wdx-relief/recap-models'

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
  pendingTurns: Schema.number()
    .default(3)
    .volatile()
    .description('「会话回顾」里把最近几轮标成待跟进（1–20，默认 3）'),
  recapModel: Schema.string()
    .default('')
    .volatile()
    .description('摘要与进度的模型（provider/model），设置页用下拉选择。留空时取模型目录第一个；失败时按备选链再试，最后退回本地摘要，不自动换模型'),
  recapModelChain: Schema.string()
    .default('')
    .volatile()
    .description('摘要模型链（可选）：首选失败时按顺序再试这些 provider/model'),
  modelLock: Schema.boolean()
    .default(true)
    .volatile()
    .description('项目模型锁：锁定的项目里，主会话和摘要/进度/预测/旁问都只用锁定的模型，切换模型会被拒绝'),
  modelLockTag: Schema.string()
    .default('LOCAL')
    .volatile()
    .description('锁定项目在侧边栏、标题和模型菜单里显示的标签文字，例如 LOCAL / PRIVATE / 本地'),
  defaultTab: Schema.union(['untouched', 'recaps', 'btw'])
    .default('recaps')
    .volatile()
    .description('右侧 WDX Relief 面板第一次打开时默认显示哪个 Tab：会话回顾 / 旁问'),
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

/**
 * 防止 HMR / 重载时把 selectModel / create 守卫一层层套下去：
 * 第一次包装时记住 Host 的原始方法，之后每次 apply 换掉上一层的包装。
 */
const MODEL_LOCK_ORIGINALS = Symbol.for('dsh-wdx-relief.modelLockOriginals')

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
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
  const modelLocks = createModelLockStore({
    file: join(dshHome, 'wdx-relief', 'model-locks.json'),
    log,
  })

  /** 项目模型锁总开关：关掉后不再强制、也不再拒绝切换，锁本身保留。 */
  const modelLockEnabled = () => readVolatile(config, 'modelLock') !== false

  /** 锁标签文字；空值退回 LOCAL，最长 12 个字符。 */
  const modelLockTag = () => {
    const value = readVolatile(config, 'modelLockTag')
    const tag = typeof value === 'string' ? value.trim() : ''
    return tag === '' ? 'LOCAL' : tag.slice(0, 12)
  }

  /**
   * 会话落在哪些目录：原始项目目录（header.cwd）+ 当前工作目录。
   * 前者决定「项目」，后者兜住 cd 进锁定目录才开始的会话。
   */
  const sessionProjectPaths = (session) => {
    const paths = []
    try {
      const cwd = session && session.header ? session.header.cwd : undefined
      if (typeof cwd === 'string' && cwd !== '') paths.push(cwd)
    } catch {
      /* 头部读不到就只看工作目录 */
    }
    try {
      const workingDirectory = ctx.get('workingDirectory')
      const cwd = typeof workingDirectory?.get === 'function' ? workingDirectory.get(session) : undefined
      if (typeof cwd === 'string' && cwd !== '') paths.push(cwd)
    } catch {
      /* 工作目录服务可能未挂载 */
    }
    return paths
  }

  /** 会话命中的锁（含展示字段），没有就是 null。 */
  const lockEntryFor = (session) => {
    if (!modelLockEnabled() || session === undefined || session === null) return null
    return modelLocks.lockForPaths(sessionProjectPaths(session))
  }

  /** 会话应使用的锁定模型选择；没锁返回 null。 */
  const lockedSelectionFor = (session) => lockSelection(lockEntryFor(session))

  /** 给摘要/预测/旁问用：按 sessionId 查锁，锁定后只允许这条模型路由。 */
  const selectionLock = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId === '') return null
    try {
      return lockedSelectionFor(ctx.sessions.get(sessionId))
    } catch {
      return null
    }
  }

  const prediction = createPredictionService({
    config,
    sessions: ctx.sessions,
    llm: () => ctx.get('llm'),
    defaultSelection,
    selectionLock,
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

  const recapPrefs = createRecapPrefs({
    file: join(dshHome, 'wdx-relief', 'recap-model.json'),
    log,
  })

  /**
   * 摘要/进度实际用的模型配置：本地偏好优先，没写过才退回插件 Config。
   * 返回 { preferred, chain, source }，source 只用于展示。
   */
  const recapModelSettings = () => {
    const local = recapPrefs.get()
    if (local !== null) {
      return {
        preferred: local.model,
        chain: local.chain,
        source: 'local',
      }
    }
    return {
      preferred: String(readVolatile(config, 'recapModel') ?? '').trim(),
      chain: String(readVolatile(config, 'recapModelChain') ?? '').trim(),
      source: 'config',
    }
  }

  // 页面不在前台（窗口被遮挡、App Nap、整页关掉）时客户端发不出 /progress，
  // 那一整段时间在「会话回顾」里就是空白。这里让 Host 自己看会话事件补一条本地进度：
  // 客户端先写、Host 晚 2 分钟才补，去重键和路由完全一致。
  const progressWatch = createProgressWatch({ history: recapHistory, config, log })

  const recapService = createRecapService({
    config,
    sessions: ctx.sessions,
    llm: () => ctx.get('llm'),
    defaultSelection,
    selectionLock,
    modelSettings: recapModelSettings,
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
      if (readVolatile(config, 'recap') === false) return
      const sessionId = session && typeof session.id === 'string' ? session.id : ''
      if (sessionId === '') return
      const header = session.header
      // 子会话的每一轮都补摘要只会刷屏，也不在用户看的会话列表里。
      if (header && header.origin === 'subagent') return
      const messages = session.deriveMessages()
      const eventTurn = event && event.data && Number.isInteger(event.data.turn) && event.data.turn >= 1 ? event.data.turn : 0
      // 上下文压缩后 deriveMessages 会变短，countUserTurns 会突然变小；优先用 turn/end
      // 事件自带的轮次，保证摘要和进度条目落在同一个轮次组里。
      const turn = eventTurn > 0 ? eventTurn : countUserTurns(messages)
      const recap = buildRecap(messages)
      if (turn < 1 || recap === null) return
      recapService.recapCaptured(sessionId, { turn, recap }).catch((error) => {
        log('host recap fallback failed', error)
      })
    } catch (error) {
      log('host recap fallback failed', error)
    }
  }), 'wdx-relief: host recap fallback')

  // 进度兜底的原始输入：会话事件已经是 Host 侧现成的，不需要客户端在场。
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    progressWatch.observe(session, event)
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
    selectionLock,
    log,
  })

  /** 锁定项目的模型切换拒绝：结构上就是 RemoteError，网关原样带回 code。 */
  const lockRejection = (entry) => {
    const error = new Error(`本项目已锁定到 ${entry.provider}/${entry.model}，不能切换模型；先解除项目模型锁再选。`)
    error.name = 'RemoteError'
    error.code = 'session/model-locked'
    error.details = {}
    // @deepseek-ai/dsh-typert-protocol 的 remoteErrorOf 只认这个结构标记，不走 instanceof。
    error.isDSHRemoteError = true
    return error
  }

  /**
   * 让会话的选择回到锁定的模型。
   * 在 agent/created 里同步调用（首轮请求之前）；事件监听里异步排队，
   * 因为 Session 的 append 在发布边界内重入会直接拒绝。
   */
  const forceLockedSelection = (session, knownAgent) => {
    try {
      const entry = lockEntryFor(session)
      if (entry === null) return null
      const selection = lockSelection(entry)
      const agent = knownAgent ?? ctx.get('agents')?.get?.(session.id)
      if (!agent || !agent.model || typeof agent.model.select !== 'function') return selection
      const current = typeof agent.model.current === 'function' ? agent.model.current() : undefined
      const effortPinned = entry.reasoningEffort !== undefined
      const effortMatches = !effortPinned || (current && current.reasoningEffort === entry.reasoningEffort)
      if (current === undefined || !sameRoute(current, selection) || !effortMatches) {
        agent.model.select(selection)
        log(`model lock applied: ${session.id} → ${entry.provider}/${entry.model}`)
      }
      return selection
    } catch (error) {
      log('model lock enforcement failed', error)
      return null
    }
  }

  /**
   * 按 sessionId 找到活着的会话并回到锁定模型。
   * 客户端点「新对话」时，Host 可能直接复用工作区里已经活着的空白会话
   * （SessionCommandController.claim → reuseLive），这条路径不触发 agent/created，
   * 创建时的纠正不会跑；不补这一下，空白会话会继续跟着别处改过的全局默认模型。
   */
  const forceLockedSelectionById = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId === '') return null
    try {
      const session = ctx.sessions.get(sessionId)
      if (session === undefined || session === null) return null
      return forceLockedSelection(session)
    } catch (error) {
      log('model lock enforcement failed', error)
      return null
    }
  }

  /** 事件里的纠正排队执行；同一 tick 多次触发也只会各排一次，收敛很快。 */
  const scheduleLockedSelection = (session) => {
    try {
      if (lockEntryFor(session) === null) return
      queueMicrotask(() => {
        try {
          forceLockedSelection(session)
        } catch (error) {
          log('model lock enforcement failed', error)
        }
      })
    } catch (error) {
      log('model lock enforcement failed', error)
    }
  }

  ctx.effect(() => {
    const disposeCreated = ctx.on('agent/created', (payload) => {
      const agent = payload && payload.agent ? payload.agent : null
      if (agent === null || agent.session === null || agent.session === undefined) return
      forceLockedSelection(agent.session, agent)
    }, { global: true })

    const disposeEvents = ctx.on('session/event', (session, event) => {
      try {
        if (!modelLockEnabled() || !event) return
        // turn/start 是首轮请求前的最后一道门：复用活着的空白会话、从侧边栏
        // 直接打开空白会话都不会走 agent/created，这里保证真跑起来之前一定对齐。
        if (event.type !== 'model/selection' && event.type !== 'working-directory/change' && event.type !== 'turn/start') return
        const entry = lockEntryFor(session)
        if (entry === null) return
        if (event.type === 'model/selection'
          && sameRoute(event.data, lockSelection(entry))
          && (entry.reasoningEffort === undefined || (event.data && event.data.reasoningEffort === entry.reasoningEffort))) return
        scheduleLockedSelection(session)
      } catch (error) {
        log('model lock enforcement failed', error)
      }
    }, { global: true })

    // 最后一层保险：即使某条路径绕过了模型选择（例如标题生成配了显式外部路由），
    // 锁定项目的模型请求也会在出网前被拦下，返回失败流而不是发到外部。
    const disposeStream = ctx.on('llm/stream', (options, next) => {
      try {
        const sessionId = options && typeof options === 'object' ? options.sessionId : undefined
        if (typeof sessionId !== 'string' || sessionId === '' || !modelLockEnabled()) return next()
        const entry = lockEntryFor(ctx.sessions.get(sessionId))
        if (entry === null) return next()
        if (options.provider === entry.provider && options.model === entry.model) return next()
        const message = `本项目已锁定到 ${entry.provider}/${entry.model}，拒绝请求 ${options.provider}/${options.model}`
        log(message)
        return (async function* blockedByModelLock() {
          yield {
            type: 'finish',
            reason: {
              kind: 'error',
              failure: { code: 'MODEL_LOCKED', message },
            },
          }
        })()
      } catch (error) {
        log('model lock stream guard failed', error)
        return next()
      }
    }, { global: true })

    // 插件重载时已经有活着的会话：补一次纠正，不用等下一轮或下一次切模型。
    const sweep = setTimeout(() => {
      try {
        const agents = ctx.get('agents')
        for (const agent of agents?.list?.() ?? []) {
          if (agent && agent.session) forceLockedSelection(agent.session)
        }
      } catch (error) {
        log('model lock sweep failed', error)
      }
    }, 0)

    return () => {
      clearTimeout(sweep)
      disposeCreated()
      disposeEvents()
      disposeStream()
    }
  }, 'wdx-relief: model lock enforcement')

  // 在 Host 的模型选择命令上直接拒绝，UI 里点别的模型会拿到明确的 session/model-locked。
  // 服务名/方法都做了存在性检查，版本对不上时退化成「事件发现后纠正」。
  ctx.inject(['sessionController'], () => {
    try {
      const controller = typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined
      if (!controller || typeof controller.selectModel !== 'function') return
      if (controller[MODEL_LOCK_ORIGINALS] === undefined) {
        // 上一版插件只在实例上留了 guard 标记、包装里没有原始方法；删掉包装，
        // 回到原型实现，免得旧闭包继续拿旧锁表拦切换。
        if (controller[Symbol.for('dsh-wdx-relief.modelLockGuard')] === true) {
          delete controller.selectModel
          delete controller[Symbol.for('dsh-wdx-relief.modelLockGuard')]
        }
        controller[MODEL_LOCK_ORIGINALS] = {
          selectModel: controller.selectModel.bind(controller),
          ...typeof controller.create === 'function' ? { create: controller.create.bind(controller) } : {},
        }
      }
      const originals = controller[MODEL_LOCK_ORIGINALS]
      controller.selectModel = async function selectModelWithModelLock(request) {
        try {
          const sessionId = request && typeof request === 'object' ? request.sessionId : undefined
          if (typeof sessionId === 'string' && sessionId !== '') {
            const session = ctx.sessions.get(sessionId)
            const entry = session === undefined ? null : lockEntryFor(session)
            if (entry !== null && !sameRoute({ provider: request.provider, model: request.model }, entry)) {
              throw lockRejection(entry)
            }
          }
        } catch (error) {
          if (error && error.isDSHRemoteError === true) throw error
          log('model lock guard check failed', error)
        }
        return originals.selectModel(request)
      }
      // 新建对话 / 切换工作区时复用活着的空白会话不会走 agent/created（见
      // SessionCommandController.reuseLive），所以创建之后在这里补一次纠正，
      // 返回给客户端之前锁就已经写进会话投影，界面上的模型不会再停在旧默认。
      if (typeof originals.create === 'function') {
        controller.create = async function createWithModelLock(request) {
          const created = await originals.create(request)
          try {
            forceLockedSelectionById(created && created.sessionId)
          } catch (error) {
            log('model lock enforcement failed', error)
          }
          return created
        }
      }
    } catch (error) {
      log('model lock guard install failed', error)
    }
  })

  /**
   * 侧边栏 / 模型菜单读的状态：项目路径、锁、以及会话当前的选择。
   * 没锁时 locked=false，current 仍是真实选择，方便客户端直接显示。
   */
  const modelLockState = (sessionId) => {
    const session = ctx.sessions.get(sessionId)
    if (session === undefined) {
      const error = new Error(`session "${sessionId}" is unavailable`)
      error.code = 'not-found'
      throw error
    }
    const projectPath = normalizeProjectPath(sessionProjectPaths(session)[0] ?? '')
    const entry = projectPath === '' ? null : modelLocks.get(projectPath)
    let current = null
    try {
      const agent = ctx.get('agents')?.get?.(sessionId)
      const selection = agent && agent.model && typeof agent.model.current === 'function' ? agent.model.current() : undefined
      if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
        current = {
          provider: selection.provider,
          model: selection.model,
          ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort },
        }
      }
    } catch {
      current = null
    }
    return {
      path: projectPath,
      locked: entry !== null,
      enabled: modelLockEnabled(),
      ...entry === null ? {} : {
        provider: entry.provider,
        model: entry.model,
        // 标签是全局展示设置：改设置后所有锁的标签一起变，不用逐条重锁。
        tag: modelLockTag(),
        ...entry.reasoningEffort === undefined ? {} : { reasoningEffort: entry.reasoningEffort },
      },
      current,
    }
  }

  /**
   * 项目模型锁 RPC：locks 给侧边栏打标签；state/lock/unlock 给模型菜单。
   * lock 默认锁到会话当前模型，也可以用 body.provider/model 指定。
   */
  const runModelLock = async (body) => {
    const action = body && typeof body.action === 'string' ? body.action : ''
    if (action === 'locks') {
      return {
        locks: modelLocks.list().map((entry) => ({
          path: entry.path,
          provider: entry.provider,
          model: entry.model,
          tag: modelLockTag(),
        })),
      }
    }
    const sessionId = body && typeof body.sessionId === 'string' ? body.sessionId : ''
    if (sessionId === '') {
      const error = new Error('sessionId is required')
      error.code = 'invalid-params'
      throw error
    }
    if (action === 'state') return modelLockState(sessionId)

    // 客户端打开锁定项目的会话时主动要一次对齐：复用活着的空白会话、
    // 直接点侧边栏里的空白会话都不经过创建命令，靠这条兜住显示和实际路由。
    if (action === 'enforce') {
      forceLockedSelectionById(sessionId)
      return modelLockState(sessionId)
    }

    const session = ctx.sessions.get(sessionId)
    if (session === undefined) {
      const error = new Error(`session "${sessionId}" is unavailable`)
      error.code = 'not-found'
      throw error
    }
    const projectPath = normalizeProjectPath(sessionProjectPaths(session)[0] ?? '')
    if (projectPath === '') {
      const error = new Error('this session has no project directory to lock')
      error.code = 'no-project'
      throw error
    }

    if (action === 'unlock') {
      modelLocks.unlock(projectPath)
      return modelLockState(sessionId)
    }
    if (action === 'lock') {
      if (!modelLockEnabled()) {
        const error = new Error('项目模型锁已关闭（WDX Relief 设置里可以打开）')
        error.code = 'disabled'
        throw error
      }
      const state = modelLockState(sessionId)
      const chosen = body && typeof body.provider === 'string' && typeof body.model === 'string'
        ? { provider: body.provider, model: body.model, reasoningEffort: body.reasoningEffort }
        : { provider: state.current?.provider, model: state.current?.model, reasoningEffort: state.current?.reasoningEffort }
      if (typeof chosen.provider !== 'string' || typeof chosen.model !== 'string' || chosen.provider === '' || chosen.model === '') {
        const error = new Error('这个会话还没有选模型，先选一个再锁定')
        error.code = 'no-model'
        throw error
      }
      const entry = modelLocks.lock({
        path: projectPath,
        provider: chosen.provider,
        model: chosen.model,
        ...typeof chosen.reasoningEffort === 'string' ? { reasoningEffort: chosen.reasoningEffort } : {},
        tag: modelLockTag(),
      })
      if (entry === null) {
        const error = new Error('无法写入模型锁：路径或模型不合法')
        error.code = 'invalid-params'
        throw error
      }
      forceLockedSelection(session)
      return modelLockState(sessionId)
    }
    const error = new Error(`unknown model-lock action "${action}"`)
    error.code = 'invalid-params'
    throw error
  }

  /**
   * 设置页用：把「摘要/进度到底用哪个模型」摊开，而不是让用户猜。
   * 返回模型目录（下拉选择用）、当前默认模型，以及按配置（或草稿）解析出的
   * 实际候选顺序（带来源：首选 / 备选 / 自动便宜 / 默认 / 项目锁）。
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

  const recapModelPlan = async (groups) => {
    const flat = []
    for (const group of groups) {
      for (const entry of group.models) flat.push({ provider: group.id, model: entry.id, name: entry.name })
    }
    const effective = recapModelSettings()
    const preferred = effective.preferred
    const chainValue = effective.chain
    const candidates = await resolveModelCandidates({
      llm: ctx.get('llm'),
      defaultSelection,
      chain: chainValue,
      preferred,
      withSources: true,
      catalog: flat,
    })
    const lookup = new Map()
    for (const entry of flat) lookup.set(`${entry.provider}\u0000${entry.model}`, entry)
    return candidates.map((candidate) => {
      const hit = lookup.get(`${candidate.provider}\u0000${candidate.model}`)
      const group = groups.find((entry) => entry.id === candidate.provider)
      return {
        provider: candidate.provider,
        providerName: group ? group.name : candidate.provider,
        model: candidate.model,
        name: hit ? hit.name : candidate.model,
        source: candidate.source,
      }
    })
  }

  /**
   * 摘要/进度模型路由。
   *
   * - `catalog`：模型目录 + 当前生效的模型/备选 + 解析出的实际顺序；
   * - `set`：直接保存并立即生效（不需要走设置表单的「保存」）；
   * - `reset`：清掉本地偏好，回到插件 Config 的缺省值；
   * - 传 `model` / `chain` 时只做草稿预览，不落盘（兼容旧客户端）。
   */
  const recapModelsPayload = async (body) => {
    const action = body && typeof body.action === 'string' ? body.action : 'catalog'
    if (action === 'set') {
      const model = typeof body.model === 'string' ? body.model : ''
      const chain = typeof body.chain === 'string' ? body.chain : ''
      recapPrefs.set({ model, chain })
      // 换模型后丢掉当轮缓存，这样下一次请求会用新模型重新生成，而不是命中旧摘要。
      recapService.clear()
    } else if (action === 'reset') {
      recapPrefs.clear()
      recapService.clear()
    }

    const groups = await readModelGroups()
    const effective = recapModelSettings()
    const plan = await recapModelPlan(groups)
    const selection = defaultSelection()
    let defaultInfo = null
    if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
      const group = groups.find((entry) => entry.id === selection.provider)
      const match = group ? group.models.find((entry) => entry.id === selection.model) : undefined
      defaultInfo = {
        provider: selection.provider,
        providerName: group ? group.name : selection.provider,
        model: selection.model,
        name: match ? match.name : selection.model,
      }
    }
    return {
      groups,
      default: defaultInfo,
      preferred: effective.preferred,
      chain: effective.chain,
      saved: effective.source === 'local',
      source: effective.source,
      plan,
    }
  }

  ctx.inject(['systemPrompt'], (scope) => {
    console.log('[wdx-relief] 回复风格 prompt section 已注册')
    scope.systemPrompt.section({
      name: 'wdx-relief:reply-style',
      order: STYLE_SECTION_ORDER,
      interpolate: false,
      text: () => buildStylePrompt(config),
    })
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
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => recapService.recap(sessionId, signal, body.turn)),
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
        if (body.clear === true) {
          // 清空历史时也丢掉内存里的当轮摘要；否则当前轮会继续命中缓存，
          // 输入框上仍显示旧摘要，却不会重新写入刚被清空的列表。
          recapService.clear(sessionId)
          recapHistory.clear(sessionId)
          return { items: [] }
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
          const originGoal = recapHistory.jobGoalFor(sessionId, anchor)
          if (originGoal !== '' && entry.digest && typeof entry.digest === 'object') entry.digest.goal = originGoal
        }
        // 页面刷新后客户端可能重发同一档；历史里已有就不再调一次模型。
        const duplicate = recapHistory.list(sessionId).some((item) => item.kind === 'progress'
          && item.turn === turn
          && (item.anchor || 0) === anchor
          && item.bucket === bucket)
        if (duplicate) return { appended: false }
        // 记录时间按「收到这一档的时刻」算。模型生成可能慢几十秒，用生成完成时间
        // 会让面板上的两条进度看起来更挤，也会让组头「用时」偏长。
        const capturedAt = Date.now()
        // 新客户端会带一段「这 10 分钟的思考/动作」；有 digest 时让 Host 用便宜模型
        // 写成叙述性进展。模型不可用或摘要功能关闭时保留客户端兜底文案。
        const generated = entry.digest && typeof entry.digest === 'object'
          ? await recapService.summarizeProgress(sessionId, entry, request.signal).catch(() => null)
          : null
        return {
          appended: recapHistory.append({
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
            summary: generated !== null ? generated.summary : summary,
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
          }),
        }
      }),
    })
    const disposeBtw = ctx.connection.fetch.register({
      path: BTW_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => btwService.ask(sessionId, body.question, signal, { provider: body.provider, model: body.model })),
    })
    const disposeModelLock = ctx.connection.fetch.register({
      path: MODEL_LOCK_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => runModelLock(body)),
    })
    const disposeRecapModels = ctx.connection.fetch.register({
      path: RECAP_MODELS_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest(request, (sessionId, signal, body) => recapModelsPayload(body)),
    })
    return () => {
      void disposePredict()
      void disposeRecap()
      void disposeRecaps()
      void disposeProgress()
      void disposeBtw()
      void disposeModelLock()
      void disposeRecapModels()
    }
  }, 'wdx-relief: prediction, recap, progress and btw routes')
  console.log(`[wdx-relief] 路由已注册：${ROUTE_PATH}、${RECAP_PATH}、${RECAPS_PATH}、${PROGRESS_PATH}、${BTW_PATH}、${MODEL_LOCK_PATH}、${RECAP_MODELS_PATH}`)
}
