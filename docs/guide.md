# WDX Relief 开发与验证

![0.3.0 的插件配置页](bundle-config.webp)

> 截图为 0.3.0；0.3.1 起配置页改为「先编辑、再保存」，底部会多出保存按钮。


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
Host 侧在自己的 `apply` 里用 `settings.configure({ auto: false }, ctx.fiber)` 关掉 Settings 的
schema 自动页，避免同一份配置出现两张表单；
`dsh.client.inject` 因此声明 `@deepseek-ai/dsh-client-ui-plugin-manager`；同时保留
`@deepseek-ai/dsh-client-ui-settings`（`configForms` 的提供方）和 `@deepseek-ai/dsh-client-ui-sidebar-right`
（右侧栏页面与 `sidebarRightTabs` 的提供方）。插件管理页加载后，bundle 页面在 README 下方渲染这个 keyed slot；插件关闭时
整个浏览器半身卸载，配置页也随之消失。

所有字段都是 Host `Config` 的 `.volatile()` 引用。客户端用
`SettingsFormModel(ctx.configForms.get('wdx-relief'), …)` 暂存编辑，点 **保存** 才通过
`form.mutate()` 写入；离开页面会丢弃未保存草稿。写入落到 profile 的 `cordis.patch.yml`，
HMR 生效。

顾问的开关和「顾问模型」是例外：它们按一下就生效，但**是会话级**的——写本地
`advisor.json` 里对应会话的覆盖项，不经过 Config，所以 A 会话开关/换模型不会串到
B 会话。只有没有当前会话时改的才是「默认」（新会话/未单独设置的会话使用），默认才会
通过 `configEditor` 写回 Config 的 `advisor` / `advisorProvider` / `advisorModel`。
不用等「保存」。会话动作只写本地，不碰 Config，所以不需要先保存表单；只有没有当前会话
时的默认动作会写 Config，这类动作会先保存暂存改动。其余顾问字段（介入方式、审阅间隔）
仍是全局、走上面的暂存-保存。

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 输入框预测开关 |
| `recap` | `true` | 语义摘要开关：每轮用这条会话当前的模型写「现在到哪」 |
| `recapProgress` | `true` | 实时进度开关：按设置的间隔（默认 10 分钟）把一条这个时间窗的思路摘要合并进「会话回顾」；用选定的模型写成，失败退回只说动作的本地摘要 |
| `recapJobs` | `true` | 后台任务进度开关：本轮结束或停在等回答、后台任务还在跑时，读它的最新输出并结合本轮上下文写一条说明，按同一间隔更新；只在有新输出时更新（需 `recapProgress` 开启） |
| `advisor` | `false` | 顾问模式（Beta）的**默认**开关：没有单独设置过的会话用它；会话可以在「顾问」芯片/设置页里各自开关 |
| `advisorMode` | `tool` | 顾问介入方式：`tool`（主模型自己调 advisor 工具）、`proactive`（运行时每 N 步审）、`periodic`（旧名字，等同 proactive） |
| `advisorInterval` | `10` | 主模型每走多少步顾问审阅一次，1–100；数字越小越勤，也更慢、更费 token |
| `advisorProvider` | `''` | 顾问模型的**默认**提供方；会话自己的选择存在本地 `advisor.json` 的会话覆盖里 |
| `advisorModel` | `''` | 顾问模型的**默认** id；同上 |
| `advisorReasoning` | `high` | 顾问思考强度（`off`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max`）；会话自己的选择存在本地 `advisor.json` 的会话覆盖里。模型不支持某档时自动降到它支持的档位 |
| `recapStallSeconds` | `600` | 进度记录间隔（秒），60–3600 |
| `pendingTurns` | `3` | 「待跟进」窗口：最近 N 轮，1–20；高级设置 |
| `recapActivity` | `false` | 活动流水开关：读文件 / 跑命令 / 改代码，本地生成 |
| `defaultTab` | `recaps` | 右侧栏面板默认 Tab：`recaps` / `btw` / `trace`（旧值 `untouched` 仍被 schema 接受，仅为兼容旧配置；界面不提供，实际按 `recaps` 处理） |
| `verbosity` | `low` | `low` / `medium` / `high`（旧值 `model` 仍兼容） |
| `actionable` | `true` | 便于行动：先结果/下一步、保留风险 |
| `eli5` | `true` | 默认用 ELI5 的方式说话，用户要求时再深入讲解 |
| `potatoSister` | `true` | 土豆姐模式：注入经验主义（先复现、测量、证明）、根因优先（不用「少改几行」限制非临时脚本）、先复述目标、故意拔高目标这几类工作要求 |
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
        advisor: false
        advisorMode: tool
        advisorInterval: 10
        advisorProvider: ''
        advisorModel: ''
        advisorReasoning: high
        toolRepair: true
        toolRepairJson: true
        toolRepairLang: zh
        toolRepairMaxCorrections: 2
        recapActivity: false
        potatoSister: true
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
| 语义摘要 | `POST /api/wdx-relief/recap`，Host 用这条会话当前的模型概括最近一轮 | 每轮一次模型调用 |

这一行只回答「这一轮在做什么、到哪了」，永不进入模型上下文。状态语义：蓝=运行中（只留脉冲点，不复述过程行已有的动作与耗时）、绿=完成、红=出错或拦截、橙=等你反馈或卡住、灰=取消或中断；异常态在点后仍写一句原因。进度计时的锚点是「距上一次给用户的正文回复」：工具调用和思考不重置它。后台任务从更早轮次开始时，条目仍挂任务起点轮次和那一轮的目标/回复，不按「当前轮」拆组。行上摘要表示「最后一次记下来的进展」，过期会明说（「已 N 分没更新」），不让旧时间点冒充当前状态；页面不在前台时由 Host 兜底补本地进度（去重键与客户端一致，按轮次+档位而不是 anchor）。具体阈值、去重、兜底与过期判定都由 `test/progressWatch.test.mjs`、`test/recap.test.mjs` 和 `src/progressWatch.js` 的导出常量保证，这里不重复。

1. 固定注册在 `conversation.input.dock`（输入框上方），不再提供上下位置选项。
2. 活动流水只读 `ctx.sessions.binding(sessionId).eventSource`；窗口变化时 React
   重算。**不写会话、不写命令日志、不注入 prompt**。
3. 摘要门限是刻意不暴露的实现常量（`minTurns` 1、Jaccard 0.9、词预算 40，见
   `src/recap.js` 导出与 `test/recap.test.mjs`）：参数一多用户不会调，只会关掉。
4. 模型：直接用这条会话当前在用的模型（`agent.model.current()`）；会话没有 live
   agent 时用部署默认模型；两者都拿不到就退回本地摘要。**不另外选模型，也没有自动
   挑便宜模型**。调用前取最低推理档、输出预算 2048 token（推理模型的思考与正文共用
   `maxTokens`，预算太紧会把正文挤成空）；半句、`finish: length`、超时都按失败处理
   并在同一模型上重试一次。这些由 `test/recap.test.mjs` 覆盖。
5. 摘要在 Host 的 `turn/end` 上生成快照，不依赖面板在前台；子会话
   （`header.origin === 'subagent'`）跳过。
7. 进度按 `(sessionId, turn, bucket)` 去重（后台任务再加 `jobId`），刷新后
   `turn/start` 滚出事件窗口、`anchor` 偏移一截也不会重复；只有档位刚跨过去才记，
   避免切回会话时补出两条只隔一分钟的记录。写失败（路由未加载/断网）客户端 30 秒
   后重试一次；页面不在前台时 Host 在轮次结束补本地进度；插件在轮中途重载会从
   会话日志回放当前轮。判定见 `test/progressWatch.test.mjs`。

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
- 如果运行中的 Host 还没加载新路由，面板会提示「旁问路由还没加载……保存任意设置项让 Host 重载插件」，而不是裸露 HTTP 404。

## 右侧栏 WDX Relief 页面

插件在右侧栏注册一个独立页面（`sidebarRightTabs.register`，`kind: wdx-relief`），入口和 WDX Git 一样出现在右侧栏的工具列表（`guide.order 35`）；会话顶栏还注册一个 26px 的图标（`conversation.session.header.utilities`，`order 12`，紧跟 WDX Git 的 11），点击直接打开这个页面。页面用三个 Tab：「会话回顾」「旁问」「日志」，默认显示「会话回顾」（`defaultTab` 可改为 `btw` / `trace`）。

### 会话回顾、分组与筛选

- 按轮次分组：同一轮的进度记录和那一轮的摘要放在一组，组头显示「第 N 轮」、进度/摘要条数、结束时间和这一轮时长（如 10:32 · 30 分）。开始时间由进度记录的 `at - elapsedMs` 反推，摘要只能给出结束时间。
- 组可以展开 / 折叠；默认展开最新一轮，点击组头切换。旧记录没有 turn 时归到「更早的记录」。
- 支持「最新在前 / 最早在前」：组和组内记录一起反转；每条记录仍带自己的时间。选「最早在前」时，一轮里的阅读顺序是几次进度在前、摘要收尾。
- 行首状态色点和输入框那行统一：进度=蓝、摘要=绿、本地摘要=橙，组头「待跟进」是橙点加文字；顶部类型筛选（摘要 / 进度 / 待跟进 / 审阅）是多选开关，默认只开「摘要 + 进度」，按钮带当前数量；进度行右侧把时间排在上面、累计时间窗以小字排在下面（第 2 条是「1–20 分」，展开详情里保留「第 1–20 分」的完整说法）；展开后是轮次、总耗时、未回复时长、步数和这段动作清单（不带命令参数）。
- **待跟进**：最近 `pendingTurns` 轮（默认 3，1–20，收在设置页「输入框上的一行 → 高级」）里，如果某轮停在助手提问（摘要记录 `kind: question` 或 `question` 非空），或者回复/摘要以「下一步 / 接下来 / 需要你 / 请你 / 等你」开头，组头标「待跟进」，可用「待跟进」筛选只看这些轮次；正在跑的当前轮不标（它还没结束），已经结束的上一轮即使会话在跑也保留标记。判断用的是事件窗口里的**当前轮次**，不是历史里最大的 turn。这个标记只读当前会话的摘要记录，不扫其他会话、不调用模型。
- 打开期间每 30 秒静默刷新一次（不闪骨架屏），工具栏的刷新图标按钮可以随时手动刷新。
- 输入框上方那一行收起时只放状态、进度、摘要和后台任务，不含本轮要求；点「▾」在原位展开后，行内只剩状态和进度，回复原文、摘要全文、后台任务和动作放进下面的详情块完整显示，再点「▴」收起。点「›」跳进来时落到「摘要 + 进度」筛选、自动展开这一轮并滚到它，同时立刻重读历史、1.5 秒、5 秒和 12 秒再各补一次——面板原先只在打开、轮次结束和每 30 秒重读，跳转只改筛选不重读，摘要又是 Host 异步生成的，所以刚写完的那一轮有时在面板里看不到。
- 进度摘要和语义摘要直接用这条会话当前的模型（不再选备选链），模型失败时退回本地摘要；两者共用同一份历史：最多 600 条，单会话 100 条，超额先淘汰本地兜底条目；写盘失败会返回失败（不再假装成功），坏文件先备份，跨进程写盘前会合并磁盘上已有的条目。

## 日志

「日志」Tab（`defaultTab: trace` 也直接打开它）是这三件后台工作的排查面板：语义摘要、实时进度、顾问审阅。它们都在后台跑，界面上只看得到结果——摘要没出现、审阅没出现时，光看结果分不清是「没触发」「触发了但被跳过」「模型报错」还是「还没到间隔」。

- 客户端只读 `POST /api/wdx-relief/trace`（body: `sessionId`，可选 `limit` / `clear: true`）；响应除 `items` 还带 `stats`（按会话的模型用量）；打开期间每 5 秒静默刷新，工具栏有刷新和清空。
- Host 侧是**内存环形缓冲**（默认 400 条），不写盘、不上报，进程重启即清空；清空只清这份记录，不动 `recaps.json` 里的历史。
- 每条记录带 `kind`（`recap` / `progress` / `advisor`）、`event`（`ready` / `done` / `skip` / `error`）、轮次、步数、模型、用时和一段短文本：
  - **摘要**：`done`（写成了，正文开头）、`skip`（语义摘要关闭 / 冷却中 / 还没到最少轮次）、`error`（请求失败），并标出是「客户端请求」还是「Host 兜底（turn/end 快照）」。命中缓存的重复请求不记日志：刷新页面 / 插件热重载 / 多开页面都会重新请求一次摘要，但那只命中同一份缓存，不是新的模型调用。
  - **进度**：`ready`（Host 开始观察这一轮）、`done`（写入，含第几档、是否模型改写）、`skip`（同一档已有记录）、`error`（写入失败）。
  - **顾问**：`ready`（这一轮开始，第几步首次审阅）、`done`（审过、建议已写进会话）、`skip`（审过但没意见，不写记录）、`error`（超时 / 模型报错，等下一个间隔）。「还没到审阅步」不带新信息，不再记 `wait`。
- 面板顶部顺带读 `POST /api/wdx-relief/advisor`（`action: 'status'`，只取开关/间隔/有没有选模型，不读模型目录）：显示「顾问：开 · 每 N 步审一次」/「顾问：关闭」/「顾问：没选模型」，把「关了」和「还没到第 N 步」分开。
- 同一轮里连续多次「顾问审阅没有意见」会折成一行（「连续 N 次没有意见」），点这一行展开每一条的时间、步数和用时；出现真正的建议或失败才重新起一组。
- **模型用量**：顶部分别显示主力模型 / 摘要·进度模型 / 顾问模型的输入、输出、缓存读（只展示读取 token，如 12M；这些 provider 不写入缓存）、TTFT（平均首 token 时间，统一按秒保留一位小数）、tok/s 和调用次数（失败的调用单独计数）。三类卡片上面有一条按 token 的堆叠占比条（输入 + 输出 + 缓存读 / 写），用颜色区分主力 / 摘要·进度 / 顾问，一眼看出各占多少。统计 agent loop 的主力请求、摘要/进度改写和顾问审阅；标题生成、预测、旁问不计。数据按会话累计、只在内存里，插件重载或重启清空。只有摘要的会话也会出现「摘要/进度模型」卡片，不会一片空白。
- **输入结构（最近一次）**：默认收起，展开看最近一次主力 / 摘要·进度 / 顾问请求的结构——system 字符数、每条消息的角色 / 块类型 / 字符数 / 短预览、工具名、温度 / maxTokens / reasoning；只摘要不保存全文，用来排查「模型到底收到了什么」。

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

## 顾问模式

顾问模式是「双模型分工」，不是两个模型拼成一个：主模型照常持有工具、读写文件、跑命令；顾问模型不挂任何工具，只在关键节点读一遍当前对话快照，返回一段不超过 200 词的建议。介入方式有两种：**tool**（默认）给主模型一个无参数的 `advisor` 工具，由主模型在开始写、认为完成、卡住或想换方案时自己调；**proactive** 由运行时在每 N 步以及交付最终回复前调。

- **开启**：顾问是**会话级**的。点输入框右下角模型选择器左边的「顾问」芯片打开选择弹层，选模型或「不用顾问」；设置页「顾问」分组也有开关和「顾问模型」下拉，作用于**当前会话**（设置页没有会话上下文时改的是默认）。每条会话的选择/开关存在本地 `$DSH_HOME/wdx-relief/advisor.json` 的会话覆盖里，即时生效；只有默认层才写回插件 Config 的 `advisor` / `advisorProvider` / `advisorModel`。A 会话开关/换模型不会影响 B，反之亦然。
- **tool 模式（默认）**：注册一个无参数的 `advisor` 工具（`ctx.tools.register`，`when` 按会话开关/已选模型/主模型是否相同动态判定）。工具描述写明什么时候调（开始写之前、认为完成、卡住、想换方案）和拿到建议后怎么处理；顾问的建议直接作为工具结果回到主模型，不写隐藏审阅消息，也不进「会话回顾」的审阅列表。工具模式使用单独的清单式顾问提示词（需求逐条核对 / 风险 / 上次建议是否落实），和 proactive 的「沉默是默认」不同。失败（超时、空正文、模型不可用）按工具错误返回一句「继续自行判断」的话，不把内部错误细节塞进上下文。工具失败重试、`withheld`（内容审核）等 MiniMax 的细粒度 outcome 还没有移植，目前都归到一次工具错误。
- **触发边界与压缩**：不再只看插件自己记的 `lastStep`，而是从 `deriveMessages()` 里数「最近一次用户输入 / 上次审阅 / 压缩点」之后的助手步数（`stepsSinceBoundary`）；压缩点把之前的步数吞掉时立刻补审一次，用户新输入会把边界重置。绝对步数只作为历史不可读时的兜底。
- **建议准入**：调顾问前用主模型 `contextWindow` 估算「现有消息 + 最坏情况 6000 字建议」装不装得下，装不下就跳过并记一条 skip，避免花钱换来塞不进去的建议。
- **失败分类**：`TIMEOUT / ABORTED / UNAVAILABLE / LENGTH / 上下文超限 / 内容审核` 归到 `timed_out / steered / cancelled / model_unavailable / truncated / context_overflow / withheld / provider_error`，日志和工具错误文案分开；超时 5 分钟，网络/服务端错误重试一次。
- **图片门槛**：顾问模型支持图片、附件服务在、且主模型也保留图片（`mainKeepsImages`）时才发真实 image block。
- **运行中行**：审阅开始先写一条 `event: start` 的 trace，日志面板显示「进行中」；真正的 running 行还没有（MiniMax 是会话内的隐藏 review 行，DSH 插件没有对应的投影 API）。
- **没移植的部分（DSH API/产品差异）**：① MiniMax 的「官方推荐模型自动默认开启 + Apollo 远程默认模式/间隔 + 全局硬开关」需要模型目录的 `advisorRecommended` 和远程 policy，DSH 的 `ModelInfo`/插件配置都没有这两个字段；本插件仍是全局默认关闭、会话级开关。② MiniMax 的会话内 running/settled review 行需要向会话投影隐藏消息，DSH 插件没有对应的 message-row API；这里只有 `start` trace（日志面板显示「进行中」）。③ 显式 Anthropic `cache_control` 断点不在 `GenerateOptions` 里；这里靠「对话稿最后一块是最后一条消息 + 独立 `${sessionId}:advisor` 缓存键」，让 provider 的自动断点落在稳定前缀上。④ `interruptOnSteer` 不是 DSH `ToolDefinition` 字段；工具信号在用户 steering 时由 Host 中断，reviewer 把它归到 `steered`。
- **窄模式**：芯片复用 DSH 输入框行的 `data-model-compact` 与 `--dsh-composer-model-text-display`/`--dsh-composer-model-icon-display` 信号；主模型选择器收成图标时，顾问芯片也收成 28px 图标（对话气泡+状态点），完整模型名仍在 tooltip 和 `aria-label` 里。
- **状态入口**：composer 工具行在模型选择器左边常驻一颗「顾问 · <模型>」芯片，它同时是唯一的入口和状态显示：开着有模型是蓝点 + 模型名；已选顾问和主模型相同（或同属 DeepSeek 系）时也是橙点 + 模型名并提示「不会审阅」；开着没选是橙点 +「未选顾问」（不带「顾问」前缀），关着是灰点 + 模型名或「未启用」，目录读取失败且没有旧数据时是红点 +「读取失败」（点一下重试）。顾问选择完全独立于模型菜单，模型菜单里不再有顾问行。再点一下芯片会关掉已经打开的浮层（芯片点击算切换，不算「点外面」）。
- **入口分离**：顾问芯片注册在 `conversation.input.right`（工具行里、模型选择器左侧），选择弹层挂在 `conversation.input.overlay`；两者都不经过 `conversation.input.model.options`，模型菜单里没有顾问行。芯片点击走 `toggleAdvisorPicker()`（开 / 关切换），不需要关闭模型菜单或抢焦点；浮层的「点外面关闭」会跳过芯片，否则会先关后开。顾问这一组 CSS 由 overlay 槽里的常驻组件常挂，芯片、浮层时刻都有样式。
- **浮层定位**：overlay 槽是输入框卡片顶边上的 0 高度锚点，宿主约定浮层自己定位（斜杠菜单、命令菜单都是 `position:absolute; bottom:calc(100% + 4px)` 浮在卡片上方）。顾问弹层不按锚点居中，而是贴着触发它的顾问芯片（`[data-wdx-advisor-chip]`）：用锚点和芯片两个 rect 算出相对锚点/offsetParent 的 right 与 top/bottom，右缘对齐芯片，上方空间 ≥240px 时向上弹，否则翻到芯片下方；高度按该方向可用空间限到 160–520px，窗口缩放时重算。找不到芯片时退回模型选择器（`[data-composer-card]` 里的 `[data-model-id]`），再退回锚点两侧空间（上方 <200px 就翻到下方，`.wdxa-backdropBelow`）。第一项「不用顾问」sticky 在列表顶；点击卡片外或按 Esc 关闭。
- **调度（proactive）**：Host 在 `agent/pre-step` 上按「已完成步数 − 上次审阅步数 ≥ 间隔」判断；mode 为 tool 时这一步不做任何审阅，工具就是唯一入口；顾问选择与主模型相同（同 id，或两边都是 DeepSeek 系）时直接跳过审阅、只记一条限流日志，不调模型；换掉主模型后自动恢复。到期就调用顾问模型（`ctx.llm.stream`，超时 5 分钟；网络/服务端错误重试一次），把建议作为 `runtime-context` 的 user 消息写进会话，这一步请求在 pre-step 之后才 deriveMessages，因此同一个请求就能读到。这一步有用户新输入时先让输入落地，审阅推迟到下一步，避免建议排到用户消息前面。另外在 `agent/turn-stopping` 上做**交付前审阅**（对齐 MiniMax 的 final review）：轮次本可以结束时，只要还有顾问没看过的步数或最终回复，就再审一次；有建议就 `agent.steer()` 一条运行时消息，轮次继续，主模型重写最终回复。直接回答这条建议的回复不再触发（没有 `no-step-between` 的循环）。
- **顾问读到什么**：读的是主模型这份请求会看到的消息（`session.deriveMessages()`），按 MiniMax 的 `advisor-transcript` 结构序列化成一串内容块：`<system_prompt>` 单独一块（让顾问知道主模型被给的约束）、`<user>` 区分用户原话和运行时注入（`source="runtime-context"`）、`<assistant>` 带上正文和推理（`<prev_model_think>`，提示词注明未必对）、`<tool_call name=...>` 与 `<tool_result name=... error=...>` 保留工具证据；引用内容里的闭合标签会转成实体，防止伪造块。块边界按消息稳定切分、末尾不写 closing 标签：上一次审阅的对话稿整份就是下一次的稳定前缀，DSH/provider 把最后一个文本块标成缓存断点，正好落在那份稿子的末尾（Anthropic 风格断点和自动前缀复用都能吃到）；OpenAI 兼容端点另外用 `${sessionId}:advisor` 作为 prompt cache 键，不跟主模型抢缓存。预算按估算 token：模型报得出 `contextWindow` 时按「窗口 − 输出预留 − 顾问自己的 system prompt」推导（对齐 MiniMax 的 `transcriptBudget`），报不出来用 16000 兜底、最高封顶 60000；最新一条消息必留，其次是任务开头，再从新到旧填满，中间省略只留一条计数标记；单条超长消息保留尾部。顾问模型声明了图片输入且宿主挂载了附件服务时，DSH 的 image block 原样带上（adapter 自己取附件，按 MiniMax 的 image block 顺序带 `[image #n]` 标记）；否则只以 `[image omitted]` 占位。会话工具表能读到 `ask_user_question` 时，对话稿开头会写明主模型能不能向用户提问。提示词对齐 MiniMax：沉默是默认，任务中途没做完是正常进展，只有能指出具体错误时才开口；有意见时只写建议本身（200 词内），不许把 NO_CONCERNS 标记写进建议。模型偶尔仍会写「NO_CONCERNS 之外——…」，`sanitizeAdvice` 会在开头剥掉这个协议标记，再注入会话、写进「会话回顾」和日志。
- **失败**：超时、取消、模型报错都只记日志、不注入；这次审阅的步数照样记下，所以不会每一步重试，而是等下一个间隔。子会话不审阅。
- **重复建议升级**：每条建议按「点名的对象」（反引号内的文件/命令/路径）算指纹；同一关注点第 2 次出现时，注入文案会点名「这是第 N 次建议」，并立起一个重复调用守卫——接下来 10 步里，`tools/pre-execute` 会拦下逐字重复的工具调用（理由就是建议原文）。守卫只拦完全相同的调用签名，不做语义判断；新 turn、用户新输入或守卫到期都会让它失效。
- **持久化**：会话选择写本地 `advisor.json`；写盘失败时选择当次仍生效，但设置页/选择弹层会提示「重启后会丢失」，不再静默。
- **历史（proactive）**：审阅以 `kind: 'advisor'` 写进 `recaps.json`，一轮可以有多条，按 `(turn, step)` 去重；「会话回顾」里多出「审阅」筛选（默认不勾选），行上显示建议全文，展开显示顾问模型、距上次审阅的步数和用时。同一轮连续给出**完全相同**的建议时只显示最新一条，行上标 `×N`，展开详情看重复次数和步数范围；没有意见的审阅本来就不写历史，不会出现在这里。
- **成本**：tool 模式每次主模型调用工具花一次顾问调用；proactive 每个间隔一次、交付前最多再一次。审阅那一步会多等一次模型调用的时间。没选顾问模型或关掉开关时零调用。

## 已知限制

- 回复风格是 prompt 软约束，不是硬截断；复杂任务仍可能写长。
- 语义摘要依赖一次模型调用；模型失败时退回本地短拼接。失败结果**不缓存模型版本**，但本地兜底会写进当轮历史（否则行上有、面板没有）；模型恢复后同一轮会用真摘要替换它。活动流水不受影响。
- 「会话回顾」的摘要和进度记录存在本地 `$DSH_HOME/wdx-relief/recaps.json`，最多 600 条、单会话 100 条；换机器或清空该文件即清空历史。
- 旁问只把最近几轮文本作为背景；它不会读取工作区文件，也不会自动带上未提交的改动。
- 旁问默认使用当前会话模型，也可以在面板底部选别的模型；选择只影响这一次/这一组旁问，不改主会话模型。
- 没有实时 agent 时退回默认模型，两者都没有时返回面板错误。
- 每次旁问独立：上一次旁问的问答不会成为下一次背景（它们本来就不在会话里）。
- 旁问的回答只存在面板内存里，不跨刷新/重开保留；这是为了不把问答写进任何持久存储。
- 「日志」里的记录也只存在 Host 内存（环形缓冲 400 条），重启就清空；它用于排查当下行为，不是审计流水。
- 写作风格只看当前对话；没有跨会话风格档案，也不读取工作区文件或外部应用。
- 风格设置全局生效，暂不支持 per-session。
- 工具调用守卫只能缩短故障窗口、把静默失败变成显式失败并在同一轮内重试，改不了模型本身的退化；触发时最多多一次模型步（受 `toolRepairMaxCorrections` 限制）。
- 参数 JSON 损坏时的自动重发不是把坏参数「修好再执行」：截断的长参数无法安全复原，守卫只让模型换一种更小的写法重发；两次都被判损坏后仍按 Host 默认行为报错，不会替模型猜参数。
- 工具调用守卫平时零开销，但正常引用 `<tool_call>` 字样、且该步没有任何工具调用的解释性回复，理论上可能被判定为泄漏并注入一次纠正（下一事件会立即取消待定记录，不会连续误伤）。
- 灰字定位依赖 composer 的 DOM 属性（`data-composer-card/input/placeholder`），DSH 改版时需要同步。
- 顾问只读当前对话快照：主模型没把材料搜进上下文、或顾问看不到工作区文件，它也就无从判断。它的建议是文本、不是工具调用，主模型会按自己的证据取舍；错误的建议可能把主模型带偏。
- 审阅发生在 `agent/pre-step` 上，那一步会等顾问模型返回（最长 5 分钟，超时会记日志并在下一个间隔重试），因此「刚好卡在审阅步」的响应会变慢；步数边界按对话历史（最近用户输入 / 上次审阅 / 压缩点）算，压缩后立刻补审一次。

## Host 侧热重载（哪些改动要重启）

DSH 桌面端默认启用 HMR（`@deepseek-ai/dsh-hmr`）：profile 重新组合时，文件已在磁盘上变化的**已链接包**会被替换，插件入口重新导入，整个 app 不用退出。据此可以把改动分成三档：

| 改了什么 | 生效方式 |
|---|---|
| 前端文案、下拉选项、标签、样式、菜单行（`client/client.js`） | 刷新页面即可 |
| Host 逻辑：路由、守卫、监听器、解析顺序、新的本地偏好（`index.js`、`src/*`） | 触发一次 profile 重新组合：在插件管理页把 **dsh-wdx-relief 的启用开关关掉再打开**（只重载这个插件，不会停掉别的插件）；首页设置表单保存一次插件配置通常也会触发，但不保证每次都换掉 Host 代码 |
| 新增/升级依赖、profile 的 bundle 列表变化 | 由 Plugin Manager 安装/更新时自动重载；只有 `application: 'restart-required'`（无 HMR、包被移走等）才需要重启 |

因此产品发布后，用户更新插件不需要重启：安装/更新由 Plugin Manager 驱动，配置项保存由配置编辑器驱动，两者都会走到 HMR 的重新组合。

顾问的开关和模型选择是「按一下就生效」的**会话级**偏好：调 `POST /api/wdx-relief/advisor`（`action: 'set'` / `'enable'` / `'reset'`，带 `sessionId`）先写本地 `$DSH_HOME/wdx-relief/advisor.json` 里这条会话的覆盖；只有不带 `sessionId` 的默认动作才通过 `configEditor` 写回插件 Config（`advisor` / `advisorProvider` / `advisorModel`，都是 volatile 字段，原地生效、不重启插件）。没有覆盖的会话继承 defaults；本地文件丢了也能从 Config 恢复。设置页的顾问控件优先按宿主当前会话（`uiSession`）定位，拿不到才退回最近打开的芯片会话；芯片是当前会话。路由缺失时面板会给出提示，不用重启 DSH。
