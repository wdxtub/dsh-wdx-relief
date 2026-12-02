import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MODEL_LOCK_PATH, RECAP_MODELS_PATH, apply } from '../index.js'
import { createRecapPrefs } from '../src/recapPrefs.js'
import {
  createModelLockStore,
  findLock,
  lockSelection,
  lockTagOf,
  normalizeProjectPath,
  pathIsUnder,
  sameRoute,
} from '../src/modelLock.js'

// 锁文件写进临时 $DSH_HOME；回顾历史同理，避免碰真实 home。
const home = mkdtempSync(join(tmpdir(), 'wdx-relief-lock-'))
process.env.DSH_HOME = home

test('normalizes project paths and matches descendants', () => {
  assert.equal(normalizeProjectPath('/tmp/proj/'), '/tmp/proj')
  assert.equal(normalizeProjectPath('relative/path'), '')
  assert.equal(normalizeProjectPath(''), '')
  assert.equal(pathIsUnder('/tmp/proj', '/tmp/proj'), true)
  assert.equal(pathIsUnder('/tmp/proj/sub/notes', '/tmp/proj'), true)
  assert.equal(pathIsUnder('/tmp/proj-other', '/tmp/proj'), false)
  assert.equal(pathIsUnder('/tmp', '/tmp/proj'), false)
})

test('findLock picks the deepest covering lock', () => {
  const locks = [
    { path: '/tmp/project', provider: 'p', model: 'm', tag: 'LOCAL' },
    { path: '/tmp/project/notes', provider: 'n1', model: 'gyro', tag: 'PRIVATE' },
  ]
  assert.equal(findLock(locks, '/tmp/project/other')?.provider, 'p')
  assert.equal(findLock(locks, '/tmp/project/notes/2026')?.provider, 'n1')
  assert.equal(findLock(locks, '/tmp/elsewhere'), null)
})

test('store persists locks, replaces the same path and unlocks', () => {
  const file = join(home, 'wdx-relief', 'switch-test-locks.json')
  const store = createModelLockStore({ file })
  assert.deepEqual(store.list(), [])

  const first = store.lock({ path: '/tmp/ada-obs', provider: 'magpie-responses', model: 'n1-strata/gyro-gyro-m', tag: 'LOCAL' })
  assert.equal(first.provider, 'magpie-responses')
  assert.equal(first.tag, 'LOCAL')

  // 同一个目录再锁一次是覆盖，不会出现两条。
  store.lock({ path: '/tmp/ada-obs/', provider: 'magpie-responses', model: 'n1-strata/inkling-2-mini-sq-15', tag: 'PRIVATE' })
  assert.equal(store.list().length, 1)
  assert.equal(store.get('/tmp/ada-obs')?.model, 'n1-strata/inkling-2-mini-sq-15')
  assert.equal(lockTagOf(store.get('/tmp/ada-obs')), 'PRIVATE')

  // 重新从磁盘读到同一份。
  const reloaded = createModelLockStore({ file })
  assert.equal(reloaded.list().length, 1)
  assert.equal(reloaded.get('/tmp/ada-obs/sub')?.provider, 'magpie-responses')

  const persisted = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(persisted.version, 1)
  assert.equal(persisted.locks.length, 1)

  assert.equal(store.unlock('/tmp/ada-obs'), true)
  assert.deepEqual(store.list(), [])
  assert.equal(store.unlock('/tmp/ada-obs'), false)
})

test('lockSelection and lockTagOf tolerate partial entries', () => {
  assert.deepEqual(lockSelection({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm' })
  assert.deepEqual(lockSelection({ provider: 'p', model: 'm', reasoningEffort: 'low' }), {
    provider: 'p', model: 'm', reasoningEffort: 'low',
  })
  assert.equal(lockSelection({ provider: '', model: 'm' }), null)
  assert.equal(lockSelection(null), null)
  assert.equal(lockTagOf({ tag: '' }), 'LOCAL')
  assert.equal(lockTagOf(null), 'LOCAL')
  assert.equal(sameRoute({ provider: 'p', model: 'm' }, { provider: 'p', model: 'm', reasoningEffort: 'high' }), true)
  assert.equal(sameRoute({ provider: 'p', model: 'm' }, { provider: 'p', model: 'other' }), false)
})

// ---------------------------------------------------------------- host side

function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  return (async () => {
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('waitFor timed out')
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  })()
}

function request(body, path = MODEL_LOCK_PATH) {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function lockConfig(values = {}) {
  const refs = {
    modelLock: { get: () => values.modelLock ?? true },
    modelLockTag: { get: () => values.tag ?? 'LOCAL' },
    // 关掉回顾兜底，避免 turn/end 顺带调模型干扰模型锁断言。
    recap: { get: () => false },
    enabled: { get: () => false },
  }
  return refs
}

function createAgent(sessionId, cwd, initial) {
  const selects = []
  let current = { ...initial }
  const agent = {
    session: { id: sessionId, header: { cwd }, deriveMessages: () => [] },
    model: {
      current: () => ({ ...current }),
      select: (selection) => {
        current = { ...selection }
        selects.push({ ...selection })
      },
    },
    selects,
    /** 模拟会话里已经记录了一次切换（不经过 select，只改投影）。 */
    setCurrent: (selection) => { current = { ...selection } },
  }
  return agent
}

function createHostContext(options = {}) {
  // 每个 host 用独立 $DSH_HOME，测试之间不会读到上一条锁。
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'wdx-relief-lock-host-'))
  const routes = new Map()
  const handlers = new Map()
  const agents = new Map()
  const controllerCalls = []

  const local = { provider: 'magpie-responses', model: 'n1-strata/gyro-gyro-m' }
  const external = { provider: 'magpie', model: 'volc-tp/deepseek-v4.1-flash' }

  const sessionOne = createAgent('session-1', '/tmp/ada-obs', external)
  const sessionTwo = createAgent('session-2', '/tmp/ada-obs', external)
  const sessionOther = createAgent('session-3', '/tmp/another-project', external)
  for (const agent of [sessionOne, sessionTwo, sessionOther]) agents.set(agent.session.id, agent)

  const controller = {
    async create(requestBody) {
      // 真实 Host 的 create 可以 mint 新会话，也可以复用工作区里已有的空白会话。
      const requested = requestBody && typeof requestBody.sessionId === 'string' ? requestBody.sessionId : ''
      return { sessionId: requested === '' ? 'session-minted' : requested }
    },
    async selectModel(requestBody) {
      controllerCalls.push(requestBody)
      const agent = agents.get(requestBody.sessionId)
      if (agent === undefined) return { selected: requestBody }
      agent.model.select({ provider: requestBody.provider, model: requestBody.model })
      return { selected: { provider: requestBody.provider, model: requestBody.model } }
    },
  }

  const ctx = {
    sessions: { get: (id) => agents.get(id)?.session },
    effect: (fn) => fn(),
    on(name, listener, opts) {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(listener)
      return () => {}
    },
    inject: (services, callback) => {
      callback({ systemPrompt: { section: () => () => {} } })
      return () => {}
    },
    get(name) {
      if (name === 'agents') return { get: (id) => agents.get(id), list: () => [...agents.values()] }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ ...external }) }
      if (name === 'sessionController') return controller
      if (name === 'workingDirectory') return { get: (session) => session.header.cwd }
      if (name === 'llm') {
        return {
          listProviders: () => [
            { id: 'magpie', name: 'Magpie' },
            { id: 'magpie-responses', name: 'Magpie · Responses' },
          ],
          listModels: async (provider) => (provider === 'magpie'
            ? [
                { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash' },
                { id: 'volc-tp/deepseek-v4.1-flash', name: 'V4.1 Flash' },
              ]
            : [{ id: 'n1-strata/gyro-gyro-m', name: 'gyro-gyro-m' }]),
          stream() {
            return (async function* () {
              yield { type: 'text-delta', text: 'ok' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      }
      return undefined
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route)
          return () => {}
        },
      },
    },
  }

  return {
    ctx,
    controller,
    local,
    external,
    agents,
    sessionOne,
    sessionTwo,
    sessionOther,
    controllerCalls,
    route: (path = MODEL_LOCK_PATH) => routes.get(path),
    listeners: (name) => (handlers.get(name) ?? []).slice(),
    call(name, ...args) {
      for (const listener of handlers.get(name) ?? []) listener(...args)
      return Promise.resolve()
    },
  }
}

test('model-lock route locks the session project and reports state', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())

  const route = host.route()
  assert.equal(route.path, MODEL_LOCK_PATH)

  const before = await (await route.fetch(request({ action: 'state', sessionId: 'session-1' }))).json()
  assert.equal(before.data.path, '/tmp/ada-obs')
  assert.equal(before.data.locked, false)
  assert.equal(before.data.current.provider, 'magpie')

  // 默认锁到会话当前模型。
  const locked = await (await route.fetch(request({ action: 'lock', sessionId: 'session-1' }))).json()
  assert.equal(locked.data.locked, true)
  assert.equal(locked.data.provider, 'magpie')
  assert.equal(locked.data.tag, 'LOCAL')

  // 显式指定本地模型。
  const localLock = await (await route.fetch(request({
    action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model,
  }))).json()
  assert.equal(localLock.data.provider, 'magpie-responses')
  assert.equal(localLock.data.model, 'n1-strata/gyro-gyro-m')
  assert.deepEqual(host.sessionOne.selects.at(-1), host.local)

  const listed = await (await route.fetch(request({ action: 'locks' }))).json()
  assert.equal(listed.data.locks.length, 1)
  assert.equal(listed.data.locks[0].path, '/tmp/ada-obs')
  assert.equal(listed.data.locks[0].tag, 'LOCAL')

  const unlocked = await (await route.fetch(request({ action: 'unlock', sessionId: 'session-1' }))).json()
  assert.equal(unlocked.data.locked, false)
})

test('locked project rejects model switching at the session controller', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({
    action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model,
  }))

  await assert.rejects(
    host.controller.selectModel({ sessionId: 'session-1', ...host.external }),
    (error) => {
      assert.equal(error.code, 'session/model-locked')
      assert.match(error.message, /magpie-responses\/n1-strata\/gyro-gyro-m/)
      return true
    },
  )

  // 同一个模型（换推理强度）是允许的，仍然走原来的控制器。
  const same = await host.controller.selectModel({
    sessionId: 'session-1', provider: host.local.provider, model: host.local.model, reasoningEffort: 'low',
  })
  assert.equal(same.selected.provider, 'magpie-responses')
  assert.equal(same.selected.model, 'n1-strata/gyro-gyro-m')

  // 没锁的项目不受影响。
  const other = await host.controller.selectModel({ sessionId: 'session-3', ...host.external })
  assert.equal(other.selected.provider, 'magpie')
})

test('agent/created forces the locked model before the first request', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.call('agent/created', { agent: host.sessionTwo, source: 'fresh' })
  // 没锁：不动它。
  assert.equal(host.sessionTwo.selects.length, 0)

  await host.route().fetch(request({ action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model }))
  await host.call('agent/created', { agent: host.sessionTwo, source: 'fresh' })
  assert.deepEqual(host.sessionTwo.selects.at(-1), host.local)

  // 别的项目里新起的会话保持原选择。
  await host.call('agent/created', { agent: host.sessionOther, source: 'fresh' })
  assert.equal(host.sessionOther.selects.length, 0)
})

test('reusing a live blank session applies the project lock', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({ action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model }))

  // 空白会话早就活着（没走 agent/created），当前跟着别处改过的全局默认（外部模型）。
  host.sessionTwo.setCurrent(host.external)
  const created = await host.controller.create({ workspaceId: 'ws-ada', sessionId: 'session-2' })
  assert.equal(created.sessionId, 'session-2')
  assert.deepEqual(host.sessionTwo.selects.at(-1), host.local)

  // 没锁的项目里新建 / 复用会话不受影响。
  host.sessionOther.setCurrent(host.external)
  const other = await host.controller.create({ workspaceId: 'ws-other', sessionId: 'session-3' })
  assert.equal(other.sessionId, 'session-3')
  assert.equal(host.sessionOther.selects.length, 0)
})

test('turn/start re-aligns a locked session before its first request', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({ action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model }))

  host.sessionOne.setCurrent(host.external)
  const before = host.sessionOne.selects.length
  await host.call('session/event', host.sessionOne.session, { type: 'turn/start', data: { turn: 1 } })
  await waitFor(() => host.sessionOne.selects.length > before)
  assert.deepEqual(host.sessionOne.selects.at(-1), host.local)
})

test('the enforce action aligns a viewed blank session with its project lock', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({ action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model }))

  host.sessionTwo.setCurrent(host.external)
  const body = await (await host.route().fetch(request({ action: 'enforce', sessionId: 'session-2' }))).json()
  assert.equal(body.ok, true)
  assert.equal(body.data.locked, true)
  assert.equal(body.data.current.provider, host.local.provider)
  assert.equal(body.data.current.model, host.local.model)
  assert.deepEqual(host.sessionTwo.selects.at(-1), host.local)

  // 已经对齐时再对齐不产生新事件。
  const stable = host.sessionTwo.selects.length
  await host.route().fetch(request({ action: 'enforce', sessionId: 'session-2' }))
  assert.equal(host.sessionTwo.selects.length, stable)
})

test('re-applying the plugin replaces the previous controller wrapper', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({ action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model }))

  // 插件重载：第二份 apply 会换掉上一层的包装，解除锁应当立即放行切换。
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({ action: 'unlock', sessionId: 'session-1' }))
  const allowed = await host.controller.selectModel({ sessionId: 'session-1', ...host.external })
  assert.equal(allowed.selected.provider, host.external.provider)
})

test('a divergent model/selection event is reverted asynchronously', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({ action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model }))

  const before = host.sessionOne.selects.length
  // 一次真实的非法切换：会话投影先记下外部模型，再收到 model/selection 事件。
  host.sessionOne.setCurrent({ provider: 'external', model: 'other' })
  await host.call('session/event', host.sessionOne.session, {
    type: 'model/selection',
    data: { provider: 'external', model: 'other' },
  })
  await waitFor(() => host.sessionOne.selects.length > before)
  assert.deepEqual(host.sessionOne.selects.at(-1), host.local)

  // 切到锁定模型本身不会再触发纠正（不制造事件风暴）。
  const stable = host.sessionOne.selects.length
  await host.call('session/event', host.sessionOne.session, { type: 'model/selection', data: host.local })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(host.sessionOne.selects.length, stable)
})

test('disabling the feature keeps locks but stops enforcing', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig({ modelLock: false }))

  const refused = await (await host.route().fetch(request({
    action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model,
  }))).json()
  assert.equal(refused.ok, false)
  assert.equal(refused.error.code, 'disabled')

  await host.call('session/event', host.sessionOne.session, {
    type: 'model/selection',
    data: { provider: 'external', model: 'other' },
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(host.sessionOne.selects.length, 0)

  // 总开关关掉时，控制器放行切换。
  host.sessionOne.setCurrent({ provider: 'external', model: 'other' })
  const allowed = await host.controller.selectModel({ sessionId: 'session-1', ...host.external })
  assert.equal(allowed.selected.provider, 'magpie')
})

test('a foreign model request for a locked session is blocked before the network', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  await host.route().fetch(request({
    action: 'lock', sessionId: 'session-1', provider: host.local.provider, model: host.local.model,
  }))

  const guard = host.listeners('llm/stream')[0]
  assert.equal(typeof guard, 'function')

  async function collect(iterable) {
    const chunks = []
    for await (const chunk of iterable) chunks.push(chunk)
    return chunks
  }

  let called = false
  const next = () => {
    called = true
    return (async function* () { yield { type: 'finish', reason: { kind: 'stop' } } })()
  }

  // 锁定模型的请求照常放行。
  const allowed = await collect(guard({ sessionId: 'session-1', ...host.local }, next))
  assert.equal(called, true)
  assert.equal(allowed.at(-1).reason.kind, 'stop')

  // 外部路由在出网前就被拦下，下游一次都没被调用。
  called = false
  const blocked = await collect(guard({ sessionId: 'session-1', ...host.external }, next))
  assert.equal(called, false)
  assert.equal(blocked[0].reason.kind, 'error')
  assert.equal(blocked[0].reason.failure.code, 'MODEL_LOCKED')
  assert.match(blocked[0].reason.failure.message, /magpie\/volc-tp/)

  // 没锁的会话不受影响。
  called = false
  await collect(guard({ sessionId: 'session-3', ...host.external }, next))
  assert.equal(called, true)
})

test('recap model prefs survive a plugin reload', () => {
  const file = join(home, 'wdx-relief', 'recap-prefs-test.json')
  const first = createRecapPrefs({ file })
  assert.equal(first.get(), null)
  first.set({ model: 'magpie-responses/n1-strata/gyro-gyro-m', chain: 'magpie/glm-5.3-flash' })

  // 插件重载后从磁盘读回同一个选择。
  assert.deepEqual(createRecapPrefs({ file }).get(), {
    model: 'magpie-responses/n1-strata/gyro-gyro-m',
    chain: 'magpie/glm-5.3-flash',
  })

  first.clear()
  assert.equal(createRecapPrefs({ file }).get(), null)
})

test('the recap model route exposes the catalog and the resolved plan', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())

  const route = host.route(RECAP_MODELS_PATH)
  assert.equal(typeof route, 'object')

  const saved = await (await route.fetch(request({}, RECAP_MODELS_PATH))).json()
  assert.equal(saved.ok, true)
  assert.equal(saved.data.groups.length, 2)
  assert.equal(saved.data.groups[1].id, 'magpie-responses')
  assert.equal(saved.data.default.provider, 'magpie')
  assert.equal(saved.data.default.name, 'V4.1 Flash')
  assert.equal(saved.data.preferred, '')

  // 未配置首选：取模型目录里的第一个，且不再自动追加默认模型。
  assert.deepEqual(saved.data.plan, [{
    provider: 'magpie',
    providerName: 'Magpie',
    model: 'glm-5.3-flash',
    name: 'GLM-5.3-Flash',
    source: 'first',
  }])

})

test('the recap model route reflects the saved preferred model and chain', async () => {
  const host = createHostContext()
  apply(host.ctx, {
    ...lockConfig(),
    recapModel: { get: () => 'magpie-responses/n1-strata/gyro-gyro-m' },
    recapModelChain: { get: () => 'magpie/glm-5.3-flash' },
  })
  const body = await (await host.route(RECAP_MODELS_PATH).fetch(request({}, RECAP_MODELS_PATH))).json()
  assert.equal(body.data.preferred, 'magpie-responses/n1-strata/gyro-gyro-m')
  assert.equal(body.data.chain, 'magpie/glm-5.3-flash')
  assert.deepEqual(body.data.plan.map((entry) => entry.source), ['preferred', 'chain'])
})

test('picking a recap model applies immediately without a form save', async () => {
  const host = createHostContext()
  apply(host.ctx, lockConfig())
  const route = host.route(RECAP_MODELS_PATH)

  const saved = await (await route.fetch(request({
    action: 'set', model: 'magpie-responses/n1-strata/gyro-gyro-m',
  }, RECAP_MODELS_PATH))).json()
  assert.equal(saved.data.saved, true)
  assert.equal(saved.data.source, 'local')
  assert.equal(saved.data.preferred, 'magpie-responses/n1-strata/gyro-gyro-m')
  assert.deepEqual(saved.data.plan.map((entry) => entry.source), ['preferred'])

  // 重新读一次仍然是这个选择（存在本地偏好里）。
  const again = await (await route.fetch(request({ action: 'catalog' }, RECAP_MODELS_PATH))).json()
  assert.equal(again.data.preferred, 'magpie-responses/n1-strata/gyro-gyro-m')
  assert.equal(again.data.saved, true)

  // 改备选也是即时生效，首选不变。
  const withFallback = await (await route.fetch(request({
    action: 'set', model: 'magpie-responses/n1-strata/gyro-gyro-m', chain: 'magpie/glm-5.3-flash',
  }, RECAP_MODELS_PATH))).json()
  assert.deepEqual(withFallback.data.plan.map((entry) => entry.source), ['preferred', 'chain'])
  assert.equal(withFallback.data.chain, 'magpie/glm-5.3-flash')

  // reset 回到 Config 缺省值（测试里是空 = 目录第一个）。
  const reset = await (await route.fetch(request({ action: 'reset' }, RECAP_MODELS_PATH))).json()
  assert.equal(reset.data.saved, false)
  assert.equal(reset.data.source, 'config')
  assert.deepEqual(reset.data.plan.map((entry) => entry.source), ['first'])
})
