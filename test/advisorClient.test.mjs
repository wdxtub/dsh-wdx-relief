import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

function flat(children) {
  const out = []
  for (const child of children ?? []) {
    if (Array.isArray(child)) out.push(...flat(child))
    else out.push(child)
  }
  return out
}

function loadClient(options = {}) {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  let loaded = null
  const sandbox = {
    // 定位 effect 会读 window.innerHeight；补一个可写的 view，
    // __ModuleLoader__ 也挂在它上面。
    window: { __ModuleLoader__: { load(spec) { loaded = spec } }, innerHeight: 900, innerWidth: 1200 },
    console,
    setTimeout,
    clearTimeout,
    AbortController,
  }
  if (options.innerHeight !== undefined) sandbox.window.innerHeight = options.innerHeight
  if (options.innerWidth !== undefined) sandbox.window.innerWidth = options.innerWidth
  if (options.document !== undefined) sandbox.document = options.document
  runInNewContext(code, sandbox)
  assert.ok(loaded)

  const state = []
  const layoutEffects = []
  const refs = []
  const react = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(initial) {
      const index = state.length
      state.push(initial)
      return [initial, (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
    },
    useEffect() {},
    useRef() { const ref = { current: null }; refs.push(ref); return ref },
    useCallback(fn) { return fn },
    useLayoutEffect(effect) { if (options.captureLayout) layoutEffects.push(effect) },
    useSyncExternalStore(subscribe, get) { return get() },
  }
  class SettingsFormModel {
    constructor(scope, specs) { this.scope = scope; this.specs = specs }
    shell() { return { available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false } }
    field(name) {
      const spec = this.specs.find((entry) => entry.field === name)
      return { text: spec ? spec.format(undefined) : '', overridden: false, invalid: false }
    }
    bind(select) {
      const value = select()
      return { getSnapshot: () => value, subscribe: () => () => {} }
    }
    actions() { return { edit() {}, resetField() {}, save() {}, discard() {} } }
    dispose() {}
  }
  const primitives = {
    Switch: function Switch() {},
    Menu: function Menu() {},
    SettingsForm: function SettingsForm() {},
    SettingsFormModel,
    IconChevronDownOutlineRegular: function Chevron() {},
    IconCheckOutlineRegular: function Check() {},
    IconChevronRightOutlineRegular: function ChevronRight() {},
  }
  const client = loaded.factory((id) => {
    if (id === 'react') return react
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    throw new Error(`unexpected require: ${id}`)
  })

  const registrations = []
  let advisorEnabled = true
  const form = {
    getSnapshot: () => ({ status: 'ready', value: { enabled: true, recap: true, defaultTab: 'recaps', advisor: advisorEnabled }, writable: true }),
    subscribe: () => () => {},
    mutate: () => Promise.resolve(true),
  }
  const ctx = {
    configForms: { get: () => form },
    locale: { register: () => () => {}, bind: () => (key) => key },
    effect: (fn) => fn(),
    sidebarRight: { openTab() {} },
    sidebarRightTabs: { register: () => () => {} },
    // 宿主会话服务：设置页优先用它定位「当前会话」。
    get: (name) => (name === 'uiSession' && options.uiSession !== undefined ? options.uiSession : undefined),
    slots: {
      inject: (slot, register) => register(),
      register: (options, component) => { registrations.push({ options, component }); return () => {} },
    },
  }
  client.apply(ctx)
  return {
    client,
    registrations,
    layoutEffects,
    refs,
    view: sandbox.window,
    setAdvisor(next) { advisorEnabled = next },
  }
}

test('advisor chip reads the composer compact signal instead of a guessed breakpoint', () => {
  const code = readFileSync(new URL('../client/client.js', import.meta.url), 'utf8')
  // DSH 在窄模式下给输入框行挂 data-model-compact，并设置两个 CSS 变量；
  // 芯片直接复用这两个信号，主模型一收顾问也收。
  assert.match(code, /data-model-compact/)
  assert.match(code, /--dsh-composer-model-text-display/)
  assert.match(code, /--dsh-composer-model-icon-display/)
  assert.match(code, /wdxa-chipCompactInner/)
  assert.match(code, /\[data-model-compact\] \.wdxa-chip\{width:28px/)
})

test('advisor selection lives on the composer chip, not in the model menu', () => {
  const { registrations } = loadClient()
  assert.equal(registrations.some((entry) => entry.options.id === 'wdx-advisor'), false, 'no advisor row in the model menu')
  const chip = registrations.find((entry) => entry.options.id === 'wdx-advisor-chip')
  assert.ok(chip, 'chip is the single entry')
  assert.equal(chip.options.name, 'conversation.input.right')
})

test('advisor picker opens from the chip with two-row summary (model + reasoning entries)', () => {
  const { client, registrations } = loadClient()
  const picker = registrations.find((entry) => entry.options.id === 'wdx-advisor-picker')
  assert.ok(picker)
  assert.equal(picker.options.name, 'conversation.input.overlay')

  // 芯片的 onClick 就是 openAdvisorPicker；这里直接走同一个入口。
  client.openAdvisorPicker()
  const tree = picker.component({ t: (key) => key })
  // Fragment(style + backdrop) → backdrop → card；react mock 的 Fragment 是每次新建的
  // Symbol，用描述匹配即可。backdrop 在 Fragment children 的第 2 项。
  assert.equal(tree.type.description, 'Fragment')
  const backdrop = tree.children[1]
  assert.equal(backdrop.props.className, 'wdxa-backdrop')
  const card = flat(backdrop.children)[0]
  assert.equal(card.props.role, 'dialog')
  const cardChildren = flat(card.children)

  // 首屏（top 视图）：两行摘要入口「模型 ›」「推理等级 ›」，不直接铺模型列表。
  // 与宿主模型选择器首屏结构一致（menu.model + menu.effort 两行 cell）。
  const list = cardChildren.find((child) => child && child.props && child.props.className === 'wdxa-list')
  assert.ok(list, 'top view has a list container')
  const topChildren = flat(list.children)
  const modelRow = topChildren.find((child) => child && child.props && child.props.key === 'modelRow')
  assert.ok(modelRow, 'top view has a model entry row')
  assert.equal(modelRow.props.className, 'wdxa-entryRow')
  assert.equal(typeof modelRow.props.onClick, 'function', 'model row is clickable')
  const reasoningRow = topChildren.find((child) => child && child.props && child.props.key === 'reasoningRow')
  assert.ok(reasoningRow, 'top view has a reasoning entry row')
  assert.equal(reasoningRow.props.className, 'wdxa-entryRow')
  assert.equal(typeof reasoningRow.props.onClick, 'function', 'reasoning row is clickable')
  // 首屏只有两行入口，没有模型选项或「不用顾问」。
  assert.equal(topChildren.length, 2, 'top view has exactly two entry rows')
})

test('advisor picker flips below the anchor when space above is short', () => {
  // 沙箱里的 view 默认高 900px；定位 effect 读的是它自己的 window.innerHeight。
  const client = loadClient({ captureLayout: true, innerHeight: 900 })
  const { layoutEffects, refs, view } = client
  const picker = client.registrations.find((entry) => entry.options.id === 'wdx-advisor-picker')

  function mount(anchorTop) {
    layoutEffects.length = 0
    refs.length = 0
    // store 有去重，重复点击是空操作，所以只在打开时调用一次。
    client.client.openAdvisorPicker()
    const classes = new Set()
    const backdrop = {
      classList: {
        toggle(name, force) { if (force) classes.add(name); else classes.delete(name) },
        remove(name) { classes.delete(name) },
        contains(name) { return classes.has(name) },
      },
      getBoundingClientRect: () => ({ top: anchorTop, bottom: anchorTop, left: 40, right: 900 }),
    }
    const card = { style: {} }
    picker.component({ t: (key) => key })
    assert.equal(layoutEffects.length, 1, '打开时应注册一个定位用的 layout effect')
    // ref 注册顺序：cardRef 先、backdropRef 后。
    assert.equal(refs.length, 2)
    refs[0].current = card
    refs[1].current = backdrop
    layoutEffects[0]()
    return { card, classes }
  }

  // 上方空间充足（700 - 16 ≥ 200）→ 照旧向上弹，按 520px 上限。
  const roomy = mount(700)
  assert.equal(roomy.card.style.maxHeight, '520px')
  assert.ok(!roomy.classes.has('wdxa-backdropBelow'), '上方够时不翻方向')

  // 两侧都够但上方更大时不翻（300-16=284 ≥ 200，仍是向上、按上方限高）。
  const preferAbove = mount(300)
  assert.equal(preferAbove.card.style.maxHeight, '284px')
  assert.ok(!preferAbove.classes.has('wdxa-backdropBelow'))

  // 新对话输入框在屏幕中间附近：上方不足 200px → 翻到输入框下方弹。
  const tight = mount(120)
  assert.equal(tight.card.style.maxHeight, '520px', '下方空间 764，取 520 上限')
  assert.ok(tight.classes.has('wdxa-backdropBelow'))

  // 窗口很矮、下方也放不下 520 → 翻到下方但按下方空间限高。
  view.innerHeight = 300
  const cramped = mount(100)
  assert.equal(cramped.card.style.maxHeight, '184px', '300 - 100 - 16')
  assert.ok(cramped.classes.has('wdxa-backdropBelow'))

  // 两个方向都几乎没空间 → 保底 160px，保证「不用顾问」还看得见。
  view.innerHeight = 200
  const tiny = mount(120)
  assert.equal(tiny.card.style.maxHeight, '160px')
})

test('advisor picker hangs off the advisor chip, not the top of the screen', () => {
  // 弹层优先贴着顾问芯片；这里两个入口都给，验证用的是芯片自己的 rect。
  function fakeDocument(chipRect) {
    const trigger = { getBoundingClientRect: () => chipRect }
    const label = { closest: () => trigger }
    const card = { querySelector: () => label }
    const chip = { getBoundingClientRect: () => chipRect }
    return {
      querySelectorAll(selector) {
        return selector === '[data-wdx-advisor-chip]' ? [chip] : [card]
      },
    }
  }

  function mountWithChip(chipRect, anchorTop) {
    const client = loadClient({ captureLayout: true, document: fakeDocument(chipRect) })
    const { layoutEffects, refs, view } = client
    view.innerHeight = 900
    view.innerWidth = 1200
    const picker = client.registrations.find((entry) => entry.options.id === 'wdx-advisor-picker')
    client.client.openAdvisorPicker()
    const classes = new Set()
    const backdrop = {
      classList: { toggle() {}, remove(name) { classes.delete(name) }, contains: (name) => classes.has(name) },
      getBoundingClientRect: () => ({ top: anchorTop, bottom: anchorTop, left: 40, right: 900 }),
    }
    const card = { style: {} }
    picker.component({ t: (key) => key })
    refs[0].current = card
    refs[1].current = backdrop
    layoutEffects[0]()
    return card
  }

  // 牌在输入框右下、离顶足够：贴着芯片右缘向上弹。
  const above = mountWithChip({ top: 560, bottom: 592, right: 880, left: 700 }, 500)
  assert.equal(above.style.width, '260px')
  assert.equal(above.style.right, '20px', '弹层右缘对齐芯片')
  assert.equal(above.style.left, 'auto')
  assert.equal(above.style.maxHeight, '488px', '锚点到芯片顶 488px')
  assert.equal(above.style.bottom, '-52px')
  assert.equal(above.style.top, '')

  // 芯片靠近窗口顶、上方放不下：翻到芯片下方。
  const below = mountWithChip({ top: 220, bottom: 252, right: 880, left: 700 }, 200)
  assert.equal(below.style.top, '60px', '252 + 8 - 200')
  assert.equal(below.style.bottom, '')
  assert.equal(below.style.maxHeight, '520px', '下方 636 被 520 上限截住')
})

function settingsSnapshot(overrides = {}) {
  return {
    writable: true,
    saving: false,
    enabled: { text: 'true', overridden: false },
    recap: { text: 'true', overridden: false },
    recapProgress: { text: 'true', overridden: false },
    recapStallSeconds: { text: '600', overridden: false },
    pendingTurns: { text: '3', overridden: false },
    recapActivity: { text: 'false', overridden: false },
    recapJobs: { text: 'true', overridden: false },
    advisor: { text: 'true', overridden: false },
    advisorMode: { text: 'periodic', overridden: false },
    advisorInterval: { text: '10', overridden: false },
    defaultTab: { text: 'recaps', overridden: false },
    verbosity: { text: 'low', overridden: false },
    actionable: { text: 'true', overridden: false },
    eli5: { text: 'true', overridden: false },
    style: { text: 'default', overridden: false },
    customInstructions: { text: '', overridden: false },
    toolRepair: { text: 'true', overridden: false },
    toolRepairJson: { text: 'true', overridden: false },
    toolRepairLang: { text: 'zh', overridden: false },
    toolRepairMaxCorrections: { text: '2', overridden: false },
    toolRepairDebugLog: { text: 'false', overridden: false },
    ...overrides,
  }
}

function walkElements(tree, visit) {
  ;(function walk(node) {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    visit(node)
    for (const child of node.children || []) walk(child)
  })(tree)
}

test('settings page exposes the advisor switch, mode and interval with a step suffix', () => {
  const { client } = loadClient()
  const tree = client.BundleSettingsPage({
    view: 'full',
    t: (key) => key,
    useSettings: (select) => select(settingsSnapshot()),
    edit() {},
    resetField() {},
  })
  const serialized = JSON.stringify(tree)
  assert.ok(serialized.includes('顾问'))
  assert.ok(serialized.includes('审阅间隔'))
  assert.ok(serialized.includes('顾问介入方式'))
  assert.ok(serialized.includes('步'))
})

test('select menus hand the host Menu a label for every item', () => {
  const { client } = loadClient()
  const tree = client.BundleSettingsPage({
    view: 'full',
    t: (key) => key,
    useSettings: (select) => select(settingsSnapshot()),
    edit() {},
    resetField() {},
  })
  // 测试里的 React 只是记录 createElement，不会递归调用组件；这里手动
  // 展开 SelectField，才能看到它交给宿主 Menu 的 items。
  const selectFields = []
  walkElements(tree, (node) => {
    if (typeof node.type === 'function' && node.type.name === 'SelectField') selectFields.push(node)
  })
  const menus = []
  for (const field of selectFields) {
    walkElements(field.type(field.props), (node) => {
      if (typeof node.type === 'function' && node.type.name === 'Menu') menus.push(node)
    })
  }
  assert.ok(menus.length >= 5, 'the form renders its selects through the host Menu')
  for (const menu of menus) {
    for (const item of menu.props.items) {
      assert.notEqual(item.label, undefined, `menu item "${item.id}" has no label`)
      assert.notEqual(item.label, null, `menu item "${item.id}" label is null`)
    }
  }
  // 顾问模型目录里的「无」只有 text，没有 label；宿主 Menu 只认 label，
  // 漏补时菜单能打开但每行空白。
  const advisorMenu = menus.find((menu) => menu.props.items.some((item) => item.id === 'advisor-placeholder'))
  assert.ok(advisorMenu, 'advisor model select is a menu')
  assert.equal(advisorMenu.props.items[0].label, '无（不使用顾问）')
})

test('advisor mode and interval stay editable while the advisor switch is off', () => {
  const { client } = loadClient()
  const tree = client.BundleSettingsPage({
    view: 'full',
    t: (key) => key,
    useSettings: (select) => select(settingsSnapshot({
      advisor: { text: 'false', overridden: false },
    })),
    edit() {},
    resetField() {},
  })
  const selectFields = []
  const numberFields = []
  walkElements(tree, (node) => {
    if (typeof node.type !== 'function') return
    if (node.type.name === 'SelectField') selectFields.push(node)
    if (node.type.name === 'NumberField') numberFields.push(node)
  })
  const modeMenus = []
  for (const field of selectFields) {
    if (field.props.title !== '顾问介入方式') continue
    walkElements(field.type(field.props), (node) => {
      if (typeof node.type === 'function' && node.type.name === 'Menu') modeMenus.push(node)
    })
  }
  const intervalInput = []
  for (const field of numberFields) {
    if (field.props.max !== 100) continue
    walkElements(field.type(field.props), (node) => {
      if (node.type === 'input' && node.props.type === 'number') intervalInput.push(node)
    })
  }
  assert.equal(modeMenus.length, 1)
  assert.equal(modeMenus[0].props.anchor.props.disabled, false, 'mode select is not locked by the advisor switch')
  assert.equal(intervalInput.length, 1)
  assert.equal(intervalInput[0].props.disabled, false, 'interval input is not locked by the advisor switch')
})


test('advisor chip always shows the state once the catalog is known', () => {
  const view = loadClient().client.advisorChipView
  // 目录还没回来：不出现，避免开机闪一下错误状态。
  assert.equal(view({ hasData: false, failed: false, enabled: true, selectedName: '' }, (key) => key), null)

  // 目录读取失败且从来没有过数据：芯片变成失败态，点一下能重试，不留空白。
  const failed = view({ hasData: false, failed: true, enabled: true, selectedName: '' }, (key) => key)
  assert.equal(failed.state, 'error')
  assert.equal(failed.value, '读取失败')
  assert.ok(failed.title.includes('点一下重试'))

  // 顾问关着、也没存过选择（默认状态）：芯片仍在，显示「关闭」，这是选顾问的入口。
  const offEmpty = view({ hasData: true, enabled: false, selectedName: '' }, (key) => key)
  assert.equal(offEmpty.state, 'off')
  assert.equal(offEmpty.value, '未启用')
  assert.ok(offEmpty.title.includes('还没选模型'))

  // 开着且有模型：蓝点 + 模型名。
  const on = view({ hasData: true, enabled: true, selectedName: 'M4 High' }, (key) => key)
  assert.equal(on.state, 'on')
  assert.equal(on.value, 'M4 High')
  assert.ok(on.title.includes('当前顾问'), 'aria/title names the current advisor')

  // 开了但还没选：黄色状态点 + 「不用顾问」，不显示「顾问」前缀。
  const unselected = view({ hasData: true, enabled: true, selectedName: '' }, (key) => key)
  assert.equal(unselected.state, 'unselected')
  assert.equal(unselected.value, '未选顾问')
  assert.equal(unselected.showLabel, false)
  assert.equal(on.showLabel, true, '选中模型时芯片仍带「顾问」前缀')

  // 关着但存过选择：灰点 + 模型名，点一下能查看 / 换回。
  const off = view({ hasData: true, enabled: false, selectedName: 'M4 High' }, (key) => key)
  assert.equal(off.state, 'off')
  assert.equal(off.value, 'M4 High')
  assert.ok(off.title.includes('顾问已关闭'))

  // 开着、但选中的就是主模型：用警告色点明「不会审阅」，不能只显示蓝色「开」。
  const same = view({ hasData: true, enabled: true, selectedName: 'M4 High', sameAsMain: true }, (key) => key)
  assert.equal(same.state, 'same')
  assert.equal(same.value, 'M4 High')
  assert.ok(same.title.includes('不会审阅'))
})

test('the chip toggles the picker closed instead of reopening it', () => {
  const { client, registrations } = loadClient()
  const picker = registrations.find((entry) => entry.options.id === 'wdx-advisor-picker')
  client.openAdvisorPicker()
  assert.ok(picker.component({ t: (key) => key }), 'first click opens the picker')
  client.toggleAdvisorPicker()
  assert.equal(picker.component({ t: (key) => key }), null, 'second click closes it')
  client.toggleAdvisorPicker()
  assert.ok(picker.component({ t: (key) => key }), 'third click opens it again')
})

test('immediate advisor writes expose a pending-settings flush', async () => {
  const { registrations } = loadClient()
  const config = registrations.find((entry) => entry.options.name === 'plugins.bundle.config')
  const injected = config.options.inject()
  assert.equal(typeof injected.flushSettings, 'function')
  // 没有暂存改动时直接放行，不调用 save。
  assert.equal(await injected.flushSettings(), true)
  const picker = registrations.find((entry) => entry.options.id === 'wdx-advisor-picker')
  assert.equal(typeof picker.options.inject('session-1').flushSettings, 'function')
})

test('consecutive no-concerns reviews fold into one group across wait rows', () => {
  const { client } = loadClient()
  const review = (id, step, turn = 1) => ({
    id, at: id, kind: 'advisor', event: 'skip', noConcerns: true, sessionId: 's', turn, step,
  })
  const items = [
    review(10, 41),
    review(9, 31),
    { id: 8, at: 8, kind: 'advisor', event: 'wait', sessionId: 's', turn: 1, step: 30 },
    review(7, 21),
    review(6, 11),
    { id: 5, at: 5, kind: 'advisor', event: 'done', sessionId: 's', turn: 1, step: 1 },
  ]
  const folded = client.foldNoConcerns(items)
  assert.equal(folded.groups.length, 1)
  assert.equal(folded.groups[0].items.length, 4)
  assert.deepEqual([...folded.groups[0].items.map((item) => item.id)], [6, 7, 9, 10])
  assert.equal(folded.groups[0].newest.id, 10)
  assert.equal(folded.groups[0].key, 'fold-6')
  assert.deepEqual([...folded.folded], [6, 7, 9])
})

test('advice, failures and turn changes break the no-concerns fold', () => {
  const { client } = loadClient()
  const review = (id, step, turn = 1, event = 'skip') => ({
    id, at: id, kind: 'advisor', event, noConcerns: event === 'skip', sessionId: 's', turn, step,
  })
  // 最新在前：建议把两组断开。
  const splitByAdvice = [
    review(4, 41),
    review(3, 31),
    review(2, 21, 1, 'done'),
    review(1, 11),
    review(0, 1),
  ]
  const first = client.foldNoConcerns(splitByAdvice)
  assert.equal(first.groups.length, 2)
  assert.deepEqual([...first.folded], [0, 3])

  // 换轮次不合并。
  const acrossTurns = [review(5, 31, 2), review(4, 21, 2), review(3, 11, 1), review(2, 1, 1)]
  const second = client.foldNoConcerns(acrossTurns)
  assert.equal(second.groups.length, 2)

  // 只有一条没有意见时不折。
  const single = client.foldNoConcerns([review(6, 11), { id: 7, at: 7, kind: 'recap', event: 'done' }])
  assert.equal(single.groups.length, 0)
  assert.equal(single.folded.length, 0)
})

test('repeated identical review advice folds to the latest review', () => {
  const { client } = loadClient()
  const review = (seq, step, at, summary) => ({
    id: seq, seq, kind: 'advisor', turn: 1, step, at, summary, provider: 'p', model: 'm', modelName: 'M', steps: 10, durationMs: 1000,
  })
  const items = [
    review(4, 31, 4, '同一建议'),
    review(3, 21, 3, '同一建议'),
    review(2, 11, 2, '另一建议'),
    review(1, 1, 1, '同一建议'),
  ]
  const folded = client.foldReviewAdvice(items)
  assert.equal(folded.length, 3)
  assert.equal(folded[0].step, 31)
  assert.equal(folded[0].foldCount, 2)
  assert.equal(folded[0].foldFirstStep, 21)
  assert.equal(folded[0].foldLastStep, 31)
  assert.equal(folded[1].summary, '另一建议')
  assert.equal(folded[2].step, 1)
  assert.equal('foldCount' in folded[2], false)

  // 只有一条时清掉旧的折标记，避免切换筛选后还显示 ×N。
  const stale = client.foldReviewAdvice([items[0]])
  assert.equal('foldCount' in stale[0], false)

  // 进度条目不打断同一建议的连续，也不会被删掉。
  const withProgress = [
    review(3, 31, 3, 'A'),
    { id: 9, seq: 9, kind: 'progress', turn: 1, at: 9, summary: '进度' },
    review(2, 21, 2, 'A'),
  ]
  const mixed = client.foldReviewAdvice(withProgress)
  assert.equal(mixed.length, 2)
  assert.equal(mixed[0].foldCount, 2)
  assert.equal(mixed[1].kind, 'progress')
})

test('advisor status chip is registered on the composer tool row', () => {
  const { registrations } = loadClient()
  const chip = registrations.find((entry) => entry.options.id === 'wdx-advisor-chip')
  assert.ok(chip, 'chip must be registered')
  assert.equal(chip.options.name, 'conversation.input.right')
  assert.equal(typeof chip.component, 'function')
  // 只是注册，不打开模型菜单也要有渲染入口（目录预热由 overlay 里的常驻组件负责）。
  const styleHost = registrations.find((entry) => entry.options.id === 'wdx-advisor-status')
  // 常驻组件把顾问这一组 CSS 挂进 DOM：模型菜单行和芯片都靠它，不能只在浮层里挂。
  const tree = styleHost.component({ t: (key) => key })
  assert.equal(tree.props.scope, 'advisor')
})

test('advisor settings page follows the host current session, not the last chip', () => {
  const { registrations } = loadClient({
    uiSession: {
      adapter: {
        current: {
          getSnapshot: () => ({ key: 'session-ui' }),
          subscribe: () => () => {},
        },
      },
    },
  })
  const configPage = registrations.find((entry) => entry.options.name === 'plugins.bundle.config')
  assert.ok(configPage, 'config page registered')
  const injected = configPage.options.inject()
  assert.equal(injected.activeSession(), 'session-ui')
})
