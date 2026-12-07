# WDX Relief 开发与验证

![0.3.0 的插件配置页](bundle-config.webp)

> 截图为 0.3.0；0.3.1 起配置页改为「先编辑、再保存」，底部会多出保存按钮。

> 每个开关「凭什么减负」的判断依据见 [research.md](research.md)（研发心智负担调研纪要）。

## 独立 web profile 安装

```bash
export DSH_HOME=/tmp/dsh-relief-dev
dsh web --no-open --port 0          # 首次会生成 profile
dsh plugin --profile web add link:/path/to/dsh-wdx-relief
```

把 `dsh-wdx-relief` 加进 `$DSH_HOME/profiles/web/package.json` 的
`dsh.profile.bundles`（放在 `@deepseek-ai/dsh-web-app` 之后），重启 `dsh web`。

## 配置页在哪里

配置页通过 `ctx.slots.inject('plugins.bundle.config', …)` 注册，key 是包名 `dsh-wdx-relief`；
`dsh.client.inject` 因此声明 `@deepseek-ai/dsh-client-ui-plugin-manager`；同时保留
`@deepseek-ai/dsh-client-ui-settings`（`configForms` 的提供方）和 `@deepseek-ai/dsh-client-ui-sidebar-right`
（右侧栏页面与 `sidebarRightTabs` 的提供方）。插件管理页加载后，bundle 页面在 README 下方渲染这个 keyed slot；插件关闭时
整个浏览器半身卸载，配置页也随之消失。

所有字段都是 Host `Config` 的 `.volatile()` 引用。客户端用
`SettingsFormModel(ctx.configForms.get('wdx-relief'), …)` 暂存编辑，点 **保存** 才通过
`form.mutate()` 写入；离开页面会丢弃未保存草稿。写入落到 profile 的 `cordis.patch.yml`，
HMR 生效。

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 输入框预测开关 |
| `recap` | `true` | 语义摘要开关：每轮用选定的摘要模型写「现在到哪」 |
| `recapProgress` | `true` | 实时进度开关：按设置的间隔（默认 10 分钟）把一条这个时间窗的思路摘要合并进「会话回顾」；用选定的模型写成，失败退回只说动作的本地摘要 |
| `recapJobs` | `true` | 后台任务进度开关：本轮结束或停在等回答、后台任务还在跑时，读它的最新输出并结合本轮上下文写一条说明，按同一间隔更新；只在有新输出时更新 |
| `recapStallSeconds` | `600` | 进度记录间隔（秒），60–3600 |
| `pendingTurns` | `3` | 「待跟进」窗口：最近 N 轮，1–20；高级设置 |
| `recapActivity` | `false` | 活动流水开关：读文件 / 跑命令 / 改代码，本地生成 |
| `recapModel` | `''` | 摘要与进度的必选模型（`provider/model`）缺省值。设置页下拉选择存在本地 `recap-model.json` 并即时生效；这里留空时 Host 取模型目录第一个 |
| `recapModelChain` | `''` | 失败后备选（可选）：设置页是下拉，存一条 `provider/model`；兼容手写多条（按顺序再试） |
| `defaultTab` | `recaps` | 右侧栏面板默认 Tab：`recaps` / `btw`（旧值 `untouched` 仍被 schema 接受，仅为兼容旧配置；界面不提供，实际按 `recaps` 处理） |
| `verbosity` | `low` | `low` / `medium` / `high`（旧值 `model` 仍兼容） |
| `actionable` | `true` | 便于行动：先结果/下一步、保留风险 |
| `eli5` | `true` | 默认用 ELI5 的方式说话，用户要求时再深入讲解 |
| `style` | —（未设置） | `default` / `professional` / `friendly` / `blunt` / `follow`；未设置时按旧字段 `writingStyle` / `baseStyle` 推断，都没有则取 `default` |
| `customInstructions` | `''` | 最多 2000 字 |
| `toolRepair` | `true` | 工具调用泄漏守卫总开关 |
| `toolRepairJson` | `true` | 参数 JSON 损坏自动重发：工具调用参数非法时追加纠正、重试这一步 |
| `toolRepairLang` | `zh` | 修复提示语言：`zh` / `en` |
| `toolRepairMaxCorrections` | `2` | 每轮最多自动纠正几次；`0` 关闭自动纠正 |
| `toolRepairDebugLog` | `false` | 输出工具调用修复的诊断日志 |

「工具调用守卫」分组顶层有两个开关（泄漏守卫、参数 JSON 损坏自动重发）；修复提示语言、每轮最多纠正次数、诊断日志收进「高级」折叠，改动即时生效。

旧版本的 `writingStyle` / `baseStyle` 仍保留在 schema 里做迁移：没有 `style` 时，`writingStyle: true` 映射为 `follow`，`baseStyle` 的 professional/friendly/blunt 映射到同名风格；设置页只写新的 `style`。

bundle 层只声明入口和输入层的开关，其余字段由 schema 默认值提供：

```yaml
- insert:
    - id: wdx-relief
      name: dsh-wdx-relief
      config:
        enabled: true
        recap: true
        recapProgress: true
        recapJobs: true
        recapStallSeconds: 600
        pendingTurns: 3
        defaultTab: recaps
        toolRepair: true
        toolRepairJson: true
        toolRepairLang: zh
        toolRepairMaxCorrections: 2
        recapActivity: false
```

## 输入预测

1. 客户端注册在 `conversation.input.overlay`，观察 `useSession.running`、`useInput` 和设置；
   空闲、空输入时以 350ms 防抖请求 `POST /api/wdx-relief/predict`。
2. Host 用 `ctx.sessions.get(sessionId).deriveMessages()` 取最近几轮真人用户/助手文本，
   要求最后一条是助手消息；用 `agentDefaultModel` 的最低推理档位生成一条短句。
   提问框（`ask_user_question`）的问答会还原成「助手（提问）」「用户（回答）」两行：前台回答在
   工具结果的 `{"answers":[…]}` 里，排队回答是 `source.kind === 'user-question-reply'` 的用户消息；
   不还原的话，最近几轮看起来就像助手没问过就把事做完了（例如刚写完 11 条，预测却以为用户还没确认）。
3. 结果按 `session.seq` 缓存；客户端把灰字绝对定位到 `[data-composer-input]` 的文字起点，
   Tab 通过标准 prop `inputActions.setDraft()` 写入 Lexical 编辑器。
   这条 Codex 式体验依赖 composer 的布局矩形，是本插件已知的 DOM 耦合点。

## 输入框上的一行

这一行是**逐轮**的，不是会话级的；它回答「这一轮在做什么、到哪了」。四个开关，默认开三个（实时进度、语义摘要、后台任务进度；活动流水默认关）：

| 片段 | 来源 | 成本 |
|---|---|---|
| 实时进度 | `session.binding.eventSource` 里的时间戳与阶段；每 `recapStallSeconds`（默认 600 秒）没给用户回复记一条 | 本地，零调用 |
| 活动流水 | 同一窗口里的 `tool/call`、`tool/result`、步骤事件 | 本地，零调用 |
| 语义摘要 | `POST /api/wdx-relief/recap`，Host 用选定的摘要模型概括最近一轮 | 每轮一次模型调用 |

这一行只回答「这一轮在做什么、到哪了」，永不进入模型上下文。状态语义：蓝=运行中（只留脉冲点，不复述过程行已有的动作与耗时）、绿=完成、红=出错或拦截、橙=等你反馈或卡住、灰=取消或中断；异常态在点后仍写一句原因。进度计时的锚点是「距上一次给用户的正文回复」：工具调用和思考不重置它。行上摘要表示「最后一次记下来的进展」，过期会明说（「已 N 分没更新」），不让旧时间点冒充当前状态；页面不在前台时由 Host 兜底补本地进度（去重键与客户端一致）。具体阈值、去重、兜底与过期判定都由 `test/progressWatch.test.mjs`、`test/recap.test.mjs` 和 `src/progressWatch.js` 的导出常量保证，这里不重复。

1. 固定注册在 `conversation.input.dock`（输入框上方），不再提供上下位置选项。
2. 活动流水只读 `ctx.sessions.binding(sessionId).eventSource`；窗口变化时 React
   重算。**不写会话、不写命令日志、不注入 prompt**。
3. 摘要门限是刻意不暴露的实现常量（`minTurns` 1、Jaccard 0.9、词预算 40，见
   `src/recap.js` 导出与 `test/recap.test.mjs`）：参数一多用户不会调，只会关掉。
4. 模型链：`recapModel` → 可选 `recapModelChain` → 本地摘要。**没有自动挑便宜模型，
   也不追加默认模型**；只有模型目录完全读不出来才退到部署默认模型。调用前取最低
   推理档、输出预算 2048 token（推理模型的思考与正文共用 `maxTokens`，预算太紧会把
   正文挤成空）；半句、`finish: length`、超时都按失败处理并重试/换候选。这些由
   `test/recap.test.mjs` 覆盖。
5. 摘要在 Host 的 `turn/end` 上生成快照，不依赖面板在前台；子会话
   （`header.origin === 'subagent'`）跳过。
6. 「摘要与进度模型」必选下拉、选完立即生效（写本地 `recap-model.json`，不走
   设置表单保存），是为了绕开 Host 配置 schema 的版本差异；`recapModel` Config
   只是缺省值。
7. 进度按 `(sessionId, turn, anchor, bucket)` 去重，刷新页面不重复；只有档位刚
   跨过去才记，避免切回会话时补出两条只隔一分钟的记录。判定见
   `test/progressWatch.test.mjs`。

这一行不读工作区文件，也不解释长报告的全部细节；它只概括最近一轮的要求与结果。
语义摘要走 `ctx.llm.stream`，不 append 消息、不进入下一次模型请求。

## 旁问

旁问不再是 composer 命令，而是右侧栏 WDX Relief 页面的「旁问」Tab；面板默认落在「会话回顾」，可在设置里改。

- 输入框和 composer 使用同一套视觉：圆角卡片、底部模型位、右侧圆形发送/停止按钮。按 <kbd>⌘/Ctrl + Enter</kbd> 也可以发送。
- 底部模型位来自会话级模型目录（`ctx.modelDirectories`）。默认跟随当前会话模型；选中别的模型只影响这次旁问，**不会改变主会话模型**。宽度不够时模型名收成数据图标，只保留图标和下拉箭头。
- 客户端调用 `POST /api/wdx-relief/btw`（body: `sessionId` + `question`，可选 `provider` / `model`）。有面板传来的模型时用它，没传时用
  `ctx.agents.get(sessionId).model.current()`，没有实时 agent 时退回默认模型。
- 背景只取 `session.deriveMessages()` 的最近 6 条真人用户/助手文本，限制总长度。
- **不写会话、不写命令生命周期、不 append 消息**：这次问答不会出现在 transcript，也不会进入下一次模型请求。
- 回答仅存在面板内存里，关闭面板或切换会话就清空；正在回答时可以停止，Host 侧超时 30 秒。
- 没有打开会话时显示「先打开一个会话」，不发送请求。
- 如果运行中的 Host 还没加载新路由，面板会提示「旁问路由还没加载……到设置页点『重载插件并重试』」，而不是裸露 HTTP 404。

## 右侧栏 WDX Relief 页面

插件在右侧栏注册一个独立页面（`sidebarRightTabs.register`，`kind: wdx-relief`），入口和 WDX Git 一样出现在右侧栏的工具列表（`guide.order 35`）；会话顶栏还注册一个 26px 的图标（`conversation.session.header.utilities`，`order 12`，紧跟 WDX Git 的 11），点击直接打开这个页面。页面用两个 Tab：「会话回顾」、「旁问」，默认显示「会话回顾」（`defaultTab` 可改为 `btw`）。

### 会话回顾、分组与筛选

- 按轮次分组：同一轮的进度记录和那一轮的摘要放在一组，组头显示「第 N 轮」、进度/摘要条数、结束时间和这一轮时长（如 10:32 · 30 分）。开始时间由进度记录的 `at - elapsedMs` 反推，摘要只能给出结束时间。
- 组可以展开 / 折叠；默认展开最新一轮，点击组头切换。旧记录没有 turn 时归到「更早的记录」。
- 支持「最新在前 / 最早在前」：组和组内记录一起反转；每条记录仍带自己的时间。选「最早在前」时，一轮里的阅读顺序是几次进度在前、摘要收尾。
- 行首状态色点和输入框那行统一：进度=蓝、摘要=绿、本地摘要=橙，组头「待跟进」是橙点加文字；顶部按「全部 / 摘要 / 进度 / 待跟进」筛选，按钮带当前数量；进度行右侧把时间排在上面、累计时间窗以小字排在下面（第 2 条是「1–20 分」，展开详情里保留「第 1–20 分」的完整说法）；展开后是轮次、总耗时、未回复时长、步数和这段动作清单（不带命令参数）。
- **待跟进**：最近 `pendingTurns` 轮（默认 3，1–20，收在设置页「输入框上的一行 → 高级」）里，如果某轮停在助手提问（摘要记录 `kind: question` 或 `question` 非空），或者回复/摘要以「下一步 / 接下来 / 需要你 / 请你 / 等你」开头，组头标「待跟进」，可用「待跟进」筛选只看这些轮次；正在跑的当前轮不标（它还没结束），已经结束的上一轮即使会话在跑也保留标记。判断用的是事件窗口里的**当前轮次**，不是历史里最大的 turn。这个标记只读当前会话的摘要记录，不扫其他会话、不调用模型。
- 打开期间每 30 秒静默刷新一次（不闪骨架屏），也可以手动「刷新」；「清空」会先问一次，确认后删掉当前会话的全部摘要和进度记录。
- 输入框上方那一行收起时只放状态、进度、摘要和后台任务，不含本轮要求；点「▾」在原位展开后，行内只剩状态和进度，回复原文、摘要全文、后台任务和动作放进下面的详情块完整显示，再点「▴」收起。点「›」跳进来时落到「全部」筛选、自动展开这一轮并滚到它，同时立刻重读历史、1.5 秒和 5 秒再各补一次——面板原先只在打开、轮次结束和每 30 秒重读，跳转只改筛选不重读，摘要又是 Host 异步生成的，所以刚写完的那一轮有时在面板里看不到。
- 进度摘要和语义摘要共用同一个选定模型（加可选备选），模型失败时退回本地摘要；两者共用同一份历史，最多 300 条。

## 回复风格

Host 在 `ctx.systemPrompt` 注册：

```js
{
  name: 'wdx-relief:reply-style',
  order: 10300,
  interpolate: false,
  text: () => buildStylePrompt(config),
}
```

`buildStylePrompt` 只输出生效项：默认开启的长度、便于行动、ELI5 与风格都会写进 prompt，关掉的项不出现；
开头加一段“只影响表达方式”的说明。自定义指令最多 2000 字；
`interpolate: false` 让其中的 `{{...}}` 保持字面量，避免 prompt 装配报错。

「便于行动」规则改编自 `agent-configs-skills/skills/i-have-adhd`（MIT）：开头给结果/下一步、
按内容比例组织（句 > 段 > 清单）、保留风险与失败条件、不复述、
不把已获授权的工作交回用户。

「ELI5 模式」默认开启，只注入一句「默认用 ELI5 的方式和我说话，如果我要求则深入讲解」；
关掉后这句完全不出现，其余长度、风格、自定义指令不受影响。

## 工具调用泄漏守卫

解决一类静默失败：模型把工具调用**直接写成正文**（`<tool_call>` / `<function=NAME>` / `<parameter=NAME>`，
或 `<invoke>` / `<parameter>`、`antml:` 前缀），这一步没有任何工具卡，agent loop 见 `toolCalls.length === 0`
返回 `{kind:'completed'}`，turn 像「已完成」一样关闭。尤其在 strata 引擎 serve 的模型上出现过：
信封落在正文里，对话直接结束，既不执行也不报错。

实现移植自 `@irwdone/dsh-tool-call-leak-fix`（MIT），并按本插件的 volatile Config 语义改造（每次事件实时读配置）：

- 纯检测核心在 `src/toolCallDetect.js`：零依赖、pure、永不抛错；结构分析前先做影子拷贝，
  剥掉命名空间前缀，并把 strata 方言（`tool_call` → `invoke`、`function` → `parameter`）折成同一种标记，
  所以配对、截断、尾部重复、头部开场等规则复用同一套逻辑。
- 宿主接线在 `src/toolCallRepair.js`，五个机制各挂一个已核实的接缝：
  - **M2** `tools/pre-execute`：分发前扫描参数，尾部结束序列增殖 / 结构截断且体量够大（≥2000 字符或 ≥20 行）
    就拒绝并给出可操作原因；声明了必填参数却收到 `{}` 也拒。
  - **M3** `tools/post-execute`：写入类工具自报空转（`noop:true`、`status:"noop"`、带内容却 `written:0`）时补一条提示。
  - **M4** `session/event` + `agent/turn-stopping`：某步损坏**且**该步没有任何工具调用时，在 turn 即将关闭时
    `agent.inject()` 一条纠正，让 turn 不关闭、同一轮内重发；第一次讲原因并要求小块重试，第二次更硬更短；
    每轮次数由 `toolRepairMaxCorrections` 限制（默认 2），到顶即停。
  - **M7** `agent/pre-step`：fork 会话首步前注入一次简报，把继承来的孤立调用标记标为损坏、不要模仿。
  - **M8** `agent/request-error`：适配器把「工具调用参数不是合法 JSON」报成 `MALFORMED_RESPONSE`
    （`Tool call "bash": Unterminated string in JSON ...`），Host 记一条失败 attempt、整轮直接报错。
    这一步由守卫接管：先按 `surfaceOp: 'append'` 往会话追加一条 runtime-context 纠正（不要假设调用已生效、
    拆成更小的块重发），再返回 `{ kind: 'retry' }` 让 Host 重试；重试请求从会话日志重新派生，所以能看到这条纠正。
    第二次换成更短更硬的提示，次数同样受 `toolRepairMaxCorrections` 限制。监听器用 `prepend: true` 注册，
    避免配置过的 provider 重试策略先用一次无提示的退避把失败吃掉。只认带 `Tool call "NAME":` 和 JSON 解析细节的形状；
    传输层的 `MALFORMED_RESPONSE`（SSE 帧损坏、流被截断）仍交给 Host 的重试策略。
  - **M9** 会话 surface 替换：把损坏那一步在模型可见面上遮蔽成一条说明（日志保留原始事件），零模型调用；
    先用自建探针节点自检 `surfaceOp.replace` 语义，自检失败整个会话故障关闭。
- 消息用生产者自有 source kind（`runtime-context` / `plugin:dsh-wdx-relief`），符合 v4 session 格式。
- 单测：`test/toolCallDetect.test.mjs`（含 strata 样本、JSON 信封、反例）与 `test/toolCallRepair.test.mjs`
  （M2/M3/M4/M7/M8/M9 全链路 mock）。
- 设置页有独立分组「工具调用守卫」：总开关在顶层，修复提示语言、每轮最多纠正次数、诊断日志收在「高级」折叠里；
  客户端表单字段与 `readToolRepairConfig` 读取的键一一对应，保存后 Host 侧下一个事件即按新值生效。

## 已知限制

- 回复风格是 prompt 软约束，不是硬截断；复杂任务仍可能写长。
- 语义摘要依赖一次模型调用；模型失败时退回本地短拼接，且**失败结果不缓存、不写历史**，下一轮会重试。活动流水不受影响。
- 「会话回顾」的摘要和进度记录存在本地 `$DSH_HOME/wdx-relief/recaps.json`，最多 300 条；换机器或清空该文件即清空历史。
- 旁问只把最近几轮文本作为背景；它不会读取工作区文件，也不会自动带上未提交的改动。
- 旁问默认使用当前会话模型，也可以在面板底部选别的模型；选择只影响这一次/这一组旁问，不改主会话模型。
- 没有实时 agent 时退回默认模型，两者都没有时返回面板错误。
- 每次旁问独立：上一次旁问的问答不会成为下一次背景（它们本来就不在会话里）。
- 旁问的回答只存在面板内存里，不跨刷新/重开保留；这是为了不把问答写进任何持久存储。
- 写作风格只看当前对话；没有跨会话风格档案，也不读取工作区文件或外部应用。
- 风格设置全局生效，暂不支持 per-session。
- 工具调用守卫只能缩短故障窗口、把静默失败变成显式失败并在同一轮内重试，改不了模型本身的退化；触发时最多多一次模型步（受 `toolRepairMaxCorrections` 限制）。
- 参数 JSON 损坏时的自动重发不是把坏参数「修好再执行」：截断的长参数无法安全复原，守卫只让模型换一种更小的写法重发；两次都被判损坏后仍按 Host 默认行为报错，不会替模型猜参数。
- 工具调用守卫平时零开销，但正常引用 `<tool_call>` 字样、且该步没有任何工具调用的解释性回复，理论上可能被判定为泄漏并注入一次纠正（下一事件会立即取消待定记录，不会连续误伤）。
- 灰字定位依赖 composer 的 DOM 属性（`data-composer-card/input/placeholder`），DSH 改版时需要同步。

## Host 侧热重载（哪些改动要重启）

DSH 桌面端默认启用 HMR（`@deepseek-ai/dsh-hmr`）：profile 重新组合时，文件已在磁盘上变化的**已链接包**会被替换，插件入口重新导入，整个 app 不用退出。据此可以把改动分成三档：

| 改了什么 | 生效方式 |
|---|---|
| 前端文案、下拉选项、标签、样式、菜单行（`client/client.js`） | 刷新页面即可 |
| Host 逻辑：路由、守卫、监听器、解析顺序、新的本地偏好（`index.js`、`src/*`） | 触发一次 profile 重新组合即可：**保存任意设置项**，或点设置页「摘要与进度模型」里的「重载插件并重试」。走的是 Plugin Manager 的启用开关（值不变），不会停掉别的插件 |
| 新增/升级依赖、profile 的 bundle 列表变化 | 由 Plugin Manager 安装/更新时自动重载；只有 `application: 'restart-required'`（无 HMR、包被移走等）才需要重启 |

因此产品发布后，用户更新插件不需要重启：安装/更新由 Plugin Manager 驱动，配置项保存由配置编辑器驱动，两者都会走到 HMR 的重新组合。

本次新增的「摘要与进度模型」刻意不依赖 Host 配置 schema：选择直接调 `POST /api/wdx-relief/recap-models`（`action: 'set'`）写本地 `recap-model.json` 并即时生效；路由缺失时设置页会给出「重载插件并重试」，不用重启 DSH。
