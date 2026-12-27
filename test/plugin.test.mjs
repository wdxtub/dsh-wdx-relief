import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

import { BTW_PATH, Config, ROUTE_PATH, TRACE_PATH, apply, inject, name } from '../index.js'

// apply() 把回顾历史写进 $DSH_HOME；测试用临时目录，避免污染真实 home。
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'wdx-relief-test-'))

function userMessage(text) {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

function assistantMessage(text) {
  return { role: 'assistant', content: [{ type: 'text', text }] }
}

function createHostContext(output = '修一下失败的测试', options = {}) {
  const sessionId = options.sessionId || 'session-1'
  const session = {
    id: sessionId,
    seq: 3,
    deriveMessages: () => [userMessage('测试挂了'), assistantMessage('要我修吗？')],
  }
  // sessionCwd 提供时给会话补上 header.cwd（按项目过滤等场景需要）；不提供就不带 header。
  if (typeof options.sessionCwd === 'string') {
    session.header = { id: sessionId, version: 4, createdAt: 0, cwd: options.sessionCwd, isSeeded: false }
  }
  const routes = new Map()
  let llmCalls = 0
  const listeners = []
  const handlers = new Map()
  const ctx = {
    sessions: { get: (id) => (id === sessionId ? session : undefined) },
    effect: (fn) => fn(),
    on(name, listener) {
      listeners.push(name)
      if (typeof listener === 'function') {
        if (!handlers.has(name)) handlers.set(name, [])
        handlers.get(name).push(listener)
      }
      return () => {}
    },
    inject: (services, callback) => callback({
      systemPrompt: { section: (section) => { ctx.sections.push(section); return () => {} } },
    }),
    sections: [],
    get: (name) => {
      if (name === 'llm') {
        return {
          stream() {
            llmCalls += 1
            const delayMs = Number(options.delayMs) || 0
            return (async function* () {
              if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
              yield { type: 'text-delta', text: output }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'provider', model: 'model' }) }
      }
      if (name === 'agents') {
        return {
          get: (id) => (id === sessionId
            ? { model: { current: () => ({ provider: 'agent-provider', model: 'agent-model' }) } }
            : undefined),
        }
      }
      return undefined
    },
    connection: {
      fetch: {
        register(options) {
          routes.set(options.path, options)
          return () => {}
        },
      },
    },
  }
  return {
    ctx,
    session,
    route: (path = ROUTE_PATH) => routes.get(path),
    llmCalls: () => llmCalls,
    listeners: () => listeners.slice(),
    call(name, ...args) {
      for (const listener of handlers.get(name) ?? []) listener(...args)
    },
  }
}



/** 模型调用是异步的：轮询到条件成立或超时，避免用固定 sleep 猜时序。 */
async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function request(body, path = ROUTE_PATH) {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

test('host plugin declares its route and config', () => {
  assert.equal(name, 'wdx-relief')
  assert.deepEqual(inject, ['connection', 'sessions', 'tools'])
  const config = Config({})
  assert.equal(config.enabled.get(), true)
  assert.equal(config.recap.get(), true)
  assert.equal(config.pendingTurns.get(), 3)
  assert.equal(config.recapModel.get(), '')
  assert.equal(config.recapModelChain.get(), '')
  // 这两个字段只为兼容旧 profile 保留，不再参与模型选择。
  assert.equal(config.advisor.get(), false)
  assert.equal(config.modelLock.get(), true)
  assert.equal(config.modelLockTag.get(), 'LOCAL')
  assert.equal(config.defaultTab.get(), 'btw')
  assert.equal(config.verbosity.get(), 'low')
  assert.equal(config.writingStyle.get(), false)
  assert.equal(config.baseStyle.get(), 'default')
  assert.equal(config.customInstructions.get(), '')
  assert.equal(config.potatoSister.get(), true)
  assert.equal(config.toolRepair.get(), true)
  assert.equal(config.toolRepairJson.get(), true)
  assert.equal(config.toolRepairLang.get(), 'zh')
  assert.equal(config.toolRepairMaxCorrections.get(), 2)
  assert.equal(config.toolRepairDebugLog.get(), false)
})

test('apply mounts the tool-call repair listeners', () => {
  const host = createHostContext()
  apply(host.ctx, {})
  for (const name of ['tools/pre-execute', 'tools/post-execute', 'session/event', 'agent/turn-stopping', 'agent/pre-step', 'agent/request-finish']) {
    assert.ok(host.listeners().includes(name), name)
  }
})

test('host route returns a prediction and then serves it from cache', async () => {
  const host = createHostContext()
  apply(host.ctx, { enabled: { get: () => true } })
  const route = host.route()
  assert.equal(route.path, ROUTE_PATH)
  assert.deepEqual(route.methods, ['POST'])
  assert.equal(host.ctx.sections.length, 2)
  assert.equal(host.ctx.sections[0].name, 'wdx-relief:reply-style')
  assert.equal(host.ctx.sections[0].interpolate, false)
  assert.ok(host.ctx.sections[0].text().includes('保持回复简短'))
  assert.equal(host.ctx.sections[1].name, 'wdx-relief:potato-sister')
  assert.equal(host.ctx.sections[1].interpolate, false)
  assert.ok(host.ctx.sections[1].order > host.ctx.sections[0].order)
  assert.ok(host.ctx.sections[1].text().includes('土豆姐模式'))
  assert.ok(host.ctx.sections[1].text().includes('be empirical'))

  const first = await route.fetch(request({ sessionId: 'session-1' }))
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), { ok: true, data: { suggestion: '修一下失败的测试' } })

  const second = await route.fetch(request({ sessionId: 'session-1' }))
  assert.deepEqual(await second.json(), { ok: true, data: { suggestion: '修一下失败的测试', cached: true } })
  assert.equal(host.llmCalls(), 1)
})

test('btw route answers from the panel without session writes', async () => {
  const host = createHostContext('旁问回答')
  apply(host.ctx, {})
  const route = host.route(BTW_PATH)
  assert.equal(route.path, BTW_PATH)
  assert.deepEqual(route.methods, ['POST'])

  const response = await route.fetch(request({ sessionId: 'session-1', question: '这个报错什么意思？' }, BTW_PATH))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, data: { answer: '旁问回答' } })
  assert.equal(host.llmCalls(), 1)

  const empty = await route.fetch(request({ sessionId: 'session-1', question: '   ' }, BTW_PATH))
  assert.equal(empty.status, 400)
  assert.equal((await empty.json()).error.code, 'invalid-params')

  const missing = await route.fetch(request({ sessionId: 'missing', question: '问题' }, BTW_PATH))
  const missingBody = await missing.json()
  assert.equal(missingBody.ok, false)
  assert.equal(missingBody.error.code, 'not-found')
})

test('host route rejects unknown sessions without failing the caller', async () => {
  const host = createHostContext()
  apply(host.ctx, { enabled: { get: () => true } })
  const response = await host.route().fetch(request({ sessionId: 'missing' }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.ok, false)
  assert.equal(body.error.code, 'not-found')
})

test('host route refuses malformed requests', async () => {
  const host = createHostContext()
  apply(host.ctx, { enabled: { get: () => true } })
  const route = host.route()

  const badJson = await route.fetch(request('{'))
  assert.equal(badJson.status, 400)

  const badShape = new Request(`http://127.0.0.1${ROUTE_PATH}`, { method: 'POST', body: 'null' })
  assert.equal((await route.fetch(badShape)).status, 400)

  const wrongMethod = new Request(`http://127.0.0.1${ROUTE_PATH}`, { method: 'GET' })
  assert.equal((await route.fetch(wrongMethod)).status, 405)
})

// ---------------------------------------------------------------- client

test('client bundle registers the composer ghost prediction and settings page', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(spec) { loaded = spec },
      },
    },
    console,
    setTimeout,
    clearTimeout,
    AbortController,
  }
  runInNewContext(code, sandbox)
  assert.ok(loaded)
  assert.equal(loaded.id, 'dsh-wdx-relief')

  const react = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState() {},
    useEffect() {},
    useRef() {},
    useLayoutEffect() {},
  }
  const modelFields = []
  class SettingsFormModel {
    constructor(scope, specs) {
      this.scope = scope
      this.specs = specs
      modelFields.push(specs.map((spec) => spec.field))
    }
    shell() {
      return { available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false }
    }
    field(name) {
      const spec = this.specs.find((entry) => entry.field === name)
      return { text: spec ? spec.format(undefined) : '', overridden: false, invalid: false }
    }
    bind(select) {
      const value = select()
      return { getSnapshot: () => value, subscribe: () => () => {} }
    }
    actions() {
      return { edit() {}, resetField() {}, save() {}, discard() {} }
    }
    dispose() {}
  }
  const primitives = {
    Switch: function Switch() {},
    SettingsForm: function SettingsForm() {},
    SettingsFormModel,
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    throw new Error(`unexpected require: ${id}`)
  })

  assert.equal(client.name, 'wdx-relief')
  assert.deepEqual([...client.inject], ['slots', 'configForms', 'locale', 'sidebarRight', 'sidebarRightTabs', 'modelDirectories', 'sessions'])

  const registrations = []
  const locales = []
  const tabTypes = []
  const openedTabs = []
  const form = {
    getSnapshot: () => ({ status: 'ready', value: { enabled: true, defaultTab: 'btw' }, writable: true }),
    subscribe: () => () => {},
    mutate: () => Promise.resolve(true),
  }
  const ctx = {
    configForms: { get: (ns) => { assert.equal(ns, 'wdx-relief'); return form } },
    locale: {
      register: (ns, dictionaries) => {
        locales.push([ns, dictionaries])
        return () => {}
      },
      bind: (ns) => (key) => {
        const entry = locales.find(([name]) => name === ns)
        return entry && entry[1].zh[key] !== undefined ? entry[1].zh[key] : key
      },
    },
    effect: (fn) => fn(),
    sidebarRight: {
      openTab: (kind, options) => { openedTabs.push({ kind, options }) },
    },
    sidebarRightTabs: {
      register: (options) => { tabTypes.push(options); return () => {} },
    },
    slots: {
      inject: (slot, register) => register(),
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  client.apply(ctx)

  assert.deepEqual([...locales.map(([ns]) => ns)], ['wdx-relief'])
  assert.deepEqual(Object.keys(locales[0][1]).sort(), ['en', 'zh'])
  assert.deepEqual(registrations.map((entry) => entry.options.name), [
    'conversation.session.header.utilities',
    'sidebar.right.pane.tab',
    'conversation.input.overlay',
    'conversation.input.overlay',
    'conversation.input.right',
    'conversation.input.overlay',
    'plugins.bundle.config',
  ])
  // 顾问选择已经完全从模型菜单里拆出来：菜单里不再追加任何一行。
  assert.equal(registrations.some((entry) => entry.options.name === 'conversation.input.model.options'), false)
  assert.equal(tabTypes.length, 1)
  assert.equal(tabTypes[0].id, 'wdx-relief')
  assert.equal(tabTypes[0].kind, 'wdx-relief')
  assert.equal(tabTypes[0].priority, 'extension')
  assert.equal(typeof tabTypes[0].title, 'function')
  assert.equal(tabTypes[0].guide[0].order, 35)
  const header = registrations[0].options
  assert.equal(header.id, 'wdx-relief')
  assert.equal(header.order, 12)
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(header.label(), '打开 WDX Relief：旁问 / 日志')
  const headerButton = registrations[0].component().children.find((child) => child && child.props && child.props.type === 'button')
  assert.equal(headerButton.props.className.includes('headerBtn'), true)
  assert.equal(headerButton.props.title, '打开 WDX Relief：旁问 / 日志')
  assert.equal(headerButton.props['aria-label'], '打开 WDX Relief：旁问 / 日志')
  headerButton.props.onClick()
  assert.equal(openedTabs[0].kind, 'wdx-relief')
  assert.equal(openedTabs[0].options, undefined)
  const sidebar = registrations[1].options
  assert.equal(sidebar.key, 'wdx-relief')
  assert.equal(typeof registrations[1].component, 'function')
  assert.equal(sidebar.inject('session-1').defaultTab, 'btw')
  assert.equal(sidebar.inject('session-1').readFeed, undefined)

  const overlay = registrations[2].options
  assert.equal(overlay.id, 'wdx-prediction')
  assert.equal(overlay.locale, 'wdx-relief')
  assert.equal(overlay.inject('session-1').hooks.settings.getSnapshot().value.enabled, true)

  const advisorPicker = registrations[3].options
  assert.equal(advisorPicker.id, 'wdx-advisor-picker')
  assert.equal(advisorPicker.order, 60)
  assert.equal(typeof advisorPicker.inject, 'function')
  // 目录按主模型过滤，主模型是会话级的：浮层必须把 sessionId 带给 Host。
  assert.equal(advisorPicker.inject('session-1').sessionId, 'session-1')

  // 状态芯片常驻 composer 工具行，是顾问选择唯一的入口。
  const advisorChip = registrations[4].options
  assert.equal(advisorChip.id, 'wdx-advisor-chip')
  assert.equal(advisorChip.order, 40)
  assert.equal(typeof registrations[4].component, 'function')

  const advisorStatus = registrations[5].options
  assert.equal(advisorStatus.id, 'wdx-advisor-status')
  assert.equal(advisorStatus.order, 55)
  assert.equal(advisorStatus.inject('session-1').sessionId, 'session-1')

  assert.equal(typeof client.BtwSection, 'function')

  // 设置页必须能读写顾问字段；「摘要与进度模型」已移除，不该再出现在表单里。
  const fields = modelFields[0] ?? []
  for (const field of ['advisor', 'advisorMode', 'advisorInterval']) {
    assert.ok(fields.includes(field), field)
  }
  for (const field of ['recapModel', 'recapModelChain']) {
    assert.equal(fields.includes(field), false, field)
  }

  const configRegistration = registrations.find((entry) => entry.options.name === 'plugins.bundle.config')
  const config = configRegistration.options
  assert.equal(config.key, 'dsh-wdx-relief')
  assert.equal(config.locale, 'wdx-relief')
  assert.equal(typeof configRegistration.component, 'function')
  const injected = config.inject()
  const settings = injected.hooks.settings.getSnapshot()
  assert.equal(settings.enabled.text, 'true')
  assert.equal(settings.advisorMode.text, 'periodic')
  assert.equal(settings.advisorInterval.text, '10')

  assert.equal(settings.defaultTab.text, 'btw')
  assert.equal(settings.verbosity.text, 'low')
  assert.equal(settings.actionable.text, 'true')
  assert.equal(settings.eli5.text, 'true')
  assert.equal(settings.potatoSister.text, 'true')
  assert.equal(settings.style.text, 'default')
  assert.equal(settings.customInstructions.text, '')
  assert.equal(settings.toolRepair.text, 'true')
  assert.equal(settings.toolRepairJson.text, 'true')
  assert.equal(settings.toolRepairLang.text, 'zh')
  assert.equal(settings.toolRepairMaxCorrections.text, '2')
  assert.equal(typeof settings.toolRepairDebugLog.text, 'string')
  assert.equal(typeof injected.edit, 'function')
  assert.equal(typeof injected.save, 'function')
  assert.equal(typeof injected.discard, 'function')

  assert.deepEqual({ ...client.describeToolCall('read', '{"path":"src/prediction.js"}') }, { verb: 'read', target: 'prediction.js' })
  assert.equal(client.trf(undefined, 'panel.ageShort', { hours: 3 }, '{hours} 小时'), '3 小时')
})

test('bundle settings page exposes the tool-call guard controls', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)
  const react = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    // 展开「高级」折叠区，让断言能覆盖折叠后的字段。
    useState(initial) { return [typeof initial === 'boolean' ? true : initial, () => {}] },
    useEffect() {},
    useRef() { return { current: null } },
    useLayoutEffect() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  const field = (text) => ({ text, overridden: false, invalid: false })
  const snapshot = {
    writable: true,
    saving: false,
    enabled: field('true'),
    defaultTab: field('btw'),
    verbosity: field('low'),
    actionable: field('true'),
    eli5: field('true'),
    potatoSister: field('true'),
    style: field('default'),
    customInstructions: field(''),
    toolRepair: field('true'),
    toolRepairJson: field('true'),
    toolRepairLang: field('zh'),
    toolRepairMaxCorrections: field('2'),
    toolRepairDebugLog: field('false'),
  }

  const tree = client.BundleSettingsPage({
    view: 'fields',
    t: (key) => key,
    useSettings: (select) => select(snapshot),
    edit: () => {},
    resetField: () => {},
    save: () => {},
    discard: () => {},
  })

  const keys = []
  ;(function walk(node) {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    if (node.props && node.props.key) keys.push(node.props.key)
    for (const child of node.children || []) walk(child)
  })(tree)

  for (const key of ['features', 'reply', 'potato', 'toolRepair', 'toolRepairJson', 'eli5', 'potatoSister', 'toolRepairLang', 'toolRepairMaxCorrections', 'toolRepairDebugLog', 'defaultTab']) {
    assert.ok(keys.includes(key), key)
  }
  for (const key of ['recapTiming', 'recapReasoning', 'recapPlacement', 'minTurns', 'cooldownTurns', 'similarity', 'maxWords', 'length', 'writing', 'recaps', 'recap', 'pendingTurns']) {
    assert.ok(!keys.includes(key), key)
  }
})

test('relief panel shows aside and log tabs, defaulting to aside', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)

  const react = {
    createElement(type, props, ...children) { return { type, props, children } },
    useState(initial) { return [initial, () => {}] },
    useEffect() {},
    useRef() { return { current: null } },
    useLayoutEffect() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  const t = (key) => key
  const panel = client.ReliefPanel({ sessionId: 'session-1', t })
  assert.equal(panel.type, 'div')
  assert.equal(panel.props.className, 'wdxp-page')
  assert.equal(typeof panel.children[0][0].type, 'function')
  var tabs = panel.children[0][1]
  assert.equal(tabs.type, 'div')
  assert.equal(tabs.props.role, 'tablist')
  var tabButtons = tabs.children[0]
  assert.equal(tabButtons.length, 2)
  assert.equal(tabButtons[0].props.id, 'wdxp-tab-btw')
  assert.equal(tabButtons[0].props['aria-selected'], true)
  assert.equal(tabButtons[1].props.id, 'wdxp-tab-trace')
  assert.equal(tabButtons[1].props['aria-selected'], false)
  assert.equal(panel.children[0][2].props.id, 'wdxp-pane-btw')
  assert.equal(panel.children[0][2].children[0].type, client.BtwSection)
  assert.equal(panel.children[0][3].props.id, 'wdxp-pane-trace')
  assert.equal(panel.children[0][3].children[0], null)

  const tracePanel = client.ReliefPanel({ sessionId: 'session-1', t, defaultTab: 'trace' })
  var traceTabs = tracePanel.children[0][1].children[0]
  assert.equal(traceTabs[1].props['aria-selected'], true)
  assert.equal(traceTabs[0].props['aria-selected'], false)
  assert.equal(tracePanel.children[0][2].children[0], null)
  assert.equal(tracePanel.children[0][3].children[0].type, client.TraceSection)

  const btw = client.BtwSection({ sessionId: 'session-1', t })
  assert.equal(btw.type, 'div')
  assert.equal(btw.children[0][0].type, 'div')
})
test('a cancelled aside answer is muted, not styled as an error', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)

  const items = [{ id: '1', question: '还能继续吗？', status: 'cancelled', answer: '', error: '已取消' }]
  let calls = 0
  const react = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) {
      calls += 1
      if (calls === 2) return [items, () => {}]
      return [initial, () => {}]
    },
    useEffect() {},
    useRef(value) { return { current: value } },
    useLayoutEffect() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  const tree = JSON.stringify(client.BtwSection({ sessionId: 's1', t: (key) => key }))
  assert.match(tree, /wdxa-note/)
  assert.match(tree, /已取消/)
  assert.doesNotMatch(tree, /wdxa-error/)
})

test('log tab renders its toolbar, hint and empty state before any fetch resolves', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)
  const react = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) { return [initial, () => {}] },
    useEffect() {},
    useRef() { return { current: null } },
    useLayoutEffect() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  const t = (key) => key
  const section = client.TraceSection({ sessionId: 'session-1', t })
  assert.equal(section.props.className, 'wdxp-body')
  const parts = section.children[0]
  const toolbar = parts[0]
  assert.equal(toolbar.props.className, 'wdxl-toolbar')
  const toolbarParts = toolbar.children[0]
  // 状态位 + 清空 + 刷新：三段，都在第一行。
  assert.equal(toolbarParts.length, 3)
  assert.equal(typeof toolbarParts[1].props.onClick, 'function')
  assert.equal(typeof toolbarParts[2].props.onClick, 'function')
  assert.ok(parts[1].props.className.includes('wdxp-note'))
  // 初始是「正在读取…」，不是空白；用量/结构卡片在列表之前，按 key 找。
  const loading = parts.find((part) => part && part.props && part.props.key === 'loading')
  assert.ok(loading)
  assert.equal(loading.children[0], '正在读取…')

  // 没有会话时不给清空按钮：用占位 spacer 保住刷新按钮的位置，
  // 避免空 sessionId 变成「清空全部会话」。
  const emptySection = client.TraceSection({ sessionId: '', t })
  const emptyToolbar = emptySection.children[0][0]
  const emptyParts = emptyToolbar.children[0]
  assert.equal(emptyParts.length, 3)
  assert.equal(emptyParts[1].props.className, 'wdxl-spacer')
  assert.equal(emptyParts[1].props.onClick, undefined)
  assert.equal(typeof emptyParts[2].props.onClick, 'function')
})

test('log tab renders per-model usage stats and the request structure toggle', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)

  const stats = {
    main: {
      provider: 'p', model: 'strong', calls: 2, usageCalls: 2, errors: 0,
      inputTokens: 1234, outputTokens: 567, cacheReadTokens: 900, cacheWriteTokens: 100,
      reasoningTokens: 0, durationMs: 0, avgTtftMs: 850, tokensPerSecond: 42.5, lastAt: 1,
    },
    advisor: {
      provider: 'p', model: 'strong', calls: 1, usageCalls: 1, errors: 0,
      inputTokens: 80, outputTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 0,
      reasoningTokens: 0, durationMs: 0, avgTtftMs: 400, tokensPerSecond: 20, lastAt: 2,
    },
    input: {
      main: {
        kind: 'main', provider: 'p', model: 'strong', systemChars: 100, systemMessages: 1,
        messageCount: 2, messages: [
          { index: 0, role: 'system', chars: 100, blocks: { text: 1 }, tools: '', preview: 'system prompt' },
          { index: 1, role: 'user', chars: 5, blocks: { text: 1 }, tools: '', preview: 'hello' },
        ],
        omitted: 0, roles: { system: 1, user: 1 }, totalChars: 105, attachments: 0,
        tools: { count: 1, names: ['bash'], omitted: 0, chars: 30 },
        toolHistory: { tools: 0, updates: 0 },
        params: { temperature: 0.2, maxTokens: 100, reasoningEffort: '', stop: 0 },
      },
      advisor: null,
    },
    updatedAt: 3,
  }
  let calls = 0
  let structureOpen = false
  const react = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) {
      calls += 1
      if (calls === 1) return [{ status: 'ready', items: [], error: '', stats: stats }, () => {}]
      if (calls === 2) return [null, () => {}]
      if (calls === 3) return ['', () => {}]
      if (calls === 4) return [{}, () => {}]
      if (calls === 5) return [structureOpen, () => {}]
      return [initial, () => {}]
    },
    useEffect() {},
    useRef(value) { return { current: value } },
    useLayoutEffect() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  calls = 0
  structureOpen = false
  const section = client.TraceSection({ sessionId: 's1', t: (key) => key })
  const json = JSON.stringify(section)
  assert.match(json, /主力模型/)
  assert.match(json, /顾问模型/)
  assert.match(json, /p\/strong/)
  assert.match(json, /TTFT/)
  assert.match(json, /缓存读/)
  assert.match(json, /900/)
  assert.match(json, /1\.2k/)
  assert.match(json, /567/)
  assert.match(json, /0\.8 s/)
  assert.match(json, /42\.5/)
  // 用量占比：两种模型共用一个堆叠条，占比按 token 总量（输入+输出+缓存读/写）。
  // 2801 / 105 → 96.4% / 3.6%，总计 2.9k。
  assert.match(json, /用量占比/)
  assert.match(json, /wdxl-shareTrack/)
  assert.match(json, /总计 2\.9k tokens/)
  assert.match(json, /96\.4%/)
  assert.match(json, /3\.6%/)
  assert.match(json, /data-kind":"main"/)
  assert.match(json, /data-kind":"advisor"/)
  assert.match(json, /输入结构（最近一次）/)

  // 展开输入结构：能看到消息预览、工具和参数。
  calls = 0
  structureOpen = true
  const expanded = JSON.stringify(client.TraceSection({ sessionId: 's1', t: (key) => key }))
  assert.match(expanded, /hello/)
  assert.match(expanded, /系统 100 字/)
  assert.match(expanded, /工具：bash/)
  assert.match(expanded, /温度 0\.2/)
})

test('log tab shows dashes for a failed call whose usage carried no tokens', () => {
  // 截图里的场景：顾问调用失败，pi-ai 错误事件带了全 0 的 usage chunk，
  // usageCalls=1 但 token 全是 0。卡片必须显示「—」，不能显示「输入 0」。
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)

  const stats = {
    main: { calls: 0, usageCalls: 0, errors: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, provider: '', model: '', durationMs: 0, avgTtftMs: null, tokensPerSecond: null, lastAt: 0 },
    advisor: {
      provider: 'volc-ap', model: 'deepseek-v4.1-flash',
      calls: 1, usageCalls: 1, usageKnown: false, errors: 1,
      inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
      durationMs: 2300, avgTtftMs: null, tokensPerSecond: null, lastAt: 1,
    },
    input: { main: null, advisor: null },
    updatedAt: 1,
  }
  let calls = 0
  const react = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) {
      calls += 1
      if (calls === 1) return [{ status: 'ready', items: [], error: '', stats: stats }, () => {}]
      if (calls === 2) return [null, () => {}]
      if (calls === 3) return ['', () => {}]
      if (calls === 4) return [{}, () => {}]
      if (calls === 5) return [false, () => {}]
      return [initial, () => {}]
    },
    useEffect() {},
    useRef(value) { return { current: value } },
    useLayoutEffect() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  const section = client.TraceSection({ sessionId: 's1', t: (key) => key })
  const json = JSON.stringify(section)
  // 输入/输出/缓存读三格都必须是「—」，不能出现「输入 0」这种假数字。
  assert.doesNotMatch(json, /输入[^"]*"v"[^}]*0/)
  assert.match(json, /volc-ap\/deepseek-v4\.1-flash/)
  // 找到顾问卡片（wdxl-stat 节点，头部带 volc-ap 模型名），逐格核对值。
  let advisorCard = null
  ;(function collect(node) {
    if (advisorCard !== null || node === null || node === undefined) return
    if (Array.isArray(node)) { node.forEach(collect); return }
    if (typeof node !== 'object') return
    if (node.props && node.props.className === 'wdxl-stat' && JSON.stringify(node).includes('volc-ap')) {
      advisorCard = node
      return
    }
    collect(node.children)
  })(section)
  assert.ok(advisorCard, '顾问卡片要渲染出来')
  const values = []
  ;(function collect(node) {
    if (node === null || node === undefined) return
    if (Array.isArray(node)) { node.forEach(collect); return }
    if (typeof node === 'string') { values.push(node); return }
    if (typeof node === 'object' && node.props) collect(node.children)
  })(advisorCard)
  const inputIndex = values.indexOf('输入')
  assert.ok(inputIndex >= 0, '卡片里要有「输入」标签')
  assert.equal(values[inputIndex + 1], '—', '失败且无真实 usage 时输入显示「—」')
  const outputIndex = values.indexOf('输出')
  assert.equal(values[outputIndex + 1], '—', '输出同样显示「—」')
})

test('accepting a prediction does not permanently dismiss it', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  const start = code.indexOf('function accept()')
  const end = code.indexOf('// Tab 填入', start)
  assert.ok(start >= 0 && end > start)
  const body = code.slice(start, end)
  assert.match(body, /setPrediction\(null\)/)
  assert.doesNotMatch(body, /setDismissed\(/)
})

test('route JSON reader turns 404 and plain text into actionable errors', async () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = { window: { __ModuleLoader__: { load(spec) { loaded = spec } } }, console, setTimeout, clearTimeout, AbortController }
  runInNewContext(code, sandbox)
  const client = loaded.factory((id) => {
    if (id === 'react') return { createElement() {}, useState() {}, useEffect() {}, useRef() {}, useLayoutEffect() {} }
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require: ${id}`)
  })

  await assert.rejects(
    client.readRouteJson({ status: 404, text: async () => 'not found' }),
    (error) => error.code === 'route-missing',
  )
  await assert.rejects(
    client.readRouteJson({ status: 200, text: async () => 'not found' }),
    (error) => error.code === 'invalid-json',
  )
  const parsed = await client.readRouteJson({
    status: 200,
    text: async () => JSON.stringify({ ok: true, data: { items: [] } }),
  })
  // VM 里解析出来的对象原型不同，逐字段断言。
  assert.equal(parsed.ok, true)
  assert.equal(parsed.data.items.length, 0)
})
