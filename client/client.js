/**
 * dsh-wdx-relief 网页客户端。
 *
 * 四块 UI：
 * 1. 右侧栏 WDX Relief 页面：默认「会话回顾」，另一个 Tab 是「旁问」。
 * 2. `conversation.input.overlay`：在输入框里显示「下一句消息」灰字预测，
 *    Tab 填入（Codex 式），点击也可以填入。
 * 3. `conversation.input.dock` / `conversation.composer.dock`：输入框上方或下方的一行，
 *    逐轮显示「多久没收到回复」、这一轮的要求、后台任务与语义摘要；动作和思考
 *    由 DSH 正文区的过程行实时展示，这一行默认不复述。
 * 4. `plugins.bundle.config`：侧边栏「插件」里 dsh-wdx-relief 的配置页。
 *
 * 预测/回顾/今日/旁问都由 Host 侧对应路由生成；这里只负责触发、渲染和开关读写。
 * 回顾那一行是纯 UI：不写会话、不注入 prompt，也不进入模型上下文。
 *
 * 约束：
 * - 工厂函数不产生模块级副作用；样式随组件挂载，卸载时由 React 移除。
 * - 配置页使用官方 SettingsFormModel / SettingsForm 的暂存-保存模型；
 *   顾问开关和「顾问模型」例外：按一下就生效，按会话写本地 advisor.json；
 *   只有默认层才由 Host 通过 configEditor 写回 Config。
 * - 输入框灰字是用户选择的 Codex 式体验，定位会测量 composer 布局；
 *   这是本插件已知的宿主 DOM 耦合点。
 */
window.__ModuleLoader__.load({
  id: 'dsh-wdx-relief',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    var React = require('react')
    var primitives = require('@deepseek-ai/dsh-client-ui-primitives')

    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var useRef = React.useRef
    var useLayoutEffect = React.useLayoutEffect

    var NS = 'wdx-relief'
    var RPC_PATH = '/api/wdx-relief/predict'
    var RECAP_PATH = '/api/wdx-relief/recap'
    var RECAPS_PATH = '/api/wdx-relief/recaps'
    var PROGRESS_PATH = '/api/wdx-relief/progress'
    var BTW_PATH = '/api/wdx-relief/btw'
    var ADVISOR_PATH = '/api/wdx-relief/advisor'
    var TRACE_PATH = '/api/wdx-relief/trace'
    var TOOLREPAIR_LANGS = ['zh', 'en']
    var MAX_CUSTOM_CHARS = 2000
    var SWITCH = primitives && primitives.Switch
    var MENU = primitives && primitives.Menu
    var CHEVRON = primitives && primitives.IconChevronDownOutlineRegular
    var SETTINGS_FORM = primitives && primitives.SettingsForm
    var SETTINGS_FORM_MODEL = primitives && primitives.SettingsFormModel
    var MARKDOWN = primitives && primitives.MarkdownText
    var DATA_ICON = primitives && primitives.IconDataOutlineRegular

    var VERBOSITY_OPTIONS = ['low', 'medium', 'high']
    var STYLE_OPTIONS = ['default', 'professional', 'friendly', 'blunt', 'follow']
    var DEFAULT_TAB_VALUES = ['recaps', 'btw', 'trace']
    var ADVISOR_MODE_VALUES = ['periodic']
    var ADVISOR_REASONING_VALUES = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

    // ------------------------------------------------------------------ CSS

    var CSS = [
      '.wdxs-page{width:100%;display:flex;flex-direction:column;color:var(--dsw-alias-label-primary)}',
      '.wdxs-intro{color:var(--dsw-alias-label-tertiary);margin:-4px 0 4px;font-size:12px;line-height:18px}',
      '.wdxs-groupHead{color:var(--dsw-alias-label-secondary);margin:24px 0 0;font-size:13px;font-weight:600;line-height:20px}',
      '.wdxs-item{flex-direction:column;gap:2px;max-width:280px;display:flex}',
      '.wdxs-itemName{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.wdxs-itemDesc{color:var(--dsw-alias-label-caption);white-space:normal;font-size:12px;line-height:16px}',
      '.wdxs-numberWrap{align-items:center;gap:6px;display:flex}',
      '.wdxs-unit{color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px}',
      '.wdxs-row{border-bottom:.5px solid var(--dsw-alias-border-l2);justify-content:space-between;align-items:center;gap:24px;padding:16px 0;display:flex}',
      '.wdxs-rowText{flex:1;min-width:0}',
      '.wdxs-title{font-size:14px;line-height:20px;align-items:center;gap:6px;display:flex}',
      '.wdxs-badge{border:.5px solid var(--dsw-alias-border-l2);border-radius:999px;color:var(--dsw-alias-label-tertiary);padding:0 6px;font-size:10px;line-height:15px;font-weight:400}',
      '.wdxs-desc{color:var(--dsw-alias-label-secondary);margin-top:4px;font-size:12px;line-height:18px}',
      '.wdxs-reset{color:var(--dsw-alias-label-tertiary);background:none;border:0;padding:0;margin-top:6px;font:inherit;font-size:12px;line-height:18px;cursor:pointer;text-decoration:underline}',
      '@media (hover:hover){.wdxs-reset:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxs-select{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);height:36px;color:var(--dsw-alias-label-primary);cursor:pointer;border:none;align-items:center;gap:12px;padding:0 14px;font:inherit;font-size:14px;line-height:22px;display:inline-flex}',
      '@media (hover:hover){.wdxs-select:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxs-chevron{flex:none}',
      '.wdxs-custom{padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}',
      '.wdxs-textarea{box-sizing:border-box;width:100%;min-height:104px;resize:vertical;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);outline:none;margin-top:10px;padding:10px 12px;font:inherit;font-size:13px;line-height:20px}',
      '.wdxs-textarea:focus-visible{border-color:var(--dsw-alias-state-business-primary)}',
      '.wdxs-textarea::placeholder{color:var(--dsw-alias-label-caption)}',
      '.wdxs-advanced{width:100%;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;border-bottom:.5px solid var(--dsw-alias-border-l2);padding:14px 0;font:inherit;font-size:12px;line-height:18px;text-align:left;text-decoration:underline}',
      '@media (hover:hover){.wdxs-advanced:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxs-number{box-sizing:border-box;width:96px;height:34px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);outline:none;padding:0 10px;font:inherit;font-size:13px;line-height:20px}',
      '.wdxs-textInput{box-sizing:border-box;width:280px;max-width:100%;height:34px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);outline:none;padding:0 10px;font:inherit;font-size:13px;line-height:20px}',
      '.wdxs-number:focus-visible,.wdxs-textInput:focus-visible{border-color:var(--dsw-alias-state-business-primary)}',
      '.wdxs-advNote{color:var(--dsw-alias-label-caption);margin:10px 0 0;font-size:12px;line-height:18px}',
      '.wdxs-fallback{border:0;padding:0;margin:0}',
      '.wdxt-root{box-sizing:border-box;width:calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));max-width:calc(var(--dsh-composer-card-max-width) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset) - var(--dsh-composer-dock-inset));margin:0 auto;padding:0 var(--dsh-composer-dock-inset)}',
      '.wdxt-root[data-placement="below"]{width:auto;max-width:none;flex:1 1 auto;min-width:0;padding:0}',
      '.wdxt-row{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);min-height:28px;align-items:center;gap:6px;padding:4px 6px 4px 10px;font-size:12px;line-height:18px;display:flex;animation:wdxt-fade .18s ease-out;container-type:inline-size}',
      '@keyframes wdxt-fade{from{opacity:0;transform:translateY(2px)}to{opacity:1;transform:none}}',
      '@media (prefers-reduced-motion:reduce){.wdxt-row,.wdxt-detail{animation:none}}',
      '.wdxt-row[data-state="running"]{border-color:var(--dsw-alias-state-business-tertiary)}',
      '.wdxt-row[data-state="stalled"]{border-color:var(--dsw-alias-state-warn-secondary)}',
      '.wdxt-row[data-state="waiting"]{border-color:var(--dsw-alias-state-warn-secondary)}',
      '.wdxt-seg{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
      '.wdxt-progress{color:var(--dsw-alias-label-tertiary);flex:0 1 auto;min-width:0;font-variant-numeric:tabular-nums}',
      '.wdxt-note{color:var(--dsw-alias-label-secondary);flex:0 1 auto;min-width:0}',
      '.wdxt-stale{color:var(--dsw-alias-state-warn-label);flex:none;font-variant-numeric:tabular-nums}',
      '.wdxt-meta{color:var(--dsw-alias-label-tertiary);flex:none;align-items:center;gap:3px;font-variant-numeric:tabular-nums;display:inline-flex}',
      '.wdxt-metaTurn{color:var(--dsw-alias-label-caption)}',
      '.wdxt-metaIcon{width:12px;height:12px;flex:none;opacity:.85}',
      '.wdxt-activity{color:var(--dsw-alias-label-tertiary);flex:0 1 auto;max-width:46%}',
      '.wdxt-reason{color:var(--dsw-alias-label-secondary);flex:0 1 auto;max-width:52%;min-width:0}',
      '.wdxt-jobs{color:var(--dsw-alias-state-business-primary);flex:0 1 auto;max-width:52%}',
      '.wdxt-summary{color:var(--dsw-alias-label-secondary);flex:1 1 auto;max-width:60%;min-width:0}',
      '.wdxt-sep{color:var(--dsw-alias-border-l3);flex:none}',
      '.wdxt-status{box-sizing:border-box;height:18px;border-radius:999px;flex:none;max-width:46%;align-items:center;gap:4px;padding:0 6px;font-size:11px;line-height:16px;display:inline-flex;border:.5px solid var(--dsw-alias-border-l2);white-space:nowrap}',
      '.wdxt-statusLabel{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '@container (max-width:560px){.wdxt-activity{display:none}.wdxt-reason{max-width:36%}.wdxt-jobs{max-width:36%}}',
      '.wdxt-status[data-kind="running"]{color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-bg-base)}',
      '.wdxt-status[data-kind="done"]{color:var(--dsw-alias-state-success-primary)}',
      '.wdxt-status[data-kind="stalled"]{color:var(--dsw-alias-state-warn-label);border-color:var(--dsw-alias-state-warn-secondary);background:var(--dsw-alias-bg-base)}',
      '.wdxt-status[data-kind="waiting"]{color:var(--dsw-alias-state-warn-label);border-color:var(--dsw-alias-state-warn-secondary);background:var(--dsw-alias-bg-base)}',
      '.wdxt-status[data-kind="error"],.wdxt-status[data-kind="blocked"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-secondary);background:var(--dsw-alias-bg-base)}',
      '.wdxt-status[data-kind="aborted"],.wdxt-status[data-kind="interrupted"],.wdxt-status[data-kind="forked"]{color:var(--dsw-alias-label-caption);background:var(--dsw-alias-bg-base)}',
      '.wdxt-status[data-kind="maxTokens"]{color:var(--dsw-alias-state-warn-label);border-color:var(--dsw-alias-state-warn-secondary);background:var(--dsw-alias-bg-base)}',
      '.wdxt-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none;animation:wdxt-pulse 1.4s ease-in-out infinite}',
      // 只留色点的状态（运行中 / 完成）不需要胶囊的边框和底色，免得空出一块。
      '.wdxt-status.wdxt-statusBare{border:0;background:transparent;padding:0;max-width:none}',
      '.wdxt-dotStatic{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none;opacity:.8}',
      '@keyframes wdxt-pulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}',
      '@media (prefers-reduced-motion:reduce){.wdxt-dot{animation:none;opacity:1}}',
      // 行尾三个图标键是同一组操作：同一个 20×18 命中区、同一个圆角与颜色，
      // 只有「关闭」默认隐藏到悬停 / 聚焦再出现。
      '.wdxt-open,.wdxt-expand,.wdxt-close{width:20px;height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:0;border-radius:var(--dsw-radius-sm);flex:none;place-items:center;padding:0;font:inherit;font-size:14px;line-height:1;display:grid}',
      // 打开键贴到行尾：和展开键分开，读的时候顺手点它就跳到会话回顾。
      '.wdxt-open{margin-left:auto}',
      '.wdxt-open,.wdxt-expand{opacity:.7}',
      '.wdxt-close{opacity:0}',
      '@media (hover:hover){.wdxt-open:hover,.wdxt-expand:hover,.wdxt-close:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.wdxt-open:focus-visible,.wdxt-expand:focus-visible,.wdxt-close:focus-visible{opacity:1;outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.wdxt-row:hover .wdxt-expand,.wdxt-row:hover .wdxt-close,.wdxt-expand:focus-visible,.wdxt-close:focus-visible{opacity:1}',
      // 展开时单行和详情块连成一张卡片：上半部去底圆角，详情块顶边不留缝。
      '.wdxt-root[data-expanded="true"] .wdxt-row{border-bottom-left-radius:0;border-bottom-right-radius:0}',
      // 操作键永远贴在右侧：展开后行里只剩短片段，auto margin 把这一组送到最右。
      '.wdxt-actions{margin-left:auto;flex:none;align-items:center;gap:2px;display:flex}',
      '.wdxt-detail{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l1);border-top:0;border-radius:0 0 var(--dsw-radius-md) var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);padding:6px 10px 8px;font-size:11px;line-height:16px;max-height:min(240px,40vh);overflow:auto;display:flex;flex-direction:column;gap:4px;animation:wdxt-fade .18s ease-out}',
      '.wdxt-detailLine{margin:0;display:flex;gap:6px;min-width:0}',
      '.wdxt-detailLabel{color:var(--dsw-alias-label-caption);flex:none}',
      '.wdxt-detailText{white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}',
      '.wdxt-row:hover .wdxt-close,.wdxt-close:focus-visible{opacity:1}',
      // 触屏没有 hover：让关闭键保持低透明度可见，否则用户看不到这个控件。
      '@media (hover:none){.wdxt-close{opacity:.55}}',
      '@media (hover:hover){.wdxt-close:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.wdxa-pane{flex-direction:column;gap:8px;display:flex}',
      '.wdxa-meta{min-height:20px;align-items:center;gap:8px;display:flex}',
      '.wdxa-composer{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:4px;padding:8px 8px 6px;display:flex}',
      '.wdxa-composer:focus-within{border-color:var(--dsw-alias-state-business-primary)}',
      '.wdxa-textarea{box-sizing:border-box;width:100%;min-height:58px;resize:none;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary);padding:2px 4px 0;font:inherit;font-size:13px;line-height:20px}',
      '.wdxa-textarea::placeholder{color:var(--dsw-alias-label-caption)}',
      '.wdxa-toolbar{align-items:center;gap:6px;min-width:0;display:flex}',
      '.wdxa-modelWrap{position:relative;color:var(--dsw-alias-label-secondary);cursor:pointer;border-radius:var(--dsw-radius-sm);min-width:0;max-width:260px;height:28px;align-items:center;gap:4px;padding:0 4px 0 6px;font-size:12px;line-height:20px;display:flex}',
      '@media (hover:hover){.wdxa-modelWrap:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxa-modelWrap:focus-within{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}',
      '.wdxa-modelIcon{flex:none;color:var(--dsw-alias-label-tertiary)}',
      '.wdxa-modelName{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}',
      '.wdxa-modelMeasure{position:absolute;visibility:hidden;white-space:nowrap;pointer-events:none;left:0;top:0;width:max-content;max-width:none;font:inherit;font-size:12px;line-height:20px}',
      '.wdxa-modelChevron{color:var(--dsw-alias-label-caption);flex:none}',
      '.wdxa-modelSelect{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;border:0;margin:0;padding:0;font:inherit;appearance:none;-webkit-appearance:none}',
      '.wdxa-modelSelect:disabled{cursor:default}',
      '.wdxa-spacer{flex:1}',
      '.wdxa-send{width:32px;height:32px;border-radius:50%;background:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-primary-foreground);cursor:pointer;border:0;flex:none;place-items:center;padding:0;display:grid}',
      '@media (hover:hover){.wdxa-send:hover:not(:disabled){background:var(--dsw-alias-button-info-hover,var(--dsw-alias-state-business-primary))}}',
      '.wdxa-send:disabled{opacity:.45;cursor:default}',
      '.wdxa-clear{color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;margin-left:auto;padding:0;font:inherit;font-size:11px;line-height:16px;text-decoration:underline}',
      '@media (hover:hover){.wdxa-clear:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxa-list{flex-direction:column;gap:8px;display:flex}',
      '.wdxa-item{border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:6px;padding:8px 10px;display:flex}',
      '.wdxa-q{color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-weight:500;overflow-wrap:anywhere}',
      '.wdxa-answer{color:var(--dsw-alias-label-primary);max-height:260px;overflow:auto;font-size:12px;line-height:19px}',
      '.wdxa-pre{white-space:pre-wrap;margin:0;font:inherit}',
      '.wdxa-loading{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
      '.wdxa-error{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
      '.wdxa-note{color:var(--dsw-alias-label-tertiary);margin:2px 0 0;font-size:12px;line-height:18px}',
      '.wdxp-page{box-sizing:border-box;height:100%;min-height:0;flex-direction:column;gap:14px;padding:14px 14px 24px;display:flex;color:var(--dsw-alias-label-primary);overflow:auto}',
      '.wdxp-tabs{box-sizing:border-box;align-items:center;gap:14px;border-bottom:.5px solid var(--dsw-alias-border-l3);display:flex}',
      '.wdxp-tab{color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;margin:0;padding:2px 0 9px;font:inherit;font-size:13px;font-weight:500;line-height:18px;position:relative;align-items:center;gap:6px;display:inline-flex}',
      '@media (hover:hover){.wdxp-tab:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxp-tab:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:2px;border-radius:var(--dsw-radius-sm)}',
      '.wdxp-tabActive{color:var(--dsw-alias-label-primary)}',
      '.wdxp-tabActive:after{content:"";position:absolute;right:0;bottom:-1px;left:0;background:var(--dsw-alias-state-business-primary);border-radius:2px;height:2px}',
      '.wdxp-pane{min-width:0;flex-direction:column;gap:8px;display:flex}',
      '.wdxp-pane[hidden]{display:none}',
      '.wdxp-body{min-width:0}',
      '.wdxp-rows{flex-direction:column;gap:8px;display:flex}',
      '.wdxp-list{flex-direction:column;gap:4px;margin:0;padding:0;list-style:none;display:flex}',
      '.wdxp-item{min-width:0;flex-direction:column;gap:2px;margin:0;padding:0;display:flex}',
      '.wdxp-row{box-sizing:border-box;width:100%;border:0;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:inherit;font:inherit;text-align:left;cursor:pointer;align-items:flex-start;gap:10px;padding:8px 10px;display:flex}',
      '@media (hover:hover){.wdxp-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxp-row:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:-1px}',
      '.wdxp-rowText{overflow-wrap:anywhere;white-space:normal;flex:1;min-width:0;font-size:13px;line-height:19px}',
      '.wdxp-rowTextClamp{-webkit-line-clamp:1;-webkit-box-orient:vertical;display:-webkit-box;overflow:hidden}',
      '.wdxp-rowMetaCol{flex-direction:column;align-items:flex-end;flex:none;gap:0;display:flex}',
      '.wdxp-rowTitle{color:var(--dsw-alias-label-primary);-webkit-line-clamp:2;-webkit-box-orient:vertical;text-align:left;overflow-wrap:anywhere;white-space:normal;flex:1;min-width:0;margin-bottom:2px;font-size:13px;line-height:18px;display:-webkit-box;overflow:hidden}',
      '.wdxp-rowInterval{color:var(--dsw-alias-label-tertiary);white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;margin-top:1px;font-size:10px;line-height:11px}',
      '.wdxp-rowMeta{color:var(--dsw-alias-label-caption);white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;margin-top:2px;font-size:11px;line-height:15px}',
      '.wdxp-note{color:var(--dsw-alias-label-tertiary);align-items:center;gap:6px;margin:2px 0 0;font-size:12px;line-height:18px;display:flex}',
      '.wdxp-link{color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:0;padding:0;font:inherit;font-size:12px;line-height:18px;text-decoration:underline;align-self:flex-start;text-align:left}',
      '@media (hover:hover){.wdxp-link:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxh-row{align-items:flex-start;flex:none}',
      '.wdxh-toolbar{align-items:center;flex-wrap:wrap;gap:6px 8px;min-height:18px;display:flex}',
      '.wdxh-refresh{color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;border-radius:var(--dsw-radius-sm);width:20px;height:20px;flex:none;place-items:center;margin-left:auto;padding:0;display:grid}',
      '@media (hover:hover){.wdxh-refresh:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.wdxh-refresh:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.wdxp-filters{align-items:center;flex-wrap:wrap;gap:4px;display:flex}',
      '.wdxp-filter{box-sizing:border-box;height:22px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);cursor:pointer;border:.5px solid transparent;align-items:center;gap:4px;padding:0 7px;font:inherit;font-size:11px;line-height:16px;display:inline-flex}',
      '@media (hover:hover){.wdxp-filter:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxp-filter:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:1px}',
      '.wdxp-filterActive{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}',
      '.wdxp-filterCount{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-caption);font-size:10px}',
      '.wdxh-kind{color:var(--dsw-alias-label-caption);align-items:center;gap:5px;flex:none;margin-top:1.5px;font-size:10px;line-height:16px;display:inline-flex}',
      '.wdxh-kindDot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}',
      '.wdxh-kindDot[data-kind="progress"]{background:var(--dsw-alias-state-business-primary)}',
      '.wdxh-kindDot[data-kind="summary"]{background:var(--dsw-alias-state-success-primary)}',
      '.wdxh-kindDot[data-kind="local"]{background:var(--dsw-alias-state-warn-label)}',
      '.wdxh-kindDot[data-kind="advisor"]{background:var(--dsw-alias-label-secondary)}',
      '.wdxp-statusDot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}',
      '.wdxp-groups{flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;display:flex}',
      '.wdxp-group{border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);min-width:0;overflow:hidden}',
      '.wdxp-groupHead{box-sizing:border-box;width:100%;border:0;background:0 0;color:inherit;font:inherit;text-align:left;cursor:pointer;flex-wrap:wrap;align-items:center;gap:4px 6px;padding:7px 9px;display:flex}',
      '@media (hover:hover){.wdxp-groupHead:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxp-groupHead:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:-1px}',
      '.wdxp-groupTitle{color:var(--dsw-alias-label-primary);white-space:nowrap;text-overflow:ellipsis;flex:0 1 auto;min-width:0;font-size:12px;line-height:18px;font-weight:600;overflow:hidden}',
      '.wdxp-groupCount{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-base);border-radius:4px;flex:none;padding:0 5px;font-size:10px;line-height:16px;font-variant-numeric:tabular-nums}',
      '.wdxp-groupPending{color:var(--dsw-alias-state-warn-label);align-items:center;gap:4px;flex:none;font-size:10px;line-height:16px;display:inline-flex}',
      '.wdxp-groupTime{color:var(--dsw-alias-label-caption);white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;margin-left:auto;font-size:10px;line-height:16px}',
      '.wdxp-groupCaret{color:var(--dsw-alias-label-caption);flex:none;font-size:10px;line-height:1}',
      '.wdxp-groupBody{border-top:.5px solid var(--dsw-alias-border-l3);padding:4px 6px 6px}',
      '.wdxp-groupList{margin-top:2px}',
      '.wdxp-groupBody .wdxp-row{background:var(--dsw-alias-bg-base)}',
      '.wdxh-note{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}',
      '.wdxp-groupBody .wdxp-rowMeta{color:var(--dsw-alias-label-caption);white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;margin-top:2px;font-size:11px;line-height:15px}',
      '.wdxh-count{color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}',
      '.wdxh-detail{border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);max-height:260px;flex-direction:column;gap:6px;margin-top:2px;padding:8px 10px;display:flex;overflow:auto}',
      '.wdxh-line{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;white-space:pre-wrap;margin:0;font-size:12px;line-height:18px}',
      '.wdxh-adviceMeta{color:var(--dsw-alias-label-caption);font-size:11px}',
      '.wdxh-label{color:var(--dsw-alias-label-caption);margin-right:4px;font-size:11px}',
      '.wdxh-repeat{color:var(--dsw-alias-state-business-primary);font-variant-numeric:tabular-nums;flex:none;font-size:10px;line-height:16px}',
      '.wdxp-skeleton{flex-direction:column;gap:2px;display:flex}',
      '.wdxp-skeletonRow{height:38px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-skeleton)}',
      // 状态芯片：和模型选择器同一规格的 28px 触发器，跟在它左边，随时看得到顾问状态。
      '.wdxa-chip{box-sizing:border-box;height:28px;max-width:200px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:13px;line-height:20px;align-items:center;gap:4px;min-width:0;flex:none;padding:0 6px 0 8px;display:flex;text-align:left}',
      '@media (hover:hover){.wdxa-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxa-chip:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}',
      '.wdxa-chipDot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);flex:none}',
      '.wdxa-chipDot[data-state="unselected"],.wdxa-chipDot[data-state="same"]{background:var(--dsw-alias-state-warn-label)}',
      '.wdxa-chipDot[data-state="off"]{background:var(--dsw-alias-label-tertiary)}',
      '.wdxa-chipDot[data-state="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.wdxa-chipLabel{color:var(--dsw-alias-label-tertiary);flex:none}',
      '.wdxa-chipName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}',
      '.wdxa-chipName[data-state="off"]{color:var(--dsw-alias-label-tertiary)}',
      // DSH 的输入框行在窄模式下会挂 `data-model-compact`，同时设置
      // `--dsh-composer-model-text-display:none` / `--dsh-composer-model-icon-display:block`。
      // 顾问芯片直接用宿主这两个信号：文字跟着模型标签一起隐藏，图标跟着一起出现，
      // 不猜断点、也不用测量 DOM。
      '.wdxa-chipExpanded{min-width:0;align-items:center;gap:4px;display:var(--dsh-composer-model-text-display,flex)}',
      '.wdxa-chipCompact{display:var(--dsh-composer-model-icon-display,none)}',
      '.wdxa-chipCompactInner{align-items:center;justify-content:center;gap:3px;display:flex}',
      '[data-model-compact] .wdxa-chip{width:28px;max-width:none;padding:0;justify-content:center;gap:0}',
      '.wdxa-chipIcon{width:16px;height:16px;color:var(--dsw-alias-label-secondary);display:block;flex:none}',
      '.wdxa-chipDotCompact{width:5px;height:5px}',
      '.wdxa-backdrop{position:absolute;bottom:calc(100% + 4px);left:0;right:0;z-index:100;display:flex;justify-content:center}',
      '.wdxa-backdropBelow{bottom:auto;top:calc(100% + 4px)}',
      '.wdxa-card{box-sizing:border-box;width:min(260px,100%);max-height:min(520px,60vh);border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu,var(--dsw-alias-bg-base));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);flex-direction:column;display:flex;overflow:hidden}',
      '.wdxa-head{padding:14px 16px 8px;display:flex;flex-direction:column;gap:2px}',
      '.wdxa-title{font-size:14px;line-height:20px;font-weight:600}',
      '.wdxa-hint{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}',
      '.wdxa-list{flex:1;min-height:0;overflow-y:auto;padding:4px 8px 8px;display:flex;flex-direction:column;gap:1px}',
      '.wdxa-option{box-sizing:border-box;width:100%;border:0;background:0 0;color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;font-size:13px;line-height:18px;align-items:center;gap:6px;padding:5px 7px;border-radius:var(--dsw-radius-md);display:flex;text-align:left;min-height:34px}',
      '@media (hover:hover){.wdxa-option:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxa-option:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:-1px}',
      '.wdxa-optionSticky{position:sticky;top:0;z-index:1;background:var(--dsw-specific-menu,var(--dsw-alias-bg-base))}',
      '.wdxa-check{flex:none;width:14px;color:var(--dsw-alias-state-success-primary);display:inline-flex;justify-content:center}',
      '.wdxa-optionName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:400;line-height:18px}',
      '.wdxa-optionProvider{color:var(--dsw-alias-label-tertiary);flex:none;margin-left:auto;font-size:12px;line-height:16px}',
      '.wdxa-note{padding:12px 16px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}',
      '.wdxa-error{color:var(--dsw-alias-state-error-primary);padding:4px 16px 8px;font-size:11px;line-height:16px}',
      '.wdxa-entryRow{box-sizing:border-box;width:100%;border:0;background:0 0;color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit;font-size:13px;line-height:20px;height:34px;align-items:center;gap:6px;padding:0 8px;border-radius:var(--dsw-radius-md);display:flex;text-align:left}',
      '.wdxa-entryRow:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.wdxa-entryRow:disabled{cursor:default;opacity:.5}',
      '.wdxa-entryLabel{flex:none;white-space:nowrap}',
      '.wdxa-entryValue{color:var(--dsw-alias-label-tertiary);margin-left:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex:auto}',
      '.wdxa-entryChevron{width:12px;height:12px;color:var(--dsw-alias-menu-icon);flex:none;display:inline-flex;align-items:center;justify-content:center}',
      '.wdxa-backRow{box-sizing:border-box;width:100%;border:0;background:0 0;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:12px;line-height:18px;padding:6px 8px;display:flex;align-items:center;gap:4px;border-bottom:.5px solid var(--dsw-alias-border-l2);margin-bottom:4px}',
      '.wdxl-toolbar{align-items:center;flex-wrap:wrap;gap:6px 10px;display:flex}',
      '.wdxl-status{color:var(--dsw-alias-label-tertiary);min-width:0;font-size:11px;line-height:16px}',
      '.wdxl-spacer{margin-left:auto}',
      '.wdxl-list{flex-direction:column;gap:4px;margin:0;padding:0;list-style:none;display:flex}',
      '.wdxl-row{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);min-width:0;flex-direction:column;gap:2px;padding:8px 10px;display:flex}',
      '.wdxl-head{align-items:center;gap:6px;display:flex}',
      '.wdxl-kind{color:var(--dsw-alias-label-caption);flex:none;font-size:10px;line-height:16px}',
      '.wdxl-kind[data-kind="advisor"]{color:var(--dsw-alias-label-secondary)}',
      '.wdxl-kind[data-kind="progress"]{color:var(--dsw-alias-state-business-primary)}',
      '.wdxl-kind[data-kind="recap"]{color:var(--dsw-alias-state-success-primary)}',
      '.wdxl-badge{border-radius:999px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);flex:none;padding:0 6px;font-size:10px;line-height:16px}',
      '.wdxl-badge[data-event="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.wdxl-badge[data-event="done"]{color:var(--dsw-alias-label-primary)}',
      '.wdxl-time{color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums;flex:none;margin-left:auto;font-size:10px;line-height:16px}',
      '.wdxl-text{color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;font-size:12px;line-height:18px}',
      '.wdxl-detail{color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;font-size:11px;line-height:16px}',
      '.wdxl-eventError{color:var(--dsw-alias-state-error-primary)}',
      '.wdxl-groupHead{width:100%;padding:0;border:0;background:transparent;color:inherit;text-align:left;font:inherit;cursor:pointer;flex-direction:column;gap:2px;display:flex}',
      '.wdxl-groupHead:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
      '.wdxl-chevron{flex:none;margin-left:auto;color:var(--dsw-alias-label-tertiary);transition:transform 120ms ease}',
      '.wdxl-chevronOpen{transform:rotate(180deg)}',
      '.wdxl-groupBody{flex-direction:column;gap:4px;margin-top:4px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l2);display:flex}',
      '.wdxl-groupItem{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);flex-direction:column;gap:2px;padding:6px 8px;display:flex}',
      '.wdxl-stats{flex-direction:column;gap:4px;display:flex}',
      '.wdxl-stat{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:4px;padding:8px 10px;display:flex}',
      '.wdxl-statHead{align-items:center;gap:6px;flex-wrap:wrap;display:flex}',
      '.wdxl-statLabel{color:var(--dsw-alias-label-secondary);flex:none;font-size:11px;line-height:16px}',
      '.wdxl-statModel{color:var(--dsw-alias-label-tertiary);min-width:0;flex:1;font-size:10px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.wdxl-statCalls{color:var(--dsw-alias-label-caption);flex:none;font-size:10px;line-height:16px}',
      '.wdxl-statGrid{grid-template-columns:repeat(3,minmax(0,1fr));gap:2px 8px;display:grid}',
      '.wdxl-statCell{gap:4px;min-width:0;font-size:10px;line-height:16px;display:flex}',
      '.wdxl-statKey{color:var(--dsw-alias-label-caption);flex:none}',
      '.wdxl-statVal{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.wdxl-share{border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:6px;padding:8px 10px;display:flex}',
      '.wdxl-shareHead{align-items:center;gap:8px;display:flex}',
      '.wdxl-shareTitle{color:var(--dsw-alias-label-secondary);flex:1;min-width:0;font-size:11px;line-height:16px}',
      '.wdxl-shareTotal{color:var(--dsw-alias-label-caption);flex:none;font-size:10px;line-height:16px;font-variant-numeric:tabular-nums}',
      '.wdxl-shareTrack{border-radius:999px;background:var(--dsw-alias-bg-base);height:6px;display:flex;overflow:hidden}',
      '.wdxl-shareSeg{height:100%;min-width:0;flex:none}',
      '.wdxl-shareSeg[data-kind="main"]{background:var(--dsw-alias-state-business-primary)}',
      '.wdxl-shareSeg[data-kind="summary"]{background:var(--dsw-alias-state-success-primary)}',
      '.wdxl-shareSeg[data-kind="advisor"]{background:var(--dsw-alias-state-warn-primary)}',
      '.wdxl-shareLegend{gap:4px 10px;flex-wrap:wrap;display:flex}',
      '.wdxl-shareItem{align-items:center;gap:4px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;font-size:10px;line-height:16px;font-variant-numeric:tabular-nums;display:flex}',
      '.wdxl-shareDot{width:6px;height:6px;border-radius:999px;flex:none}',
      '.wdxl-shareDot[data-kind="main"]{background:var(--dsw-alias-state-business-primary)}',
      '.wdxl-shareDot[data-kind="summary"]{background:var(--dsw-alias-state-success-primary)}',
      '.wdxl-shareDot[data-kind="advisor"]{background:var(--dsw-alias-state-warn-primary)}',
      '.wdxl-shareName{color:var(--dsw-alias-label-secondary)}',
      '.wdxl-sharePercent{color:var(--dsw-alias-label-primary)}',
      '.wdxl-structureToggle{align-items:center;gap:4px;width:100%;padding:4px 0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);text-align:left;cursor:pointer;font:inherit;display:flex}',
      '.wdxl-structureToggle:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}',
      '.wdxl-structure{flex-direction:column;gap:6px;max-height:280px;padding:6px 8px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);display:flex;overflow:auto}',
      '.wdxl-structureKind{flex-direction:column;gap:3px;display:flex}',
      '.wdxl-structureHead{align-items:center;gap:6px;display:flex;flex-wrap:wrap}',
      '.wdxl-structureHead strong{color:var(--dsw-alias-label-secondary);font-size:11px}',
      '.wdxl-structureHead span{color:var(--dsw-alias-label-tertiary);font-size:10px}',
      '.wdxl-structureMsgs{flex-direction:column;gap:3px;display:flex}',
      '.wdxl-structureMsg{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);flex-direction:column;gap:1px;padding:4px 6px;display:flex}',
      '.wdxl-structureMsgHead{color:var(--dsw-alias-label-secondary);font-size:10px;line-height:15px}',
      '.wdxl-structurePreview{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    ].join('')

    // 顶栏入口只挂 4 条规则，不跟着面板一起重复注入整份 CSS。
    var HEADER_CSS = [
      '.wdxr-headerBtn{width:26px;height:26px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .14s,color .14s}',
      '@media (hover:hover){.wdxr-headerBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}}',
      '.wdxr-headerBtn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}',
      '.wdxr-headerBtn svg{display:block}',
    ].join('')

    function PluginStyles(props) {
      var scope = props && props.scope ? ':' + props.scope : ''
      return h('style', { 'data-plugin-css': NS + scope }, CSS)
    }

    // -------------------------------------------------------------- locale

    var zh = {
      'settings.intro': '上半部分是各功能开关，下半部分是回复与工作偏好；这些偏好只打进 system prompt，不改变任务目标和工具权限。',
      'settings.group.features': '功能',
      'settings.group.advisor': '顾问',
      'settings.advisor.title': '顾问开关（当前会话）',
      'settings.advisor.description': '开关和模型只作用于当前会话，其它会话各自保留自己的状态。审阅主模型的工作并给出建议；选择入口是输入框右下角模型选择器左边的「顾问」芯片。',
      'settings.advisorMode.title': '顾问介入方式',
      'settings.advisorMode.description': '选择顾问什么时候查看主模型的工作（全局设置）：tool = 主模型需要时自己调 advisor 工具；proactive = 每 N 步由运行时审阅。',
      'settings.advisorMode.tool': '主模型自行调阅（advisor 工具）',
      'settings.advisorMode.proactive': '定期审阅（每 N 步）',
      'settings.advisorMode.periodic': '定期审阅（旧名字）',
      'settings.advisorInterval.title': '审阅间隔',
      'settings.advisorInterval.description': 'proactive 模式下主模型每走这么多步，顾问审阅一次；tool 模式不读这个值。数字越小检查越勤，但更慢、更费电量（全局设置，保存后对所有会话生效）。',
      'settings.advisorInterval.unit': '步',
      'settings.advisorReasoning.title': '顾问思考强度',
      'settings.advisorReasoning.description': '顾问审阅前思考多久。越高审阅越仔细，但更慢、更费 token；模型不支持某档时会自动降到它支持的档位（当前会话设置，选完立即生效）。',
      'settings.advisorReasoning.default': '默认（high）',
      'settings.advisorReasoning.off': '不思考',
      'settings.advisorReasoning.minimal': '最少',
      'settings.advisorReasoning.low': '低',
      'settings.advisorReasoning.medium': '中',
      'settings.advisorReasoning.high': '高',
      'settings.advisorReasoning.xhigh': '很高',
      'settings.advisorReasoning.max': '最高',
      'settings.advisor.note': '顾问模型只读当前对话快照，不调用任何工具。tool 模式的建议作为 advisor 工具结果回到主模型；proactive 模式的建议作为运行时上下文进入会话，并记录在「会话回顾」的审阅里。',
      'settings.advisor.saveFirst': '先保存当前设置失败；请重试后再改顾问。',
      'settings.advisorModel.title': '顾问模型',
      'settings.advisorModel.description': '当前会话的顾问模型；输入框旁「顾问」芯片和这里是同一条会话的选择，选完立即生效，不用点保存',
      'settings.advisorModel.none': '无（不使用顾问）',
      'settings.advisorModel.noModelHint': '顾问已开启，但当前会话还没选顾问模型，不会审阅。',
      'settings.advisorModel.sameMainHint': '当前顾问和主模型相同（或同属 DeepSeek 系），不会审阅；换一个别的模型。',
      'settings.advisorModel.sameMainOption': '（与主模型相同，不会审阅）',
      'settings.advisorModel.loading': '正在读取模型目录…',
      'settings.advisorModel.unavailable': '模型目录读不出来；在插件管理页把插件关掉再打开（重载 Host）后重试',
      'settings.advisorModel.routeMissing': 'Host 侧插件还没加载顾问路由；在插件管理页把插件关掉再打开即可重载，不用重启 DSH。',
      'settings.advisorModel.unavailableModel': '（不在当前目录）',
      'reply.group.reply': '回复方式',
      'reply.verbosity.title': '输出详细程度',
      'reply.verbosity.description': '选择回复包含细节的详细程度',
      'reply.verbosity.low': '短',
      'reply.verbosity.medium': '标准',
      'reply.verbosity.high': '详细',
      'reply.actionable.title': '便于行动',
      'reply.actionable.description': '先给结果和下一步，少铺垫；能一句话说清就不展开；保留风险与失败条件',
      'reply.eli5.title': 'ELI5 模式',
      'reply.eli5.description': '默认用 ELI5 的方式和我说话，如果我要求则深入讲解',
      'settings.group.workstyle': '工作方式',
      'potato.title': '土豆姐模式',
      'potato.description': '先证据后结论、先复述目标、修根因而不是打补丁、用夸张的高标准逼出更彻底的解法（默认开启）',
      'potato.note': '开启后这组工作要求会注入 system prompt；只约束做事方式，不改变任务目标、工具权限和安全规则。',
      'reply.style.title': '回复风格',
      'reply.style.description': '选择整体语气和表达方式',
      'reply.style.default': '默认',
      'reply.style.professional': '专业',
      'reply.style.friendly': '亲和',
      'reply.style.blunt': '直接',
      'reply.style.follow': '跟随我的风格',
      'reply.style.option.default.desc': '中立、简洁',
      'reply.style.option.professional.desc': '精确、结构化，少口语',
      'reply.style.option.friendly.desc': '温和、有耐心，术语先解释',
      'reply.style.option.blunt.desc': '直说问题和取舍',
      'reply.style.option.follow.desc': '模仿你在这段对话里的句式与用词',
      'reply.custom.title': '自定义指令',
      'reply.custom.description': '补充只影响回复表达的指令，优先级高于上面的长度和风格',
      'reply.custom.placeholder': '例如：先给结论；用中文解释术语；不要使用「首先/其次」。',
      'settings.title': '显示预测消息',
      'settings.description': '根据对话预测你接下来要发送的消息',
      'settings.turnLine': '输入框上的一行',
      'settings.turnLine.note': '这一行只是界面提示，不进入模型上下文；实时进度和活动流水本地生成，语义摘要打开时每轮调用一次便宜模型。',
      'settings.recap.title': '语义摘要',
      'settings.recap.description': '每轮用一次便宜模型，写一行「现在到哪」；模型失败时退回本地摘要',
      'settings.recapProgress.title': '实时进度',
      'settings.recapProgress.description': '一轮跑久了还没给你回复时，按设置的间隔（默认 10 分钟）在「会话回顾」里记一条进度；工具调用和思考不算回复',
      'settings.recapStallSeconds.title': '进度记录间隔（秒）',
      'settings.recapStallSeconds.description': '一轮运行中多久没给你回复后开始记进度，之后每隔这么久再记一条；默认 600 秒 = 10 分钟',
      'settings.pendingTurns.title': '待跟进窗口（最近 N 轮）',
      'settings.pendingTurns.description': '在「会话回顾」里把最近这么多轮的问题/下一步标成待跟进；默认 3',
      'settings.recapActivity.title': '活动流水',
      'settings.recapActivity.description': '正在读文件、跑命令、改代码；本地生成，零模型调用（默认关闭）',
      'settings.recapJobs.title': '后台任务进度',
      'settings.recapJobs.description': '本轮结束或停在等你回答、而后台任务还在跑时，读取它的最新输出并结合本轮上下文写成一条进度；没有新输出就不记（需开启「实时进度」）',
      'settings.advanced': '高级（一般不用改）',
      'settings.advancedHide': '收起高级设置',
      'settings.btwHint': '提示：右侧 WDX Relief 面板的「旁问」Tab 可以直接问当前模型，底部可以选旁问模型；问答不会进入主上下文。',
      'settings.summary': '预测下一句，输入框上给一行实时进度；右侧面板按轮次看摘要、进度和待跟进，并可旁问且不污染上下文。',
      'reply.group.toolRepair': '工具调用守卫',
      'settings.toolRepair.title': '工具调用泄漏守卫',
      'settings.toolRepair.description': '模型把工具调用写成正文、这一步没有工具卡却正常结束时，当场检测并在同一轮内纠正重发',
      'settings.toolRepairJson.title': '参数 JSON 损坏自动重发',
      'settings.toolRepairJson.description': '工具调用的参数不是合法 JSON（被截断、混入思考标记）时，在同一轮里追加纠正并让模型分块重发；关掉后这类失败直接报错',
      'settings.toolRepairLang.title': '修复提示语言',
      'settings.toolRepairLang.description': '注入的纠正与拦截原因用中文还是英文',
      'settings.toolRepairLang.zh': '中文',
      'settings.toolRepairLang.en': 'English',
      'settings.toolRepairMaxCorrections.title': '每轮最多纠正次数',
      'settings.toolRepairMaxCorrections.description': '0 表示只标记不自动纠正；默认 2',
      'settings.toolRepairDebugLog.title': '诊断日志',
      'settings.toolRepairDebugLog.description': '输出检测、拦截与修复过程日志（默认关闭）',
      'turn.pending': '还没回复',
      'turn.dismiss': '本轮不再显示这一行',
      'turn.expand': '展开完整内容',
      'turn.collapse': '收起完整内容',
      'turn.detailSummary': '摘要',
      'turn.detailJobs': '后台任务',
      'turn.detailActivity': '动作',
      'turn.status.stalledFor': '无新输出 {duration}',
      'turn.status.answer': '等你回答',
      'turn.status.approval': '待批准',
      'turn.status.approvalFor': '待批准 {tool}',
      'turn.errorReason': '原因：{reason}',
      'turn.status.done': '已完成',
      'turn.status.aborted': '已取消',
      'turn.status.error': '出错',
      'turn.status.blocked': '已拦截',
      'turn.status.interrupted': '已中断',
      'turn.status.maxTokens': '输出上限',
      'turn.status.forked': '已分叉',
      'turn.took': '第 {turn} 轮 · 用时 {duration}',
      'turn.repeat': '{label} ×{count}',
      'turn.progressHint': '每 {duration} 在「会话回顾」记一条进度',
      'turn.noteStale': '已 {duration}没更新',
      'turn.noteStaleHint': '这条进度之后已 {duration} 没有新进度：页面不在前台时不写，回到前台后最迟等一个间隔补一条',
      'duration.seconds': '{s} 秒',
      'duration.minutes': '{m} 分 {s} 秒',
      'duration.minuteOnly': '{m} 分',
      'duration.hours': '{h} 小时 {m} 分',
      'duration.hoursOnly': '{h} 小时',
      'turn.verb.read': '读取',
      'turn.verb.write': '修改',
      'turn.verb.command': '运行',
      'turn.verb.search': '查找',
      'turn.verb.web': '查网页',
      'turn.verb.todo': '更新待办',
      'turn.verb.delegate': '子任务',
      'turn.verb.present': '整理交付',
      'turn.verb.ask': '等你回答',
      'turn.verb.skill': '加载技能',
      'turn.verb.other': '调用',
      'settings.defaultTab.title': '默认 Tab',
      'settings.defaultTab.description': '打开右侧 WDX Relief 面板时先显示哪个 Tab；默认「会话回顾」',
      'settings.defaultTab.recaps': '会话回顾',
      'settings.defaultTab.btw': '旁问',
      'settings.defaultTab.trace': '日志',
      'panel.title': 'WDX Relief',
      'panel.guide': '按轮次看进度与摘要，也可以随手旁问',
      'panel.open': '打开 WDX Relief：会话回顾 / 旁问',
      'panel.refresh': '刷新',
      'section.recaps': '会话回顾',
      'panel.recapEmpty': '还没有生成过摘要或进度记录；聊过一轮，或一轮跑久了还没回复时就会出现',
      'panel.recapEmptySummary': '还没有摘要；聊过一轮后会出现',
      'panel.recapEmptyProgress': '还没有进度记录；一轮跑久了还没给你回复时会出现',
      'panel.recapEmptyOff': '语义摘要和实时进度都已关闭；在插件设置里打开一个后才会记录',
      'panel.recapNoSession': '先打开一个会话',
      'panel.recapError': '回顾历史读取失败',
      'panel.recapRouteMissing': '回顾历史路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH',
      'panel.recapRetry': '重试',
      'panel.recapCount': '共 {count} 条',
      'panel.recapRequest': '要求',
      'panel.recapReply': '回复',
      'panel.recapQuestion': '待回答',
      'panel.recapFilterSummary': '摘要',
      'panel.recapFilterProgress': '进度',
      'panel.recapTagSummary': '摘要',
      'panel.recapTagLocal': '本地摘要',
      'panel.recapTagProgress': '进度',
      'panel.recapFilterReview': '审阅',
      'panel.recapTagReview': '审阅',
      'panel.recapGroupReview': '审阅 {count}',
      'panel.recapReviewModel': '顾问模型',
      'panel.recapReviewLines': '共 {count} 行',
      'panel.recapReviewRepeat': '重复',
      'panel.recapReviewRepeatDetail': '{count} 次 · 第 {first}–{last} 步',
      'panel.recapReviewSteps': '距上次审阅',
      'panel.recapReviewDuration': '用时',
      'panel.recapReviewEmpty': '这个筛选下还没有审阅记录',
      'panel.recapFilterEmpty': '这个筛选下还没有记录',
      'panel.recapUnknownTurn': '更早的记录',
      'panel.recapOrderDesc': '最新在前',
      'panel.recapOrderAsc': '最早在前',
      'panel.recapGroupProgress': '进度 {count}',
      'panel.recapJobGroup': '后台任务 · {name}',
      'panel.recapJobGroupGeneric': '后台任务',
      'panel.recapGroupSummary': '摘要 {count}',
      'panel.recapGroupSpan': '{time} · 用时 {duration}',
      'panel.recapGroupJobTime': '{time} · 任务已运行 {duration}',
      'panel.recapPending': '待跟进',
      'panel.recapFilterPending': '待跟进',
      'panel.recapPendingCount': '{count} 轮',
      'panel.recapPendingCountOne': '{count} 轮',
      'panel.recapPendingEmpty': '目前没有待跟进的轮次',
      'panel.recapPendingRunning': '正在跑的这轮不标待跟进；已结束的轮次仍会保留',
      'panel.recapPendingNoSummary': '语义摘要已关闭；待跟进标记来自摘要记录，打开摘要后才会出现',
      'panel.recapPendingHint': '这一轮结束时留下了问题或下一步',
      'progress.turn': '第 {turn} 轮',
      'progress.turnLabel': '轮次',
      'progress.quietLabel': '未回复',
      'progress.elapsedLabel': '总耗时',
      'progress.stepsLabel': '步数',
      'progress.stepsCount': '{count} 步',
      'progress.interval': '第 {from}–{to} 分',
      'progress.intervalOne': '第 {minute} 分',
      'progress.intervalShort': '{from}–{to} 分',
      'progress.intervalOneShort': '{minute} 分',
      'progress.intervalLabel': '时间窗',
      'progress.doing': '在{actions}',
      'progress.actions': '本段动作',
      'progress.hostLabel': '来源',
      'progress.hostSource': 'Host 补记（页面不在时）',
      'progress.noOutput': '这段时间没有新输出',
      'progress.activityOnly': '在推进，暂无新的说明',
      'progress.command': '运行命令',
      'progress.open': '在会话回顾里查看这一轮',
      'progress.jobsRunning': '后台任务 {count} 个运行中',
      'progress.jobsRunningOne': '后台任务运行中',
      'progress.jobsStillRunning': '后台任务 {count} 个仍在运行',
      'progress.jobsStillRunningOne': '后台任务仍在运行',
      'progress.jobAbout': '关于「{goal}」：',
      'progress.jobGeneric': '后台任务',
      'progress.jobKindName': '{kind} 任务',
      'progress.jobRunningLabel': '「{label}」还在运行',
      'progress.jobElapsed': '已运行 {duration}',
      'progress.jobNameElapsed': '「{name}」已运行 {duration}',
      'progress.jobLastOutput': '最近输出：{line}',
      'progress.jobNoOutput': '还没有输出',
      'section.btw': '旁问',
      'btw.placeholder': '问点什么…',
      'btw.ask': '问',
      'btw.asking': '回答中…',
      'btw.stop': '停止',
      'btw.clear': '清空',
      'btw.empty': '还没有旁问',
      'btw.error': '旁问失败',
      'btw.noSession': '先打开一个会话，才能带着上下文旁问。',
      'btw.cancelled': '已取消',
      'btw.model': '模型',
      'advisor.title': '选择顾问',
      'advisor.hint': '建议选更强的模型',
      'advisor.rowLabel': '顾问',
      'advisor.chipPick': '还没选顾问；点一下选择',
      'advisor.chipCurrent': '当前顾问：{model}；点一下换',
      'advisor.chipOff': '顾问已关闭；点一下查看已选的顾问',
      'advisor.chipOffEmpty': '顾问已关闭、还没选模型；点一下选顾问（在设置页打开当前会话的开关后才会审阅）',
      'advisor.chipFailed': '读取失败',
      'advisor.chipSameMain': '当前顾问和主模型是同一个模型，不会审阅；点一下换一个',
      'advisor.unselected': '未选顾问',
      'advisor.modelLabel': '模型',
      'advisor.modelListTitle': '选择顾问模型',
      'advisor.backToAdvisor': '选择顾问',
      'advisor.chipFailedTitle': '顾问目录读取失败；点一下重试',
      'advisor.emptySameModel': '主模型已经是 DeepSeek，不用再选 DeepSeek 做顾问；换个别的模型再选。',
      'advisor.disabled': '未启用',
      'advisor.none': '不用顾问',
      'advisor.loading': '正在读取模型目录…',
      'advisor.empty': '暂无可用模型',
      'advisor.reasoningLabel': '推理等级',
      'advisor.reasoningTitle': '顾问推理等级',
      'advisor.reasoningHint': '为 {model} 选择思考强度；默认跟随插件设置。',
      'advisor.reasoningNeedModel': '先选顾问模型，再设思考强度',
      'advisor.reasoningDefault': '默认',
      'advisor.reasoning.off': '不思考',
      'advisor.reasoning.minimal': '最少',
      'advisor.reasoning.low': '低',
      'advisor.reasoning.medium': '中',
      'advisor.reasoning.high': '高',
      'advisor.reasoning.xhigh': '很高',
      'advisor.reasoning.max': '最高',
      'advisor.reasoningBack': '选择顾问',
      'advisor.routeMissing': '顾问选择路由还没加载：在插件管理页把插件关掉再打开即可重载，不用重启 DSH。',
      'advisor.persistFailed': '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限后重试。',
      'settings.advisor.persistFailed': '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限。',
      'btw.modelLoading': '加载模型…',
      'btw.modelHint': '旁问使用的模型，不改变主会话',
      'btw.routeMissing': '旁问路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH。',
      'section.trace': '日志',
      'trace.hint': '摘要、进度、顾问审阅真正跑过什么，按时间记在这里',
      'trace.empty': '还没有记录：摘要写完、进度记上、顾问审阅过之后会出现在这里',
      'trace.offHint': '摘要、进度、顾问审阅都没在跑；打开其中一个之后才会有记录',
      'trace.loading': '正在读取…',
      'trace.routeMissing': '日志路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH。',
      'trace.noConcernsSummary': '连续 {count} 次没有意见（不写进会话）',
      'trace.statsCalls': '调用 {count} 次',
      'trace.statsErrors': '失败 {count}',
      'trace.statsMain': '主力模型',
      'trace.statsSummary': '摘要/进度模型',
      'trace.statsAdvisor': '顾问模型',
      'trace.statsInput': '输入',
      'trace.statsOutput': '输出',
      'trace.statsCache': '缓存读',
      'trace.statsTtft': 'TTFT',
      'trace.statsTtftHint': '平均首 token 时间（TTFT）',
      'trace.statsTps': 'tok/s',
      'trace.statsReasoning': '推理',
      'trace.shareTitle': '用量占比',
      'trace.shareTotal': '总计 {count} tokens',
      'trace.shareHint': '按 token 计：输入 + 输出 + 缓存读 / 写',
      'trace.sharePart': '{label} {percent} · {count} tokens',
      'trace.structureTitle': '输入结构（最近一次）',
      'trace.structureMessages': '消息 {count} 条',
      'trace.structureSystem': '系统 {count} 字',
      'trace.structureChars': '总字符 {count}',
      'trace.structureTools': '工具 {count} 个',
      'trace.structureMore': '还有 {count} 条未展示',
      'trace.structureToolList': '工具：{names}',
      'trace.error': '日志读取失败',
      'trace.refresh': '刷新',
      'trace.clear': '清空',
      'trace.cleared': '已清空 {count} 条记录',
      'trace.count': '共 {count} 条',
      'trace.kind.recap': '摘要',
      'trace.kind.progress': '进度',
      'trace.kind.advisor': '顾问',
      'trace.event.ready': '开始',
      'trace.event.done': '完成',
      'trace.event.skip': '跳过',
      'trace.event.error': '失败',
      'trace.meta.turnStep': '第 {turn} 轮 · 第 {step} 步',
      'trace.advisorOn': '顾问：开 · 每 {interval} 步审一次',
      'trace.advisorSameMain': '顾问：与主模型相同，不会审阅',
      'trace.advisorOff': '顾问：关闭',
      'trace.advisorNoModel': '顾问：没选模型',
      'trace.autoRefresh': '每 5 秒自动刷新',
      'btw.errorNetwork': '请求失败：{reason}',
      'btw.errorRead': 'HTTP {status} · 读取响应失败',
      'btw.errorEmptyResponse': 'HTTP {status} · 空响应',
      'btw.errorNoAnswer': '模型没有返回可用的回答。',
      'prediction.accept': '按 Tab 填入预测',
      'form.unavailable': '配置暂不可用。',
      'form.readOnly': '当前部署只读。',
      'form.saveFailed': '本部署没有接受这些值；已保留供你修改。',
      'form.save': '保存',
      'form.saving': '保存中…',
      'form.reset': '恢复默认',
    }

    var en = {
      'settings.intro': 'Feature switches come first, reply and work preferences after; those preferences only shape the system prompt and never change the task goal or tool permissions.',
      'settings.group.features': 'Features',
      'settings.group.advisor': 'Advisor',
      'settings.advisor.title': 'Advisor switch (current session)',
      'settings.advisor.description': 'The switch and model apply only to the current session; other sessions keep their own state. The advisor reviews the main model\u2019s work and gives advice; pick it from the Advisor chip left of the composer model selector.',
      'settings.advisorMode.title': 'When the advisor steps in',
      'settings.advisorMode.description': 'Choose when the advisor looks at the main model\u2019s work: tool = the main model calls the advisor tool when it needs it; proactive = the runtime reviews every N steps.',
      'settings.advisorMode.tool': 'The main model calls it',
      'settings.advisorMode.proactive': 'Every few steps',
      'settings.advisorMode.periodic': 'Every few steps (legacy name)',
      'settings.advisorInterval.title': 'Review interval',
      'settings.advisorInterval.description': 'In proactive mode the main model takes this many steps between reviews; tool mode ignores it. Lower values check more often, but cost more time and tokens.',
      'settings.advisorInterval.unit': 'steps',
      'settings.advisorReasoning.title': 'Advisor thinking',
      'settings.advisorReasoning.description': 'How much the advisor thinks before reviewing. Higher means more careful reviews but slower and more tokens; a model that does not support a level is downgraded to one it does (per-session, applied immediately).',
      'settings.advisorReasoning.default': 'Default (high)',
      'settings.advisorReasoning.off': 'No thinking',
      'settings.advisorReasoning.minimal': 'Minimal',
      'settings.advisorReasoning.low': 'Low',
      'settings.advisorReasoning.medium': 'Medium',
      'settings.advisorReasoning.high': 'High',
      'settings.advisorReasoning.xhigh': 'Extra high',
      'settings.advisorReasoning.max': 'Max',
      'settings.advisor.note': 'The advisor model reads the current conversation snapshot and calls no tools. In tool mode the advice returns as the advisor tool result; in proactive mode it enters the session as runtime context and appears under Reviews in Session review.',
      'settings.advisor.saveFirst': 'Saving the pending settings failed; retry before changing the advisor.',
      'settings.advisorModel.title': 'Advisor model',
      'settings.advisorModel.description': 'The advisor model for the current session; the Advisor chip beside the composer is the same per-session choice, applied immediately without saving.',
      'settings.advisorModel.none': 'None (no advisor)',
      'settings.advisorModel.noModelHint': 'The advisor is on for this session, but no advisor model is selected, so it will not review.',
      'settings.advisorModel.sameMainHint': 'The selected advisor is the same model as the main model (or the same DeepSeek family), so it will not review; pick another model.',
      'settings.advisorModel.sameMainOption': ' (same as the main model, will not review)',
      'settings.advisorModel.loading': 'Reading the model catalog\u2026',
      'settings.advisorModel.unavailable': 'Model catalog unreadable; toggle the plugin off and on in the plugin manager to reload it, then retry',
      'settings.advisorModel.routeMissing': 'The Host plugin has not loaded the advisor route; toggle it off and on in the plugin manager to reload, no DSH restart needed.',
      'settings.advisorModel.unavailableModel': ' (not in the current catalog)',
      'reply.group.reply': 'Reply style',
      'reply.verbosity.title': 'Output detail',
      'reply.verbosity.description': 'How much detail replies should include',
      'reply.verbosity.low': 'Short',
      'reply.verbosity.medium': 'Standard',
      'reply.verbosity.high': 'Detailed',
      'reply.actionable.title': 'Actionable replies',
      'reply.actionable.description': 'Lead with the result and next step; one sentence when one suffices; keep risks and failure conditions',
      'reply.eli5.title': 'ELI5 mode',
      'reply.eli5.description': "Talk to me like I'm 5 by default; go deeper when I ask",
      'settings.group.workstyle': 'Work style',
      'potato.title': 'Potato Sister mode',
      'potato.description': 'Demand evidence before conclusions, restate the goal first, fix root causes instead of patches, and hold an exaggeratedly high bar (on by default)',
      'potato.note': 'When on, these working rules are injected into the system prompt; they constrain how the model works, not the task goal, tool permissions, or safety rules.',
      'reply.style.title': 'Reply style',
      'reply.style.description': 'Choose the overall tone and expression',
      'reply.style.default': 'Default',
      'reply.style.professional': 'Professional',
      'reply.style.friendly': 'Friendly',
      'reply.style.blunt': 'Blunt',
      'reply.style.follow': 'Follow my style',
      'reply.style.option.default.desc': 'Neutral and concise',
      'reply.style.option.professional.desc': 'Precise, structured, less colloquial',
      'reply.style.option.friendly.desc': 'Warm, patient, explains terms first',
      'reply.style.option.blunt.desc': 'Straight about problems and tradeoffs',
      'reply.style.option.follow.desc': 'Mirror your sentence structure and wording',
      'reply.custom.title': 'Custom instructions',
      'reply.custom.description': 'Extra instructions about expression; override the length and style settings above',
      'reply.custom.placeholder': 'e.g. Lead with the conclusion; explain terms in one Chinese sentence; avoid "firstly/secondly".',
      'settings.title': 'Show predicted messages',
      'settings.description': 'Predict what you might send next based on the conversation',
      'settings.turnLine': 'Line above the composer',
      'settings.turnLine.note': 'This line is UI only and never enters the model context. Live progress and the activity stream are local; when semantic summaries are on, they make one cheap-model call per turn.',
      'settings.recap.title': 'Semantic summary',
      'settings.recap.description': 'Every turn, one cheap-model line describing where things stand; falls back to a local summary when the model fails',
      'settings.recapProgress.title': 'Live progress',
      'settings.recapProgress.description': 'When a turn runs long without replying to you, record a progress entry at the configured interval (default 10 minutes) in Session review; tool calls and reasoning do not count as a reply',
      'settings.recapStallSeconds.title': 'Progress interval (seconds)',
      'settings.recapStallSeconds.description': 'How long a running turn goes without a reply before the first progress entry, then one per interval; default 600 seconds = 10 minutes',
      'settings.pendingTurns.title': 'Follow-up window (recent turns)',
      'settings.pendingTurns.description': 'Mark questions / next steps from this many recent turns as Follow up in Session review; default 3',
      'settings.recapActivity.title': 'Activity stream',
      'settings.recapActivity.description': 'Reading files, running commands, editing code; local, no model call (off by default)',
      'settings.recapJobs.title': 'Background job progress',
      'settings.recapJobs.description': 'While a background job from this turn still runs after the turn ended or while you are answering, read its latest output and explain it in the turn context once per interval; nothing new means no entry (requires Realtime progress)',
      'settings.advanced': 'Advanced (rarely needed)',
      'settings.advancedHide': 'Hide advanced settings',
      'settings.btwHint': 'Tip: the Aside tab in the WDX Relief panel asks the current model; pick a model at the bottom. The exchange never enters the model context.',
      'settings.summary': 'Predict the next message, keep a live progress line above the composer, and use the right panel for per-turn summaries, progress and follow-ups, and side questions that stay out of context.',
      'reply.group.toolRepair': 'Tool-call guard',
      'settings.toolRepair.title': 'Tool-call leak guard',
      'settings.toolRepair.description': 'When a tool call is written as text, produces no tool card, yet the turn closes normally: detect it and inject a correction in the same turn',
      'settings.toolRepairJson.title': 'Resend on malformed argument JSON',
      'settings.toolRepairJson.description': 'When a tool call\u2019s arguments are not valid JSON (truncated, or a reasoning marker slipped in), append a correction in the same turn and let the model resend in chunks; with it off, such failures surface as turn errors',
      'settings.toolRepairLang.title': 'Correction language',
      'settings.toolRepairLang.description': 'Use Chinese or English for injected corrections and denial reasons',
      'settings.toolRepairLang.zh': '中文',
      'settings.toolRepairLang.en': 'English',
      'settings.toolRepairMaxCorrections.title': 'Max corrections per turn',
      'settings.toolRepairMaxCorrections.description': '0 means flag only, never auto-correct; default 2',
      'settings.toolRepairDebugLog.title': 'Diagnostic log',
      'settings.toolRepairDebugLog.description': 'Log detection, denials and repairs (off by default)',
      'turn.pending': 'no reply yet',
      'turn.dismiss': 'Hide this line for this turn',
      'turn.expand': 'Show the full text',
      'turn.collapse': 'Collapse the full text',
      'turn.detailSummary': 'Recap',
      'turn.detailJobs': 'Background jobs',
      'turn.detailActivity': 'Actions',
      'turn.status.stalledFor': 'No output for {duration}',
      'turn.status.answer': 'Waiting for you',
      'turn.status.approval': 'Waiting for approval',
      'turn.status.approvalFor': 'Approval: {tool}',
      'turn.errorReason': 'reason: {reason}',
      'turn.status.done': 'Done',
      'turn.status.aborted': 'Cancelled',
      'turn.status.error': 'Failed',
      'turn.status.blocked': 'Blocked',
      'turn.status.interrupted': 'Interrupted',
      'turn.status.maxTokens': 'Token limit',
      'turn.status.forked': 'Forked',
      'turn.took': 'Turn {turn} · {duration}',
      'turn.repeat': '{label} ×{count}',
      'turn.progressHint': 'One progress entry every {duration} in Session review',
      'turn.noteStale': 'no update for {duration}',
      'turn.noteStaleHint': 'No new progress for {duration} since this entry: entries are only written while the page is in the foreground; a catch-up lands within one interval of coming back',
      'duration.seconds': '{s}s',
      'duration.minutes': '{m}m {s}s',
      'duration.minuteOnly': '{m}m',
      'duration.hours': '{h}h {m}m',
      'duration.hoursOnly': '{h}h',
      'turn.verb.read': 'Read',
      'turn.verb.write': 'Edit',
      'turn.verb.command': 'Run',
      'turn.verb.search': 'Find',
      'turn.verb.web': 'Fetch',
      'turn.verb.todo': 'Update todos',
      'turn.verb.delegate': 'Delegate',
      'turn.verb.present': 'Prepare deliverable',
      'turn.verb.ask': 'Waiting on you',
      'turn.verb.skill': 'Load skill',
      'turn.verb.other': 'Call',
      'settings.defaultTab.title': 'Default tab',
      'settings.defaultTab.description': 'Which tab the WDX Relief panel shows first; Session review by default',
      'settings.defaultTab.recaps': 'Session review',
      'settings.defaultTab.btw': 'Aside',
      'settings.defaultTab.trace': 'Log',
      'panel.title': 'WDX Relief',
      'panel.guide': 'Review per-turn progress and recaps, and ask aside',
      'panel.open': 'Open WDX Relief: session review / aside',
      'panel.refresh': 'Refresh',
      'section.recaps': 'Recaps',
      'panel.recapEmpty': 'No summary or progress yet; one appears after the first turn, or when a turn runs long without replying',
      'panel.recapEmptySummary': 'No summaries yet; one appears after a turn',
      'panel.recapEmptyProgress': 'No progress yet; entries appear when a turn runs long without replying',
      'panel.recapEmptyOff': 'Semantic summaries and live progress are both off; turn on either in the plugin settings to record',
      'panel.recapNoSession': 'Open a session first',
      'panel.recapError': 'Could not read recap history',
      'panel.recapRouteMissing': 'The recap history route is not loaded yet: the Host plugin lacks this code; save any setting to reload the plugin — no restart needed',
      'panel.recapRetry': 'Retry',
      'panel.recapCount': '{count} entries',
      'panel.recapRequest': 'Asked',
      'panel.recapReply': 'Replied',
      'panel.recapQuestion': 'Waiting on',
      'panel.recapFilterSummary': 'Summaries',
      'panel.recapFilterProgress': 'Progress',
      'panel.recapTagSummary': 'Summary',
      'panel.recapTagLocal': 'Local summary',
      'panel.recapTagProgress': 'Progress',
      'panel.recapFilterReview': 'Reviews',
      'panel.recapTagReview': 'Review',
      'panel.recapGroupReview': 'Reviews {count}',
      'panel.recapReviewModel': 'Advisor model',
      'panel.recapReviewLines': '{count} lines',
      'panel.recapReviewRepeat': 'Repeated',
      'panel.recapReviewRepeatDetail': '{count} times · steps {first}–{last}',
      'panel.recapReviewSteps': 'Steps since review',
      'panel.recapReviewDuration': 'Took',
      'panel.recapReviewEmpty': 'No reviews under this filter',
      'panel.recapFilterEmpty': 'No entries under this filter',
      'panel.recapUnknownTurn': 'Earlier entries',
      'panel.recapOrderDesc': 'Newest first',
      'panel.recapOrderAsc': 'Oldest first',
      'panel.recapGroupProgress': 'Progress {count}',
      'panel.recapJobGroup': 'Background job · {name}',
      'panel.recapJobGroupGeneric': 'Background job',
      'panel.recapGroupSummary': 'Summaries {count}',
      'panel.recapGroupSpan': '{time} · {duration}',
      'panel.recapGroupJobTime': '{time} · job running {duration}',
      'panel.recapPending': 'Follow up',
      'panel.recapFilterPending': 'Follow up',
      'panel.recapPendingCount': '{count} turns',
      'panel.recapPendingCountOne': '{count} turn',
      'panel.recapPendingEmpty': 'No turn needs a follow-up',
      'panel.recapPendingRunning': 'The running turn is not marked; finished turns keep their markers',
      'panel.recapPendingNoSummary': 'Semantic summaries are off; follow-ups come from summary entries, so none can be marked',
      'panel.recapPendingHint': 'This turn ended with a question or a next step',
      'progress.turn': 'Turn {turn}',
      'progress.turnLabel': 'Turn',
      'progress.quietLabel': 'No reply yet',
      'progress.elapsedLabel': 'Elapsed',
      'progress.stepsLabel': 'Steps',
      'progress.stepsCount': '{count} steps',
      'progress.interval': 'min {from}–{to}',
      'progress.intervalOne': 'min {minute}',
      'progress.intervalShort': '{from}–{to} min',
      'progress.intervalOneShort': '{minute} min',
      'progress.intervalLabel': 'Window',
      'progress.doing': 'Working on {actions}',
      'progress.actions': 'Actions',
      'progress.hostLabel': 'Source',
      'progress.hostSource': 'Host fallback (page was away)',
      'progress.noOutput': 'No new output in this window',
      'progress.activityOnly': 'Progressing, no new explanation yet',
      'progress.command': 'Run command',
      'progress.open': 'Open this turn in Session review',
      'progress.jobsRunning': '{count} background jobs running',
      'progress.jobsRunningOne': 'Background job running',
      'progress.jobsStillRunning': '{count} background jobs still running',
      'progress.jobsStillRunningOne': 'Background job still running',
      'progress.jobAbout': 'For "{goal}": ',
      'progress.jobGeneric': 'background job',
      'progress.jobKindName': '{kind} job',
      'progress.jobRunningLabel': '{label} is still running',
      'progress.jobElapsed': 'running {duration}',
      'progress.jobNameElapsed': '"{name}" running for {duration}',
      'progress.jobLastOutput': 'Latest output: {line}',
      'progress.jobNoOutput': 'no output yet',
      'section.btw': 'Aside',
      'btw.placeholder': 'Ask anything…',
      'btw.ask': 'Ask',
      'btw.asking': 'Answering…',
      'btw.stop': 'Stop',
      'btw.clear': 'Clear',
      'btw.empty': 'No side questions yet',
      'btw.error': 'Side question failed',
      'btw.noSession': 'Open a session first so the aside can use its context.',
      'btw.cancelled': 'Cancelled',
      'btw.model': 'Model',
      'advisor.title': 'Choose an advisor',
      'advisor.hint': 'A stronger model is recommended',
      'advisor.rowLabel': 'Advisor',
      'advisor.chipPick': 'No advisor selected; click to choose one',
      'advisor.chipCurrent': 'Current advisor: {model}; click to change',
      'advisor.chipOff': 'Advisor is off; click to review the saved advisor',
      'advisor.chipOffEmpty': 'Advisor is off and no model is selected; click to pick one (turn on the current session\u2019s switch in settings to run reviews)',
      'advisor.chipFailed': 'Unavailable',
      'advisor.chipSameMain': 'The advisor is the same model as the main model, so it will not review; click to change it',
      'advisor.unselected': 'No model',
      'advisor.modelLabel': 'Model',
      'advisor.modelListTitle': 'Choose advisor model',
      'advisor.backToAdvisor': 'Choose advisor',
      'advisor.chipFailedTitle': 'Could not read the advisor catalog; click to retry',
      'advisor.emptySameModel': 'The main model is already DeepSeek, so DeepSeek is not offered as an advisor; pick another model.',
      'advisor.disabled': 'Off',
      'advisor.none': 'No advisor',
      'advisor.loading': 'Reading the model catalog\u2026',
      'advisor.empty': 'No available models',
      'advisor.reasoningLabel': 'Reasoning level',
      'advisor.reasoningTitle': 'Advisor reasoning level',
      'advisor.reasoningHint': 'Pick a thinking level for {model}; default follows the plugin setting.',
      'advisor.reasoningNeedModel': 'Pick an advisor model first, then set the reasoning level',
      'advisor.reasoningDefault': 'Default',
      'advisor.reasoning.off': 'Off',
      'advisor.reasoning.minimal': 'Minimal',
      'advisor.reasoning.low': 'Low',
      'advisor.reasoning.medium': 'Medium',
      'advisor.reasoning.high': 'High',
      'advisor.reasoning.xhigh': 'Extra high',
      'advisor.reasoning.max': 'Max',
      'advisor.reasoningBack': 'Choose advisor',
      'advisor.routeMissing': 'The advisor route is not loaded yet; toggle the plugin off and on in the plugin manager to reload, no DSH restart needed.',
      'advisor.persistFailed': 'The choice applied but the local preference could not be saved; it will be lost after a restart. Check disk/permissions and retry.',
      'settings.advisor.persistFailed': 'The choice applied but the local preference could not be saved; it will be lost after a restart. Check disk/permissions.',
      'btw.modelLoading': 'Loading models…',
      'btw.modelHint': 'Model for this aside; it does not change the main session',
      'btw.routeMissing': 'The aside route is not loaded yet: the Host plugin lacks this code; save any setting to reload the plugin — no restart needed.',
      'section.trace': 'Log',
      'trace.hint': 'What recaps, progress and advisor reviews actually did, in time order',
      'trace.empty': 'Nothing yet; entries appear once a recap is written, progress is recorded or the advisor reviews',
      'trace.offHint': 'Recaps, progress and the advisor are all idle; turn one on to collect entries',
      'trace.loading': 'Reading…',
      'trace.routeMissing': 'The log route is not loaded yet: the Host plugin lacks this code; save any setting to reload the plugin — no restart needed.',
      'trace.noConcernsSummary': '{count} reviews in a row found no concerns (not written to the session)',
      'trace.statsCalls': '{count} calls',
      'trace.statsErrors': '{count} failed',
      'trace.statsMain': 'Main model',
      'trace.statsSummary': 'Summary/progress model',
      'trace.statsAdvisor': 'Advisor model',
      'trace.statsInput': 'Input',
      'trace.statsOutput': 'Output',
      'trace.statsCache': 'Cache read',
      'trace.statsTtft': 'TTFT',
      'trace.statsTtftHint': 'Average time to first token (TTFT)',
      'trace.statsTps': 'tok/s',
      'trace.statsReasoning': 'Reasoning',
      'trace.shareTitle': 'Usage share',
      'trace.shareTotal': '{count} tokens total',
      'trace.shareHint': 'Counted in tokens: input + output + cache read/write',
      'trace.sharePart': '{label} {percent} · {count} tokens',
      'trace.structureTitle': 'Last request structure',
      'trace.structureMessages': '{count} messages',
      'trace.structureSystem': '{count} system chars',
      'trace.structureChars': '{count} chars total',
      'trace.structureTools': '{count} tools',
      'trace.structureMore': '{count} more hidden',
      'trace.structureToolList': 'Tools: {names}',
      'trace.error': 'Could not read the log',
      'trace.refresh': 'Refresh',
      'trace.clear': 'Clear',
      'trace.cleared': 'Cleared {count} entries',
      'trace.count': '{count} entries',
      'trace.kind.recap': 'Recap',
      'trace.kind.progress': 'Progress',
      'trace.kind.advisor': 'Advisor',
      'trace.event.ready': 'Start',
      'trace.event.done': 'Done',
      'trace.event.skip': 'Skipped',
      'trace.event.error': 'Failed',
      'trace.meta.turnStep': 'turn {turn} · step {step}',
      'trace.advisorOn': 'Advisor: on · every {interval} steps',
      'trace.advisorSameMain': 'Advisor: same as the main model, so no reviews',
      'trace.advisorOff': 'Advisor: off',
      'trace.advisorNoModel': 'Advisor: no model selected',
      'trace.autoRefresh': 'Auto-refreshes every 5 s',
      'btw.errorNetwork': 'Request failed: {reason}',
      'btw.errorRead': 'HTTP {status} · could not read the response',
      'btw.errorEmptyResponse': 'HTTP {status} · empty response',
      'btw.errorNoAnswer': 'The model returned no usable answer.',
      'prediction.accept': 'Press Tab to insert the prediction',
      'form.unavailable': 'Configuration is unavailable.',
      'form.readOnly': 'This deployment stores settings read-only.',
      'form.saveFailed': 'The deployment did not accept these values; they were left for you to correct.',
      'form.save': 'Save',
      'form.saving': 'Saving…',
      'form.reset': 'Reset to default',
    }

    function tr(t, key, fallback) {
      if (t) {
        var value = t(key)
        if (value !== key) return value
      }
      return fallback
    }

    /** 带参数的本地化；t 不支持参数时按 fallback 模板替换。 */
    function trf(t, key, params, fallback) {
      if (t) {
        try {
          var value = t(key, params)
          if (value !== key) return value
        } catch (error) {
          // 缺少参数时退回本地文案。
        }
      }
      var text = fallback
      Object.keys(params).forEach(function (name) {
        text = text.split('{' + name + '}').join(String(params[name]))
      })
      return text
    }

    // --------------------------------------------------------------- host

    /** 一次预测 RPC；失败抛错，调用方静默处理。 */
    async function requestPrediction(sessionId, signal) {
      var response = await fetch(RPC_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionId }),
        signal: signal,
      })
      var body
      try {
        body = await response.json()
      } catch (error) {
        throw new Error('invalid prediction response')
      }
      if (!body || body.ok !== true) {
        var failure = body && body.error ? body.error : {}
        throw new Error(failure.message || 'prediction failed')
      }
      var value = body.data && body.data.suggestion
      return typeof value === 'string' && value !== '' ? value : null
    }

    /** 一次回顾 RPC；空会话或失败都返回 null，调用方不显示任何东西。 */
    async function requestRecap(sessionId, turn, signal) {
      var response = await fetch(RECAP_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionId, turn: Number.isInteger(turn) ? turn : undefined }),
        signal: signal,
      })
      var body
      try {
        body = await response.json()
      } catch (error) {
        return null
      }
      if (!body || body.ok !== true) return null
      var value = body.data && body.data.recap
      if (!value || typeof value !== 'object') return null
      return value
    }

    /**
     * 摘要/进度模型目录与解析结果（设置页透明化用）。
     * 失败抛错，由调用方展示为一行提示。
     */
    /**
     * 解析 Host 路由的 JSON 响应。
     * Host 侧插件代码没重载时，路由不存在，Web 服务器会回 404 纯文本 "not found"；
     * 直接 response.json() 会把 `Unexpected token 'o'` 这种解析错误甩到界面上，
     * 这里统一转成带 code 的错误，由调用方给出可操作提示。
     */
    async function readRouteJson(response) {
      if (response.status === 404) {
        var missing = new Error('route-missing')
        missing.code = 'route-missing'
        throw missing
      }
      var text = ''
      try {
        text = await response.text()
      } catch (error) {
        var unreadable = new Error('HTTP ' + response.status)
        unreadable.code = 'unreadable-response'
        throw unreadable
      }
      var payload = null
      try {
        payload = text === '' ? null : JSON.parse(text)
      } catch (error) {
        var invalid = new Error('HTTP ' + response.status + ' · ' + text.replace(/\s+/g, ' ').slice(0, 120))
        invalid.code = 'invalid-json'
        throw invalid
      }
      return payload
    }

    /**
     * 本地 Host 路由的统一 POST 外壳：先按当前页面 origin 发，失败再退回页面
     * 绝对 origin；2.5s 超时兜底；404 转成 `route-missing`；`ok:false` 抛错误。
     * 顾问目录/选择/开关、日志 Tab 都走这里。
     */
    async function requestRouteJson(path, body, timeoutMs) {
      if (typeof fetch !== 'function') throw new Error('fetch is unavailable')
      // 桌面端 webview 里相对路径有时会解析到失效的端口（ERR_EMPTY_RESPONSE），
      // 先按当前页面 origin 发，失败再退回页面绝对 origin。
      // 注意：不能硬编码别的端口——Host 有 Host/Origin 栅栏，跨 origin
      // 会被 403 拒绝；而且 web 服务端口是启动时随机分配的。
      var targets = [path]
      try {
        if (typeof location !== 'undefined' && location && location.origin && location.origin !== 'null') {
          targets.push(location.origin + path)
        }
      } catch (error) { /* 拿不到 origin 就只用相对路径 */ }
      var lastFailure = null
      for (var attempt = 0; attempt < targets.length; attempt += 1) {
        try {
          return await fetchRouteJson(targets[attempt], body, path, timeoutMs)
        } catch (error) {
          lastFailure = error
          // 只有网络层失败（fetch 本身抛 TypeError）才试下一个目标；
          // 服务器有响应（401/404/业务错误）说明端口是通的，直接抛。
          if (!(error instanceof TypeError)) throw error
        }
      }
      throw lastFailure || new Error('route fetch failed')
    }

    async function fetchRouteJson(url, body, path, timeoutMs) {
      // 超时兜底：webview 里相对路径解析到死端口时 fetch 可能永远不 settle
      // （ERR_INCOMPLETE_CHUNKED_ENCODING / 连接挂起），不超时状态行就永远不回填。
      // 普通读取 2.5s；写 Config 的顾问动作要过 configEditor，放宽到 10s。
      var limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 2500
      var controller = typeof AbortController === 'function' ? new AbortController() : null
      var timer = null
      if (controller) {
        timer = setTimeout(function () { controller.abort() }, limit)
      }
      var response
      try {
        response = await fetch(url, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body || {}),
          signal: controller ? controller.signal : undefined,
        })
      } catch (error) {
        if (controller && error && error.name === 'AbortError') {
          var timedOut = new Error('request timed out after ' + limit + 'ms: ' + path)
          timedOut.code = 'timeout'
          throw timedOut
        }
        throw error
      } finally {
        if (timer !== null) clearTimeout(timer)
      }
      var payload = await readRouteJson(response)
      if (!payload || payload.ok !== true) {
        var failure = payload && payload.error ? payload.error : {}
        throw new Error(typeof failure.message === 'string' && failure.message !== ''
          ? failure.message
          : ('HTTP ' + response.status))
      }
      return payload.data || {}
    }

    /**
     * 顾问模型目录 / 选择 / 开关。
     * `set` 和 `enable` 立即生效；返回最新目录、选择和开关状态。
     */
    async function requestAdvisor(body) {
      // 写开关/选择会经过 Host 的 configEditor（有 profile 锁和重组），给更宽的超时。
      var write = body && (body.action === 'set' || body.action === 'enable' || body.action === 'reset')
      // 目录要逐个 provider 调 listModels，2.5 秒经常不够；超时会让芯片/设置页误报读取失败。
      var timeout = write ? 10000 : (body && body.action === 'catalog' ? 8000 : undefined)
      var data = await requestRouteJson(ADVISOR_PATH, body, timeout)
      // 任何一次成功的目录请求都顺手更新全局状态 store：
      // 设置面板、状态芯片、选择浮层按会话共享同一份状态。
      if (body && body.action === 'catalog') {
        advisorStatusStore.set(body.sessionId || '', data)
      }
      return data
    }

    /**
     * 一次旁问 RPC。
     * 返回 { items } / { unavailable } / { disabled }；网络或服务失败返回 { error }。
     */
    async function requestBtw(sessionId, question, selection, signal, t) {
      var payload = { sessionId: sessionId, question: question }
      if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
        payload.provider = selection.provider
        payload.model = selection.model
      }
      var response
      try {
        response = await fetch(BTW_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: signal,
        })
      } catch (error) {
        if (error && error.name === 'AbortError') throw error
        var reason = String((error && error.message) || error)
        return { error: true, message: trf(t, 'btw.errorNetwork', { reason: reason }, '请求失败：' + reason) }
      }
      if (response.status === 404) {
        return { error: true, code: 'route-missing', message: tr(t, 'btw.routeMissing', '旁问路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH。') }
      }
      var text = ''
      try {
        text = await response.text()
      } catch (error) {
        return { error: true, message: trf(t, 'btw.errorRead', { status: response.status }, 'HTTP ' + response.status + ' · 读取响应失败') }
      }
      var body = null
      try {
        body = text === '' ? null : JSON.parse(text)
      } catch (error) {
        var snippet = text.replace(/\s+/g, ' ').slice(0, 140)
        return { error: true, message: snippet === ''
          ? trf(t, 'btw.errorEmptyResponse', { status: response.status }, 'HTTP ' + response.status + ' · 空响应')
          : 'HTTP ' + response.status + ' · ' + snippet }
      }
      if (!body || body.ok !== true) {
        var failure = body && body.error ? body.error : {}
        var detail = typeof failure.message === 'string' && failure.message !== '' ? failure.message : 'HTTP ' + response.status
        return { error: true, message: detail }
      }
      var answer = body.data && body.data.answer
      if (typeof answer !== 'string' || answer === '') return { error: true, message: tr(t, 'btw.errorNoAnswer', '模型没有返回可用的回答。') }
      return { answer: answer }
    }

    /** 某个会话生成过的 recap 历史；失败返回 error，调用方决定怎么显示。 */
    async function requestRecapHistory(sessionId, signal) {
      var response
      try {
        response = await fetch(RECAPS_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId }),
          signal: signal,
        })
      } catch (error) {
        return { error: true }
      }
      var text = ''
      if (response.status === 404) return { error: true, code: 'route-missing' }
      try {
        text = await response.text()
      } catch (error) {
        return { error: true }
      }
      var body = null
      try {
        body = text === '' ? null : JSON.parse(text)
      } catch (error) {
        return { error: true }
      }
      if (!body || body.ok !== true) return { error: true }
      var items = body.data && Array.isArray(body.data.items) ? body.data.items : []
      return {
        items: items.filter(function (item) {
          return item && typeof item.summary === 'string' && item.summary !== ''
        }),
      }
    }


    /** 追加一条运行中的进度快照；失败静默，不打扰主任务。 */
    async function requestProgress(sessionId, entry, signal) {
      try {
        var response = await fetch(PROGRESS_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId, entry: entry }),
          signal: signal,
        })
        var payload = null
        try { payload = await response.json() } catch (error) { /* non-JSON route */ }
        // 路由缺失/未加载时可能返回 404 HTML；不能当成写成功。
        if (!response.ok || !payload || payload.ok !== true) {
          if (typeof console !== 'undefined' && console.warn) console.warn('[wdx-relief] progress was not recorded', response.status)
          return false
        }
        // 重复条目（同一档已有）是成功处理，不该每 30 秒重试；只有历史写盘失败才重试。
        if (payload.data && payload.data.reason === 'write-failed') return false
        return true
      } catch (error) {
        // 断网、超时或路由未加载都按「这条没记上」处理。
        return false
      }
    }

    function formatRecapTime(at) {
      var date = new Date(at)
      if (isNaN(date.getTime())) return ''
      var pad = function (value) { return (value < 10 ? '0' : '') + value }
      var clock = pad(date.getHours()) + ':' + pad(date.getMinutes())
      var now = new Date()
      if (date.toDateString() === now.toDateString()) return clock
      return (date.getMonth() + 1) + '/' + date.getDate() + ' ' + clock
    }

    /**
     * 进度条目覆盖的累计时间窗：「第 1–20 分」。旧记录没有 windowMs 时返回空。
     * style 传 'short' 时去掉前缀，给列表右侧的小字用（完整说法留给展开详情）。
     */
    function progressIntervalText(item, t, style) {
      var short = style === 'short'
      var bucket = Number(item && item.bucket)
      var windowMs = Number(item && item.windowMs)
      var turnStartedAt = Number(item && item.turnStartedAt)
      var windowFromMs = Number(item && item.windowFromMs)
      var windowToMs = Number(item && item.windowToMs)

      var from = 0
      var to = 0
      var anchor = Number(item && item.anchor)
      if (turnStartedAt > 0 && windowFromMs >= turnStartedAt && windowToMs > windowFromMs) {
        // 时间窗落在本轮里的哪几分钟；中途回复过或跳档时也准确。
        from = Math.max(1, Math.floor((windowFromMs - turnStartedAt) / 60000) + 1)
        to = Math.max(from, Math.ceil((windowToMs - turnStartedAt) / 60000))
        // 从本轮开始就一直没回复：第 2 条按累计口径显示「1–20 分」。
        if (anchor === turnStartedAt) from = 1
      } else if (isFinite(windowMs) && windowMs >= 1000 && isFinite(bucket) && bucket >= 1) {
        var span = Math.max(1, Math.round(windowMs / 60000))
        from = 1
        to = bucket * span
      }
      if (to < 1) return ''
      if (from === to) {
        return short
          ? trf(t, 'progress.intervalOneShort', { minute: to }, to + ' 分')
          : trf(t, 'progress.intervalOne', { minute: to }, '第 ' + to + ' 分')
      }
      return short
        ? trf(t, 'progress.intervalShort', { from: from, to: to }, from + '–' + to + ' 分')
        : trf(t, 'progress.interval', { from: from, to: to }, '第 ' + from + '–' + to + ' 分')
    }

    // ---------------------------------------------------------- prediction

    /**
     * 输入框里的灰字预测（Codex 式）。
     * 这是用户明确选择保留的体验：建议叠在空输入框的光标起点上，而不是变成输入框外的一行。
     * 定位仍读取 composer 的布局矩形；这是该视觉方案的代价，组件只在
     * `conversation.input.overlay` 自己的浮层里读写，不改动宿主 DOM 的结构。
     */
    function PredictionOverlay(props) {
      var useSession = props.useSession
      var useInput = props.useInput
      var useSettings = props.useSettings
      var inputActions = props.inputActions
      var t = props.t
      var sessionId = props.sessionId

      // 这些 Hook 由 slot 标准 props 提供；给一个稳定 fallback，避免配置缺失时整块 UI 消失。
      var running = (useSession ? useSession(function (s) { return s && s.running }) : false) || false
      var input = (useInput ? useInput(function (s) { return s }) : undefined) || {}
      var settings = useSettings ? useSettings(function (s) { return s }) : undefined
      var enabled = !settings || !settings.value || settings.value.enabled !== false

      var draft = typeof input.draft === 'string' ? input.draft : ''
      var attachments = Array.isArray(input.attachmentIds) ? input.attachmentIds.length : 0
      var phase = input.phase || 'inert'

      var anchorRef = useRef(null)
      var requestSeq = useRef(0)
      var [prediction, setPrediction] = useState(null)
      var [dismissed, setDismissed] = useState('')
      var [box, setBox] = useState(null)

      var idle = enabled && !running && phase === 'plain' && draft.trim() === '' && attachments === 0
      var suggestion = idle && prediction !== null && prediction.text !== dismissed ? prediction.text : ''

      // 切会话时清掉上一条会话的预测与定位。
      useEffect(function () {
        setPrediction(null)
        setDismissed('')
        setBox(null)
      }, [sessionId])

      // 空闲、空输入、开关开启时，去 Host 拿一次预测。服务端按 session.seq 缓存。
      useEffect(function () {
        if (!enabled || running || phase !== 'plain' || draft.trim() !== '' || attachments > 0) return undefined
        var controller = new AbortController()
        var seq = ++requestSeq.current
        var timer = setTimeout(function () {
          requestPrediction(sessionId, controller.signal)
            .then(function (text) {
              if (seq !== requestSeq.current) return
              setPrediction(text === null ? null : { text: text })
            })
            .catch(function (error) {
              if (seq !== requestSeq.current) return
              if (error && error.name === 'AbortError') return
              setPrediction(null)
            })
        }, 350)
        return function () {
          clearTimeout(timer)
          controller.abort()
          requestSeq.current += 1
        }
      }, [enabled, running, phase, draft, attachments, sessionId])

      // 测量编辑器位置；输入框尺寸变化时重测。
      useLayoutEffect(function () {
        if (suggestion === '') return undefined
        var measure = function () {
          var anchor = anchorRef.current
          var card = anchor && anchor.closest('[data-composer-card]')
          var editor = card && card.querySelector('[data-composer-input]')
          if (!card || !editor) return
          var cardRect = card.getBoundingClientRect()
          var rect = editor.getBoundingClientRect()
          var style = window.getComputedStyle(editor)
          var padTop = parseFloat(style.paddingTop) || 4
          var padLeft = parseFloat(style.paddingLeft) || 14
          var padRight = parseFloat(style.paddingRight) || 8
          setBox({
            top: rect.top - cardRect.top + padTop,
            left: rect.left - cardRect.left + padLeft,
            width: Math.max(0, rect.width - padLeft - padRight),
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            fontFamily: style.fontFamily,
          })
        }
        measure()
        var anchor = anchorRef.current
        var card = anchor && anchor.closest('[data-composer-card]')
        var editor = card && card.querySelector('[data-composer-input]')
        var observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
        if (observer && card) observer.observe(card)
        if (observer && editor) observer.observe(editor)
        window.addEventListener('resize', measure)
        return function () {
          if (observer) observer.disconnect()
          window.removeEventListener('resize', measure)
        }
      }, [suggestion, sessionId, draft])

      var visible = suggestion !== '' && box !== null

      // 灰字出现时藏掉原生 placeholder，避免两层文字叠在一起。
      useEffect(function () {
        if (!visible) return undefined
        var card = anchorRef.current && anchorRef.current.closest('[data-composer-card]')
        var placeholder = card && card.querySelector('[data-composer-placeholder]')
        if (!placeholder) return undefined
        var previous = placeholder.style.visibility
        placeholder.style.visibility = 'hidden'
        return function () {
          placeholder.style.visibility = previous
        }
      }, [visible, suggestion])

      function accept() {
        if (suggestion === '') return
        try {
          if (inputActions && typeof inputActions.setDraft === 'function') {
            inputActions.setDraft(suggestion)
            if (typeof inputActions.persistDraft === 'function') inputActions.persistDraft()
          }
        } catch (error) {
          // 编辑器锁定时 setDraft 会失败；保持预测可见即可。
        }
        // 只收起当前建议，不把这条建议标记为“忽略”；用户把填入内容删空后，
        // 同一轮缓存会重新给出它，体验和 Codex 一致。
        setPrediction(null)
        var card = anchorRef.current && anchorRef.current.closest('[data-composer-card]')
        var editor = card && card.querySelector('[data-composer-input]')
        if (editor) setTimeout(function () { editor.focus({ preventScroll: true }) }, 0)
      }

      // Tab 填入、Escape 暂时忽略。只在编辑器持有焦点时拦截，避免抢别的快捷键。
      useEffect(function () {
        if (!visible) return undefined
        var onKeyDown = function (event) {
          if (event.isComposing || event.repeat) return
          var anchor = anchorRef.current
          var card = anchor && anchor.closest('[data-composer-card]')
          var editor = card && card.querySelector('[data-composer-input]')
          var active = document.activeElement
          var focused = editor !== null && editor !== undefined && (active === editor || editor.contains(active))

          if (event.key === 'Escape' && focused && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault()
            event.stopPropagation()
            setDismissed(suggestion)
            return
          }
          if (event.key !== 'Tab' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return
          if (!focused) return
          event.preventDefault()
          event.stopPropagation()
          accept()
        }
        window.addEventListener('keydown', onKeyDown, true)
        return function () {
          window.removeEventListener('keydown', onKeyDown, true)
        }
      }, [visible, suggestion])

      return h('div', { ref: anchorRef, style: { position: 'relative', width: '100%', height: 0 } },
        visible
          ? h('div', {
              'data-wdx-prediction': true,
              title: tr(t, 'prediction.accept', 'Press Tab to insert the prediction'),
              style: {
                position: 'absolute',
                top: box.top + 'px',
                left: box.left + 'px',
                width: box.width + 'px',
                display: 'inline-flex',
                alignItems: 'flex-start',
                gap: '6px',
                pointerEvents: 'none',
                userSelect: 'none',
                zIndex: 1,
              },
            }, [
              h('span', {
                key: 'text',
                'aria-hidden': true,
                style: {
                  color: 'var(--dsw-alias-label-caption)',
                  fontSize: box.fontSize,
                  lineHeight: box.lineHeight,
                  fontFamily: box.fontFamily,
                  minWidth: 0,
                  flex: '0 1 auto',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  opacity: 0.9,
                },
              }, suggestion),
              h('button', {
                key: 'key',
                type: 'button',
                title: tr(t, 'prediction.accept', 'Press Tab to insert the prediction'),
                'aria-label': tr(t, 'prediction.accept', 'Press Tab to insert the prediction') + ': ' + suggestion,
                onPointerDown: function (event) {
                  if (event.button !== 0) return
                  event.preventDefault()
                  event.stopPropagation()
                  accept()
                },
                onClick: function (event) {
                  if (event.detail === 0) accept()
                },
                style: {
                  pointerEvents: 'auto',
                  cursor: 'pointer',
                  flex: 'none',
                  marginTop: '2px',
                  height: '18px',
                  lineHeight: '18px',
                  padding: '0 4px',
                  borderRadius: '4px',
                  border: '0.5px solid var(--dsw-alias-border-l2)',
                  background: 'transparent',
                  color: 'var(--dsw-alias-label-caption)',
                  fontSize: '10px',
                  fontFamily: 'ui-monospace, Menlo, monospace',
                  opacity: 0.75,
                },
              }, 'Tab'),
            ])
          : null)
    }

    // ------------------------------------------------------- turn line

    /**
     * 输入框上方（或下方）的一行：把「这一轮在做什么」压成一句。
     *
     * 两种语义各自独立开关：
     * - activity：活动流水，读文件 / 跑命令 / 改代码，本地零成本；
     * - summary：语义摘要，走 Host 的便宜模型链，不进入模型上下文。
     *
     * 前者只读会话事件；后者由 `POST /api/wdx-relief/recap` 生成。
     * 这一行永远不写回会话，也不进入下一次模型请求。
     */

    var TOOL_VERBS = {
      read: 'read',
      read_file: 'read',
      fs_read: 'read',
      write: 'write',
      write_file: 'write',
      edit: 'write',
      replace: 'write',
      apply_patch: 'write',
      str_replace: 'write',
      bash: 'command',
      shell: 'command',
      exec: 'command',
      command: 'command',
      terminal: 'command',
      glob: 'search',
      find: 'search',
      ls: 'search',
      list: 'search',
      grep: 'search',
      rg: 'search',
      search: 'search',
      web_search: 'web',
      web_fetch: 'web',
      todo_write: 'todo',
      subagent: 'delegate',
      subagent_fork: 'delegate',
      workflow: 'delegate',
      present: 'present',
      ask_user_question: 'ask',
      skill: 'skill',
    }

    function eventOf(entry) {
      return entry && entry.event ? entry.event : entry
    }

    function objectOf(value) {
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    }

    function clipText(text, maxChars) {
      var value = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
      if (value.length <= maxChars) return value
      return value.slice(0, maxChars).trim() + '…'
    }

    /** 长思考保留最近的尾部：越靠后越接近当前进展。 */
    function clipTextTail(text, maxChars) {
      var value = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
      if (value.length <= maxChars) return value
      return '…' + value.slice(-maxChars).trim()
    }

    function baseName(path) {
      var value = String(path || '').replace(/[\\/]+$/u, '')
      var parts = value.split(/[\\/]/u)
      return parts[parts.length - 1] || value
    }

    function parseArguments(raw) {
      if (raw && typeof raw === 'object') return raw
      if (typeof raw !== 'string' || raw.trim() === '') return {}
      try {
        return JSON.parse(raw)
      } catch (error) {
        return {}
      }
    }

    /** 把工具名和参数压成「动词 + 对象」，供活动流水展示。 */
    function describeToolCall(name, rawArguments) {
      var tool = String(name || '')
      var args = parseArguments(rawArguments)
      var verb = TOOL_VERBS[tool]
      if (verb === undefined) {
        if (/read|cat|open/u.test(tool)) verb = 'read'
        else if (/write|edit|patch|replace/u.test(tool)) verb = 'write'
        else if (/bash|shell|exec|command|terminal/u.test(tool)) verb = 'command'
        else if (/search|grep|glob|find/u.test(tool)) verb = 'search'
        else if (/web|fetch/u.test(tool)) verb = 'web'
        else verb = 'other'
      }

      var target = ''
      if (verb === 'read' || verb === 'write') {
        target = baseName(args.file_path || args.path || args.file || args.filename || '')
      } else if (verb === 'command') {
        target = clipText(args.command || args.cmd || args.script || '', 28)
      } else if (verb === 'search') {
        target = clipText(args.pattern || args.query || args.glob || args.path || '', 28)
      } else if (verb === 'web') {
        target = clipText(args.query || args.url || '', 28)
      } else if (verb === 'delegate') {
        target = clipText(args.description || args.prompt || args.name || '', 24)
      } else if (verb === 'present') {
        target = clipText(args.title || args.path || '', 24)
      } else if (verb === 'ask') {
        target = clipText(args.question || args.header || '', 24)
      } else if (verb === 'skill') {
        target = clipText(args.name || args.skill || '', 24)
      } else if (verb === 'todo') {
        target = clipText(args.title || '', 24)
      }

      return { verb: verb, target: target }
    }

    function toolLabel(tool, t) {
      if (!tool) return ''
      // 命令的目标就是脚本参数，活动和进度都只保留「运行命令」。
      if (tool.verb === 'command') return tr(t, 'progress.command', '运行命令')
      var verb = tr(t, 'turn.verb.' + tool.verb, tool.verb === 'other' ? '调用' : tool.verb)
      return tool.target ? verb + ' ' + tool.target : verb
    }

    function reasoningFromContent(content) {
      if (!Array.isArray(content)) return ''
      var text = ''
      for (var index = 0; index < content.length; index += 1) {
        var block = content[index]
        if (!block || typeof block !== 'object') continue
        if (block.type === 'reasoning' || block.kind === 'reasoning') {
          text += String(block.text || '')
        }
      }
      return text
    }

    /**
     * 消息里有没有「给用户看的正文」。reasoning 和 tool-call 不算：
     * 它们只出现在过程里，用户并没有因此收到一句回复。
     */
    function hasReplyText(message) {
      var content = message && message.content
      if (!Array.isArray(content)) return false
      for (var index = 0; index < content.length; index += 1) {
        var block = content[index]
        if (!block || block.type !== 'text') continue
        if (typeof block.text === 'string' && block.text.trim() !== '') return true
      }
      return false
    }

    function cleanReasoning(text) {
      var value = String(text || '')
      if (value.charAt(0) === '<') {
        var end = value.indexOf('</signature>')
        if (end !== -1) value = value.slice(end + 12)
        else if (value.indexOf('<signature>') === 0) return ''
      }
      return value
    }

    /** 折叠预览取「最后一个完整段落的第一行」，避免每来一个字就跳。 */
    function latestReasoningLine(text) {
      var value = cleanReasoning(text)
      if (value.trim() === '') return ''
      var paragraphs = value.split(/\r?\n(?:[\t ]*\r?\n)+/u)
      var latest = paragraphs[paragraphs.length - 1]
      var line = latest.split(/\r?\n/u)[0] || ''
      if (line.trim() === '') line = paragraphs[0].split(/\r?\n/u)[0] || ''
      return clipText(line.replace(/^[-*+>#\s]+/u, '').replace(/[*_`~]/g, ''), 56)
    }

    function eventTurn(event) {
      var data = objectOf(event && event.data)
      return typeof data.turn === 'number' ? data.turn : 0
    }

    /**
     * `ask_user_question` 的参数里要展示给用户的那句问题。
     * 兼容单问（question）和批量（questions[0].question）两种形状。
     */
    function askQuestionOf(rawArguments) {
      var args = parseArguments(rawArguments)
      if (typeof args.question === 'string' && args.question.trim() !== '') return clipText(args.question, 120)
      var questions = Array.isArray(args.questions) ? args.questions : []
      for (var index = 0; index < questions.length; index += 1) {
        var item = objectOf(questions[index])
        if (typeof item.question === 'string' && item.question.trim() !== '') return clipText(item.question, 120)
      }
      return ''
    }

    /** 一条消息是不是「用户回答提问」的回执；这类回执代表用户已经答了，等待结束。 */
    function isQuestionReply(message) {
      var source = message && message.source
      return Boolean(source && typeof source === 'object' && source.kind === 'user-question-reply')
    }

    /** turn/end 的 reason 归一成界面状态；未知或旧格式按正常结束处理。 */
    function turnStatusOfReason(reason) {
      var kind = reason && typeof reason.kind === 'string' ? reason.kind : ''
      if (kind === 'completed' || kind === 'stop' || kind === '') return 'done'
      if (kind === 'aborted' || kind === 'legacy') return 'aborted'
      if (kind === 'error') return 'error'
      if (kind === 'blocked') return 'blocked'
      if (kind === 'max-tokens') return 'maxTokens'
      if (kind === 'interrupted') return 'interrupted'
      if (kind === 'forked') return 'forked'
      return 'done'
    }

    /** 结束态的状态词；正常运行中的徽标只留状态点，不再给动作词。 */
    /**
     * 结束态的用时压成 mm:ss（超过一小时才带小时位）：`8:40`、`1:05:30`。
     * 完整说法（第 2 轮 · 用时 8 分 40 秒）只留在 title / 无障碍标签里。
     */
    function compactDuration(ms) {
      var total = Math.max(0, Math.round((Number(ms) || 0) / 1000))
      var hours = Math.floor(total / 3600)
      var minutes = Math.floor((total % 3600) / 60)
      var seconds = total % 60
      var pad = function (value) { return value < 10 ? '0' + value : String(value) }
      if (hours > 0) return hours + ':' + pad(minutes) + ':' + pad(seconds)
      return minutes + ':' + pad(seconds)
    }

    /** 结束态那一小簇：`#2 · ◷ 8:40`。轮次和用时都用小号，把宽度留给摘要。 */
    function metaSegmentNode(segment) {
      return h('span', {
        key: 'meta',
        className: 'wdxt-seg wdxt-meta',
        title: segment.title,
        'aria-label': segment.title,
      }, [
        h('span', { key: 'turn', className: 'wdxt-metaTurn' }, '#' + String(segment.turn)),
        h('span', { key: 'dot', className: 'wdxt-sep' }, '·'),
        h('svg', {
          key: 'clock',
          className: 'wdxt-metaIcon',
          width: 12,
          height: 12,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        }, [
          h('circle', { key: 'dial', cx: 8, cy: 8, r: 5.7, stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { key: 'hand', d: 'M8 4.6v3.7l2.4 1.4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        ]),
        h('span', { key: 'took' }, segment.text),
      ])
    }

    function turnStatusLabel(status, t) {
      if (status === 'done') return tr(t, 'turn.status.done', '已完成')
      if (status === 'aborted') return tr(t, 'turn.status.aborted', '已取消')
      if (status === 'error') return tr(t, 'turn.status.error', '出错')
      if (status === 'blocked') return tr(t, 'turn.status.blocked', '已拦截')
      if (status === 'interrupted') return tr(t, 'turn.status.interrupted', '已中断')
      if (status === 'maxTokens') return tr(t, 'turn.status.maxTokens', '输出上限')
      if (status === 'forked') return tr(t, 'turn.status.forked', '已分叉')
      return tr(t, 'turn.status.done', '已完成')
    }

    /**
     * 从事件窗口里推导当前这一轮。
     * @param {Array<object>} entries - `binding.eventSource.getSnapshot().entries`
     * @param {number} now - 当前时间，用来在运行中累计耗时
     * @param {{ running?: boolean }} [options]
     * @returns {{ turn: number, running: boolean, startedAt: number, elapsedMs: number, lastEventAt: number, silenceMs: number, lastReplyAt: number, quietMs: number, endedAt: number, endReason: object|null, status: string, steps: number, actions: Array<object>, tool: object|null, reasoning: string, phase: string, awaiting: string, askQuestion: string, approvalTool: string }}
     *
     * 两个「静默」不是一回事：
     * - `silenceMs`：距最后一个事件多久，用来判断真的卡住了（无新输出）；
     * - `quietMs`：距最后一次给用户的正文回复多久，用来判断「跑很久了还没回话」。
     *   工具调用、思考、步骤事件都会刷新 `silenceMs`，但不会刷新 `quietMs`。
     */
    function deriveTurnView(entries, now, options) {
      var list = Array.isArray(entries) ? entries : []
      var anchor = -1
      var turn = 0
      var turnStartKnown = false
      for (var index = list.length - 1; index >= 0; index -= 1) {
        var candidate = eventOf(list[index])
        if (candidate && candidate.type === 'turn/start') {
          turn = eventTurn(candidate)
          anchor = index
          turnStartKnown = true
          break
        }
      }
      if (anchor === -1) {
        for (var fallbackIndex = list.length - 1; fallbackIndex >= 0; fallbackIndex -= 1) {
          var fallbackEvent = eventOf(list[fallbackIndex])
          var fallbackTurn = eventTurn(fallbackEvent)
          if (fallbackTurn > 0) {
            turn = fallbackTurn
            anchor = fallbackIndex
            break
          }
        }
        if (anchor === -1) {
          return { turn: 0, running: false, startedAt: 0, elapsedMs: 0, lastEventAt: 0, silenceMs: 0, lastReplyAt: 0, quietMs: 0, endedAt: 0, endReason: null, status: 'idle', steps: 0, actions: [], tool: null, reasoning: '', phase: 'idle', awaiting: '', askQuestion: '', approvalTool: '', turnStartKnown: false }
        }
        while (anchor > 0 && eventTurn(eventOf(list[anchor - 1])) === turn) anchor -= 1
      }

      var first = eventOf(list[anchor]) || {}
      var startedAt = typeof first.time === 'number' ? first.time : (typeof now === 'number' ? now : Date.now())
      var lastTime = startedAt
      var lastReplyAt = startedAt
      var endedAt = 0
      var endReason = null
      var steps = 0
      var actions = []
      var tool = null
      var reasoning = ''
      var phase = 'thinking'
      // 等待用户：提问工具还没回结果就是等你回答；审批事件还在等就是等批准。
      // 这两段时间没有任何模型活动，进度记录要静默。
      var openAskId = ''
      var askQuestion = ''
      var pendingApproval = false
      var approvalTool = ''

      for (var cursor = anchor; cursor < list.length; cursor += 1) {
        var event = eventOf(list[cursor])
        if (!event) continue
        var candidateTurn = eventTurn(event)
        if (candidateTurn !== 0 && candidateTurn !== turn) {
          if (candidateTurn > turn) break
          continue
        }
        var data = objectOf(event.data)
        if (typeof event.time === 'number') lastTime = event.time

        if (event.type === 'step/start') {
          steps += 1
          phase = 'thinking'
          reasoning = ''
        } else if (event.type === 'tool/call') {
          var described = describeToolCall(data.name, data.arguments)
          tool = { callId: data.callId, verb: described.verb, target: described.target, done: false, time: event.time }
          actions.push(tool)
          reasoning = ''
          phase = 'tool'
          if (described.verb === 'ask' || String(data.name || '') === 'ask_user_question') {
            openAskId = typeof data.callId === 'string' ? data.callId : ''
            askQuestion = askQuestionOf(data.arguments)
          }
        } else if (event.type === 'tool/result') {
          var source = objectOf(objectOf(data.message).source)
          var resultId = source.callId
          if (typeof resultId === 'string') {
            if (resultId === openAskId) {
              openAskId = ''
              askQuestion = ''
            }
            for (var actionIndex = 0; actionIndex < actions.length; actionIndex += 1) {
              if (actions[actionIndex].callId === resultId) actions[actionIndex].done = true
            }
            if (tool !== null && resultId === tool.callId) phase = 'tool-done'
          } else if (tool !== null) {
            // 结果里没带 callId（旧格式）时，只要当前工具就是提问，也当作回答已到。
            if (tool.verb === 'ask') {
              openAskId = ''
              askQuestion = ''
            }
            tool.done = true
            phase = 'tool-done'
          }
        } else if (event.type === 'approval/asked') {
          pendingApproval = true
          // 待批准时最想知道的一句话是「批准什么」，事件里只有工具名。
          approvalTool = typeof data.toolName === 'string' ? clipText(data.toolName, 24) : ''
        } else if (event.type === 'approval/decided') {
          pendingApproval = false
          approvalTool = ''
        } else if (event.type === 'assistant/live-chunk') {
          var chunk = objectOf(data.chunk)
          if (chunk.type === 'reasoning-delta') {
            reasoning += String(chunk.text || '')
            phase = 'reasoning'
          } else if (chunk.type === 'text-delta') {
            if (typeof chunk.text === 'string' && chunk.text.trim() !== '' && typeof event.time === 'number') lastReplyAt = event.time
            phase = 'answering'
          } else if (chunk.type === 'tool-call-delta') {
            phase = 'tool'
          } else if (chunk.type === 'block-start') {
            if (chunk.blockType === 'reasoning') {
              reasoning = ''
              phase = 'reasoning'
            } else if (chunk.blockType === 'text') {
              phase = 'answering'
            }
          }
        } else if (event.type === 'assistant/message') {
          var assistantMessage = objectOf(data.message)
          var contentReasoning = reasoningFromContent(assistantMessage.content)
          if (contentReasoning !== '') reasoning = contentReasoning
          if (hasReplyText(assistantMessage) && typeof event.time === 'number') lastReplyAt = event.time
          phase = 'answering'
        } else if (event.type === 'user/message') {
          // 用户回答后提问的等待就结束了；即便工具结果还没回来，也不再算「等你回答」。
          if (isQuestionReply(messageOf(data))) {
            openAskId = ''
            askQuestion = ''
          }
        } else if (event.type === 'turn/end') {
          endedAt = lastTime
          endReason = data.reason && typeof data.reason === 'object' ? data.reason : null
          phase = 'done'
        }
      }

      var running = endedAt === 0 && !(options && options.running === false)
      if (endedAt === 0 && options && options.running === false) endedAt = lastTime
      var nowMs = typeof now === 'number' ? now : Date.now()
      var elapsedMs = Math.max(0, (endedAt > 0 ? endedAt : nowMs) - startedAt)
      var silenceMs = running ? Math.max(0, nowMs - lastTime) : 0
      var quietMs = running ? Math.max(0, nowMs - lastReplyAt) : 0
      var status = running ? 'running' : (endReason === null ? 'interrupted' : turnStatusOfReason(endReason))
      var awaiting = ''
      if (running && pendingApproval) awaiting = 'approval'
      else if (running && openAskId !== '') awaiting = 'question'

      return {
        turn: turn,
        running: running,
        startedAt: startedAt,
        turnStartKnown: turnStartKnown,
        elapsedMs: elapsedMs,
        lastEventAt: lastTime,
        silenceMs: silenceMs,
        lastReplyAt: lastReplyAt,
        quietMs: quietMs,
        endedAt: endedAt,
        endReason: endReason,
        status: status,
        steps: steps,
        actions: actions,
        tool: tool,
        reasoning: latestReasoningLine(reasoning),
        phase: phase,
        awaiting: awaiting,
        askQuestion: awaiting === 'question' ? askQuestion : '',
        approvalTool: awaiting === 'approval' ? approvalTool : '',
      }
    }

    /** 把毫秒压成「2 分 10 秒」；t 只负责单位，数值格式保持稳定。 */
    function formatDuration(ms, t) {
      var seconds = typeof ms === 'number' && isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : 0
      if (seconds < 60) return trf(t, 'duration.seconds', { s: seconds }, seconds + ' 秒')
      var minutes = Math.floor(seconds / 60)
      var rest = seconds % 60
      if (minutes < 60) {
        if (rest === 0) return trf(t, 'duration.minuteOnly', { m: minutes }, minutes + ' 分')
        return trf(t, 'duration.minutes', { m: minutes, s: rest }, minutes + ' 分 ' + rest + ' 秒')
      }
      var hours = Math.floor(minutes / 60)
      if (minutes % 60 === 0) return trf(t, 'duration.hoursOnly', { h: hours }, hours + ' 小时')
      return trf(t, 'duration.hours', { h: hours, m: minutes % 60 }, hours + ' 小时 ' + minutes % 60 + ' 分')
    }

    /**
     * 徽标里用的粗粒度时长：分钟起步，不往小数点/秒走。
     * 「无新输出 12 分 47 秒」太长，而且徽标里秒级跳动只会让人以为是坏掉。
     */
    function formatBriefDuration(ms, t) {
      var seconds = typeof ms === 'number' && isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : 0
      var minutes = Math.max(1, Math.floor(seconds / 60))
      if (minutes < 60) return trf(t, 'duration.minuteOnly', { m: minutes }, minutes + ' 分')
      return formatDuration(seconds * 1000, t)
    }

    /** user/message 的 data 有的包在 message 里，有的直接是消息体。 */
    function messageOf(data) {
      if (data && data.message && typeof data.message === 'object') return data.message
      return data && typeof data === 'object' ? data : {}
    }

    function userPromptOf(data) {
      var message = messageOf(data)
      if (!Array.isArray(message.content)) return ''
      var source = message.source
      if (source && typeof source === 'object' && source.kind !== 'user' && source.kind !== 'user-question-reply') return ''
      var parts = []
      for (var index = 0; index < message.content.length; index += 1) {
        var block = message.content[index]
        if (!block || block.type !== 'text' || typeof block.text !== 'string' || block.text.trim() === '') continue
        parts.push(block.text.trim())
      }
      return clipText(parts.join('\n'), 200)
    }

    /**
     * 徽标：运行中只留一个脉冲点。
     *
     * DSH 正文区的过程行已经实时显示「正在分析请求 / 正在运行命令」和当前思考，
     * 徽标再把动作词说一遍就是同一屏里的重复展示。状态词只留给正文区不会说的
     * 异常态与结束态（无新输出 / 等你回答 / 待批准 / 出错 / 已完成…）。
     */
    function StatusChip(props) {
      // 状态一律用颜色的点区分：蓝=运行中、绿=完成、红=出错或拦截、橙=等你反馈
      // 或卡住、灰=取消 / 中断。完成和运行中只留色点，状态词进 title 与无障碍
      // 标签；异常态在点后面补一句原因（无新输出多久、待批准哪个工具、失败原因），
      // 这些不是颜色能替代的。
      var kind = props.kind
      var dotClass = kind === 'running' ? 'wdxt-dot' : 'wdxt-dotStatic'
      if (props.label === '' || kind === 'done') {
        var named = props.label !== ''
        return h('span', {
          className: 'wdxt-status wdxt-statusBare',
          'data-kind': kind,
          title: named ? props.label : undefined,
          'aria-label': named ? props.label : undefined,
          'aria-hidden': named ? undefined : 'true',
          role: named && props.live === true ? 'status' : undefined,
          'aria-live': named && props.live === true ? 'polite' : undefined,
        }, [h('span', { key: 'dot', className: dotClass })])
      }
      return h('span', {
        className: 'wdxt-status',
        'data-kind': kind,
        role: props.live === true ? 'status' : undefined,
        'aria-live': props.live === true ? 'polite' : undefined,
      }, [
        h('span', { key: 'dot', className: dotClass }),
        h('span', { key: 'label', className: 'wdxt-statusLabel' }, props.label),
      ])
    }

    function turnStatusInfo(view, t, stalled) {
      if (!view || view.turn === 0) return null
      if (view.running) {
        if (view.awaiting === 'question') return { kind: 'waiting', label: tr(t, 'turn.status.answer', '等你回答') }
        if (view.awaiting === 'approval') {
          // 「待批准」本身没说批准什么；事件里有工具名就带上。
          var tool = typeof view.approvalTool === 'string' ? view.approvalTool : ''
          return {
            kind: 'waiting',
            label: tool === ''
              ? tr(t, 'turn.status.approval', '待批准')
              : trf(t, 'turn.status.approvalFor', { tool: tool }, '待批准 ' + tool),
          }
        }
        // 真没有新输出时优先报「无新输出」，并给出静默了多久：
        // 这时知道它在跑哪一步没用，要知道它是不是已经停了、停了多久。
        if (stalled) {
          var silent = formatBriefDuration(view.silenceMs, t)
          return { kind: 'stalled', label: trf(t, 'turn.status.stalledFor', { duration: silent }, '无新输出 ' + silent) }
        }
        // 正常跑着时不报动作：正文区正在显示同一件事。运行标记交给状态点，
        // 这一行只负责说「多久没回你」和正文区不会说的异常情况。
        return { kind: 'running', label: '' }
      }
      var status = typeof view.status === 'string' && view.status !== 'idle' ? view.status : 'done'
      return { kind: status, label: turnStatusLabel(status, t) }
    }

    /**
     * 动作流水压成「A → B ×4」：相邻同名动作折叠。
     * 命令的参数本来就不展示，连着四条一样的「运行命令」除了占位没有信息。
     */
    function activityChain(all, t) {
      var groups = []
      for (var index = 0; index < all.length; index += 1) {
        var label = toolLabel(all[index], t)
        if (label === '') continue
        var tail = groups.length > 0 ? groups[groups.length - 1] : null
        if (tail !== null && tail.label === label) tail.count += 1
        else groups.push({ label: label, count: 1 })
      }
      if (groups.length === 0) return ''
      var shown = groups.slice(-2)
      var text = shown.map(function (group) {
        if (group.count === 1) return group.label
        return trf(t, 'turn.repeat', { label: group.label, count: group.count }, group.label + ' ×' + group.count)
      }).join(' → ')
      return (groups.length > shown.length ? '… → ' : '') + text
    }

    /**
     * 活动流水（仅在设置里显式打开「活动流水」时才进这一行）：等回答时给那句
     * 问题本身，其余给最近两个动作。默认不给——正文区的过程行已经在实时显示
     * 当前动作和思考，这里再说一遍没有新信息。
     */
    function activityText(view, t) {
      if (!view || view.turn === 0) return ''
      // 等你回答时有用的是那句问题本身；`ask` 的动作名里已经带了一次，别再叠一个动词。
      if (view.awaiting === 'question' && typeof view.askQuestion === 'string' && view.askQuestion !== '') return clipText(view.askQuestion, 60)
      var all = Array.isArray(view.actions) ? view.actions : []
      if (all.length > 0) return activityChain(all, t)
      return ''
    }

    /** turn/end 的失败原因压成一句：有 message 用它，没有就退回错误码。 */
    function turnErrorText(view) {
      var reason = view && view.endReason && typeof view.endReason === 'object' ? view.endReason : {}
      var failure = reason.error && typeof reason.error === 'object' ? reason.error : {}
      var message = typeof failure.message === 'string' ? clipText(failure.message, 80) : ''
      if (message !== '') return message
      return typeof failure.code === 'string' ? failure.code : ''
    }

    /**
     * 组装这一行的各个片段。每个片段只由自己的开关控制，互不牵连。
     * @param {string} [noteText] - 运行中这一轮最新一条进度摘要的正文。
     * @returns {Array<{ key: string, text: string, className: string }>}
     */
    function buildTurnSegments(view, settings, t, summary, jobs, noteText, noteStaleMs) {
      var segments = []
      if (!view || view.turn === 0) return segments
      var progress = settings.progress === true
      if (progress) {
        if (view.running) {
          // 运行中不再写「多久没给你回复」：正文区的过程行已经在算同一个秒数，
          // 两行并排只差几秒，读起来是同一条信息说两遍。改成「会话回顾」里这一轮
          // 最新一条进度摘要——过程行只说此刻，不会给出这段时间的整体进展。
          if (typeof noteText === 'string' && noteText !== '') {
            segments.push({ key: 'note', text: noteText, className: 'wdxt-note' })
            // 这一条已经是旧的了：明确说出「多久没更新」，否则时间点停在半小时前
            // 很容易被读成「现在就这样」，而实际上中间那一档根本没记下来。
            if (typeof noteStaleMs === 'number' && noteStaleMs > 0) {
              var staleDuration = formatBriefDuration(noteStaleMs, t)
              segments.push({
                key: 'stale',
                text: trf(t, 'turn.noteStale', { duration: staleDuration }, '已 ' + staleDuration + '没更新'),
                title: trf(t, 'turn.noteStaleHint', { duration: staleDuration }, '这条进度之后已 ' + staleDuration + ' 没有新进度：页面不在前台时不会写，回到前台后最迟等一个间隔补一条'),
                className: 'wdxt-stale',
              })
            }
          }
        } else {
          // 结束态保留「用时」：完成的轮次页脚本来就不显示耗时，这不是重复。
          // 但「第 2 轮 · 用时 8 分 40 秒」太长，压成 `#2 · ◷ 8:40`，宽度留给摘要。
          var duration = formatDuration(view.elapsedMs, t)
          segments.push({
            key: 'meta',
            turn: view.turn,
            text: compactDuration(view.elapsedMs),
            title: trf(t, 'turn.took', { turn: view.turn, duration: duration }, '第 ' + view.turn + ' 轮 · 用时 ' + duration),
            className: 'wdxt-meta',
          })
        }
      }
      // 出错时「出错」两个字说明了状态，没说为什么；把原因挂上去。
      var failure = view.running ? '' : turnErrorText(view)
      if (failure !== '') segments.push({ key: 'reason', text: trf(t, 'turn.errorReason', { reason: failure }, '原因：' + failure), className: 'wdxt-reason' })
      // 后台任务还在跑：不管本轮是否结束都挂在这一行，顺带给出最近一行动作。
      if (settings.jobs !== false && Array.isArray(jobs) && jobs.length > 0) {
        var jobsText = jobSegmentText(jobs, t, view.running)
        if (jobsText !== '') segments.push({ key: 'jobs', text: jobsText, className: 'wdxt-jobs' })
      }
      var activityShown = false
      // 默认只信正文区：过程行已经在实时显示当前动作和思考，这一行不再复述。
      // 用户在设置里显式打开「活动流水」时才摊开本地流水。
      if (settings.activity === true) {
        var activity = activityText(view, t)
        if (activity !== '') {
          segments.push({ key: 'activity', text: activity, className: 'wdxt-activity' })
          activityShown = true
        }
      }
      if (settings.summary && summary && summary.text) {
        segments.push({ key: 'summary', text: '※ ' + summary.text, className: 'wdxt-summary' })
      }
      // 完成后没有摘要时，至少留一句「最后做了什么」，否则这一行只剩状态和耗时。
      // 已经给了失败原因的行不再补最后动作：两句话挤在一行，谁也读不完。
      if (!view.running && progress && failure === '' && !activityShown && !(settings.summary && summary && summary.text)) {
        var lastActivity = activityText(view, t)
        if (lastActivity !== '') segments.push({ key: 'activity', text: lastActivity, className: 'wdxt-activity' })
      }
      return segments
    }

    function lineSettings(settings) {
      var value = (settings && settings.value) || settings || {}
      var stall = value.recapStallSeconds
      var stallSeconds = typeof stall === 'number' ? stall : Number(stall)
      if (!isFinite(stallSeconds) || stallSeconds < 60) stallSeconds = 600
      if (stallSeconds > 3600) stallSeconds = 3600
      return {
        activity: value.recapActivity === true,
        summary: value.recap !== false,
        progress: value.recapProgress !== false,
        jobs: value.recapJobs !== false,
        stallMs: stallSeconds * 1000,
      }
    }

    /**
     * 只看与「当前轮 + 当前时间窗」相交的事件，并把这段时间压成
     * 叙述摘要的输入：思考片段和去参数的动作。
     * 命令的目标就是脚本参数，这里只保留动词；读写文件保留文件名。
     */
    function collectProgressDigest(entries, view, bucket, windowMs) {
      var span = Math.max(1, Number(windowMs) || 1)
      var turn = view && typeof view.turn === 'number' ? view.turn : 0
      var anchorTime = view && typeof view.lastReplyAt === 'number' ? view.lastReplyAt : 0
      var from = anchorTime + Math.max(0, bucket - 1) * span
      var to = anchorTime + bucket * span
      var empty = { from: from, to: to, windowMs: span, reasoning: '', actions: [], events: 0 }
      if (turn === 0) return empty

      var reasoning = ''
      var actions = []
      var events = 0
      var list = Array.isArray(entries) ? entries : []
      for (var index = 0; index < list.length; index += 1) {
        var event = eventOf(list[index])
        if (!event || eventTurn(event) !== turn) continue
        var time = typeof event.time === 'number' ? event.time : 0
        if (time < from || time >= to) continue
        var data = objectOf(event.data)
        // 只把「模型真正做了点什么」算成活动：思考、完整助手消息里的思考、工具调用。
        // 步骤开始、工具结果、审批结果、用户回复都只是流程事件；把它们算进来会让
        // 一个只有 step/start + tool/result 的窗口写出「在推进，暂无新的说明」。
        // 回复正文也不在这里算：它会把 anchor 重置到这一刻，正好是新窗口的起点。

        if (event.type === 'assistant/live-chunk') {
          var chunk = objectOf(data.chunk)
          if (chunk.type === 'reasoning-delta') {
            if (typeof chunk.text === 'string' && chunk.text !== '') events += 1
            reasoning += String(chunk.text || '')
          }
          continue
        }
        if (event.type === 'assistant/message') {
          var message = objectOf(data.message)
          var contentReasoning = reasoningFromContent(message.content)
          if (contentReasoning !== '') {
            events += 1
            // 同一步可能既有 live-chunk 又有完整 message：忽略空白差异后能互相包含时
            // 只留更全的一份，不同步骤的思考则追加，不能因为窗口里已有思考就整段丢弃。
            if (reasoning === '') reasoning = contentReasoning
            else {
              var normalizedReasoning = reasoning.replace(/\s+/gu, '')
              var normalizedContent = contentReasoning.replace(/\s+/gu, '')
              if (normalizedReasoning.indexOf(normalizedContent) === -1) {
                reasoning = normalizedContent.indexOf(normalizedReasoning) !== -1
                  ? contentReasoning
                  : reasoning + '\n' + contentReasoning
              } else if (normalizedContent.length > normalizedReasoning.length) {
                reasoning = contentReasoning
              }
            }
          }
          continue
        }
        if (event.type === 'tool/call') {
          events += 1
          var described = describeToolCall(data.name, data.arguments)
          var keepTarget = described.verb !== 'command' && described.verb !== 'search' && described.verb !== 'web'
          var target = keepTarget ? described.target : ''
          var found = null
          for (var actionIndex = 0; actionIndex < actions.length; actionIndex += 1) {
            if (actions[actionIndex].verb === described.verb && actions[actionIndex].target === target) {
              found = actions[actionIndex]
              break
            }
          }
          if (found === null) actions.push({ verb: described.verb, target: target, count: 1 })
          else found.count += 1
        }
      }
      return {
        from: from,
        to: to,
        windowMs: span,
        reasoning: clipTextTail(reasoning, 6000),
        actions: actions,
        events: events,
      }
    }

    function progressActionLabels(digest, t) {
      var labels = []
      var actions = digest && Array.isArray(digest.actions) ? digest.actions : []
      for (var index = 0; index < actions.length; index += 1) {
        var action = actions[index]
        var label = toolLabel({ verb: action.verb, target: action.target }, t)
        if (label === '') continue
        if (action.count > 1) label += ' ×' + action.count
        labels.push(label)
      }
      return labels
    }

    /**
     * 本地兜底也要避开命令句，否则模型摘要被拦下后仍会显示脚本参数。
     * 除了路径和 `--flag`，shell 自己的结构（`; do`、管道、`$VAR`、开头的
     * while/for）也当命令处理：任务名里出现这些词，对人来说是噪音。
     */
    function containsCommandText(text) {
      return /\/Users\/|\/home\/|\s--[A-Za-z][\w-]*|`[^`]+`|;\s*(?:do|done|then|fi)\b|&&|\|\||\$\{[A-Za-z_]|\$[A-Za-z_][\w]*|^\s*(?:sudo|cd|export|while|for|if|nohup|source)\s/u.test(String(text || ''))
    }

    /**
     * 模型失败时的本地兜底：只说这一段做了什么动作，不抄思考原文。
     *
     * 思考是模型的草稿：常常是英文、带代码片段或写一半的句子（`(conte…`、
     * `- **No subtitles!`、`[[工作台.base#视图名]]?`）。它在这个窗口里只用于
     * 喂给模型改写；模型没写成时，宁可只说「在运行命令、读取」这种能核对的事实，
     * 也不要把草稿直接贴上「会话回顾」——那正是让人看不懂的那类进度。
     */
    function progressLocalSummary(digest, actions, t) {
      var labels = []
      for (var index = 0; index < actions.length && labels.length < 3; index += 1) {
        var label = String(actions[index] || '').replace(/ ×\d+$/u, '').trim()
        if (label !== '') labels.push(label)
      }
      if (labels.length > 0) {
        return trf(t, 'progress.doing', { actions: labels.join('、') }, '在' + labels.join('、'))
      }
      // 这里只会在「窗口里有事件、但没有任何动作」时走到：说「在推进」比
      // 说「没有新输出」准确，后者只留给真正的空窗口（空窗口已经不发进度了）。
      if (digest && Number(digest.events) > 0) return tr(t, 'progress.activityOnly', '在推进，暂无新的说明')
      return tr(t, 'progress.noOutput', '这段时间没有新输出')
    }

    /**
     * 运行中的这一行显示「会话回顾」里这一轮最新一条进度摘要的正文。
     *
     * 那条摘要是 Host 按时间窗用便宜模型写成的「在解决什么、推进到哪」，
     * 和面板里看到的一字不差；本地从事件窗口拼出来的粗摘要会把思考碎片里的
     * 代码片段（`(available == null ?`）带上屏，所以这一行只认已存下的摘要。
     * 后台任务的进度挂在任务组里，不属于这一轮的进展，跳过。
     */
    /**
     * 同一份回顾历史里这一轮的「回复」正文：面板「回复」那一栏用的就是它。
     * 只有摘要记录（kind 不是 progress）才存 assistant / question；后台任务的
     * 进度没有，跳过。摘要接口在「沿用上一轮文字」时可能带回上一轮的回复，
     * 所以以历史里这一轮实际记下的那条为准。
     */
    function latestTurnReply(items, turn) {
      var best = null
      var list = Array.isArray(items) ? items : []
      for (var index = 0; index < list.length; index += 1) {
        var item = list[index]
        if (!item || item.kind === 'progress') continue
        if (typeof item.turn !== 'number' || item.turn !== turn) continue
        var reply = typeof item.assistant === 'string' ? item.assistant.trim() : ''
        var question = typeof item.question === 'string' ? item.question.trim() : ''
        if (reply === '' && question === '') continue
        if (best === null || (Number(item.at) || 0) > (Number(best.at) || 0)) best = item
      }
      if (best === null) return null
      return {
        reply: typeof best.assistant === 'string' ? best.assistant : '',
        question: typeof best.question === 'string' ? best.question : '',
      }
    }

    /**
     * 运行中那一行要显示的文本：`11:27 批量数量输入正抽成共用组件…`。
     * 时间点用和面板同一套 formatRecapTime（当天只给时分），让「这条进度是什么
     * 时候写的」一眼可见；旧记录没有 at 时只给正文。
     */
    function progressNoteText(note) {
      if (!note || typeof note.text !== 'string' || note.text === '') return ''
      var time = typeof note.at === 'number' && note.at > 0 ? formatRecapTime(note.at) : ''
      return time === '' ? note.text : time + ' ' + note.text
    }

    /**
     * 这一条进度摘要有多旧：超过「一个间隔 + 宽限」还没被更新，就说明中间至少
     * 漏掉了一档（页面被遮挡、窗口在后台、整页挂起时都要等下一次边界才有新条目）。
     * 返回 0 表示还算新鲜；等你回答 / 待批准时返回 0——那段时间本来就不记。
     */
    function progressNoteStaleMs(note, nowMs, stallMs, awaiting) {
      if (!note || typeof note.at !== 'number' || note.at <= 0) return 0
      if (awaiting === 'question' || awaiting === 'approval') return 0
      var now = typeof nowMs === 'number' ? nowMs : Date.now()
      var span = Math.max(60000, Number(stallMs) || 600000)
      var age = now - note.at
      if (age <= 0) return 0
      // 写入本身有延迟（Host 那次模型调用最多十几秒），边界前后别立刻判过期。
      var grace = Math.max(60000, Math.min(180000, Math.floor(span / 6)))
      return age > span + grace ? age : 0
    }

    function latestProgressNote(items, turn) {
      var best = null
      var list = Array.isArray(items) ? items : []
      for (var index = 0; index < list.length; index += 1) {
        var item = list[index]
        if (!item || item.kind !== 'progress') continue
        if (typeof item.turn !== 'number' || item.turn !== turn) continue
        if (typeof item.jobId === 'string' && item.jobId !== '') continue
        if (typeof item.summary !== 'string' || item.summary === '') continue
        if (best === null || (Number(item.at) || 0) > (Number(best.at) || 0)) best = item
      }
      if (best === null) return null
      return {
        turn: turn,
        text: best.summary,
        at: best.at,
        generated: best.generated === true,
        // 刷新后 turn/start 可能滚出事件窗口；行上要用历史条目记下的真实 anchor
        // 和起点来校正当前窗口，不能只留展示用的 text/at。
        anchor: Number(best.anchor) || 0,
        turnStartedAt: Number(best.turnStartedAt) || 0,
        bucket: Number(best.bucket) || 0,
        windowFromMs: Number(best.windowFromMs) || 0,
        windowToMs: Number(best.windowToMs) || 0,
        elapsedMs: Number(best.elapsedMs) || 0,
        silenceMs: Number(best.silenceMs) || 0,
        status: typeof best.status === 'string' ? best.status : '',
      }
    }

    /** DSH 会把当前语言同步到 <html lang>；只区分中英文，和插件字典一致。 */
    function activeUiLang() {
      try {
        var lang = document && document.documentElement ? String(document.documentElement.lang || '') : ''
        if (lang === '' && typeof navigator !== 'undefined') lang = String(navigator.language || '')
        if (lang !== '') return lang.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
      } catch (error) {
        // 非浏览器环境按中文处理。
      }
      return 'zh'
    }

    /**
     * 运行中的进度快照：每 `stallMs` 没给用户回复记一条。
     * 摘要写「这 10 分钟的思路和进展」，不再罗列命令；真正的模型摘要由
     * Host 的 progress 路由生成，这里只带时间窗和思考片段过去。
     */
    /**
     * 刷新后事件窗口可能已经没有 turn/start：view.startedAt / lastReplyAt 会
     * 从窗口里第一条同轮事件开始，整轮的窗口和 anchor 都偏移。面板里同一轮
     * 已有进度条目时，用它记下的真实起点/anchor 校正；有用户回复时 anchor
     * 本身是真实事件时间，不跟着偏移。
     */
    function progressViewOf(view, historyEntry) {
      if (!view || view.turnStartKnown !== false || !historyEntry
        || Number(historyEntry.turn) !== Number(view.turn)) return view
      var histStart = Number(historyEntry.turnStartedAt) || 0
      var histAnchor = Number(historyEntry.anchor) || 0
      var shift = histStart > 0 && Number(view.startedAt) > histStart ? Number(view.startedAt) - histStart : 0
      var nextView = Object.assign({}, view)
      if (histStart > 0) {
        nextView.startedAt = histStart
        nextView.elapsedMs = Math.max(0, Number(view.elapsedMs) + shift)
      }
      // 没有回复时 lastReplyAt 等于窗口起点，也跟着偏；有回复时它是真实的，
      // 只把起点和 elapsed 拉回去。
      if (histAnchor > 0 && Number(view.lastReplyAt) <= Number(view.startedAt) + 1000) {
        nextView.lastReplyAt = histAnchor
        nextView.quietMs = Math.max(0, Number(view.quietMs) + shift)
      }
      return nextView
    }

    function progressEntryOf(view, settings, t, entries, lang, options) {
      var effective = progressViewOf(view, options && options.historyEntry)
      var bucket = Math.max(1, Math.floor(effective.quietMs / settings.stallMs))
      var windowMs = settings.stallMs
      var digest = collectProgressDigest(entries, effective, bucket, windowMs)
      // 补记发生在档位中间：这一档还没走完，时间窗就别写到未来，否则面板上的
      // 「11–20 分」会比实际多出一截。
      var catchUp = Boolean(options && options.catchUp)
      if (catchUp) {
        var nowCap = Date.now()
        if (digest.to > nowCap) digest.to = nowCap
        if (digest.from > digest.to) digest.from = digest.to
      }
      var actions = progressActionLabels(digest, t)
      return {
        turn: effective.turn,
        bucket: bucket,
        // 这一档里有没有真实事件；0 表示模型这段时间什么都没做，不要写进度。
        events: digest.events,
        // 锚点跟着「上一次回复」走：同一次等待、同一个档位只记一条。
        anchor: typeof effective.lastReplyAt === 'number' ? effective.lastReplyAt : 0,
        status: 'stalled',
        summary: progressLocalSummary(digest, actions, t),
        activity: actions.join('；'),
        digest: {
          reasoning: digest.reasoning,
          actions: actions,
        },
        lang: lang === 'en' ? 'en' : 'zh',
        windowMs: windowMs,
        windowFromMs: digest.from,
        windowToMs: digest.to,
        turnStartedAt: typeof effective.startedAt === 'number' ? effective.startedAt : 0,
        elapsedMs: effective.elapsedMs,
        // 真实的「多久没回复」：不是档位长度（补记/截断窗口时两者会差一截）。
        silenceMs: Math.max(0, Number(effective.quietMs) || 0),
        steps: effective.steps,
        catchUp: catchUp,
      }
    }

    /**
     * 当前档位是不是「刚跨过去」。
     *
     * 只按 `floor(quietMs / stallMs)` 判断的话，切回会话、整页刷新、从休眠或
     * 后台唤醒后第一次看到的档位往往已经过去一大半；这时立刻记一条，下一条
     * 边界可能几十秒后就到，同一轮里就会出现两条只隔一两分钟的进度。
     *
     * 所以只有距档位起点不超过「间隔的一半，且不超过 1 分钟」才记（正常每秒
     * tick 时是 0–1 秒，后台节流到 1 分钟一次也还赶得上）；已经过期的档位直接
     * 跳过，等下一档。相邻两条因此至少隔「间隔 - 容差」。
     */
    function progressWindowOf(quietMs, stallMs) {
      var span = Math.max(1, Number(stallMs) || 1)
      var quiet = Math.max(0, Number(quietMs) || 0)
      var bucket = Math.floor(quiet / span)
      var offset = quiet - bucket * span
      var tolerance = Math.max(1000, Math.min(60000, Math.floor(span / 2)))
      return { bucket: bucket, fresh: bucket >= 1 && offset <= tolerance }
    }

    /**
     * 这一秒该不该记一条进度；该记时返回档位和去重键，不该记时返回 null。
     * 同一次等待、同一个档位只发一次：键里带 turn + 上一次回复时间和档位。
     */
    function progressDueOf(view, cfg, reported) {
      if (!view || view.running !== true || view.turn === 0) return null
      if (!cfg || cfg.progress !== true) return null
      // 正在等用户回答 / 等审批时不记进度：这段时间没有模型活动，记了也只是
      // 「没有新输出」。等用户答完、模型重新动起来，再按下一档继续。
      if (view.awaiting === 'question' || view.awaiting === 'approval') return null
      var window = progressWindowOf(view.quietMs, cfg.stallMs)
      if (!window.fresh) return null
      var key = view.turn + ':' + view.lastReplyAt + ':' + window.bucket
      if (reported && reported[key] === true) return null
      return { bucket: window.bucket, key: key }
    }

    /**
     * 回到前台时要不要立刻补一条（不等下一次档位边界）。
     *
     * 页面被遮挡 / 挂起时不会写进度，回来时当前档位往往已经过了大半；原来只认
     * 「刚跨过边界」，于是一整段没有任何记录，行上停着很久以前的那条。这里补：
     * 只要真的漏了一整个间隔、这一档还没记过、且离下一次边界还有两分钟以上，
     * 就按当前档位补一条（时间窗截到此刻，不写到未来）。
     */
    function progressCatchUpOf(view, cfg, reported, lastRecordedAt, nowMs) {
      if (!view || view.running !== true || view.turn === 0) return null
      if (!cfg || cfg.progress !== true) return null
      if (view.awaiting === 'question' || view.awaiting === 'approval') return null
      var span = Math.max(1, Number(cfg.stallMs) || 1)
      var quiet = Math.max(0, Number(view.quietMs) || 0)
      var bucket = Math.floor(quiet / span)
      if (bucket < 1) return null
      var key = view.turn + ':' + view.lastReplyAt + ':' + bucket
      if (reported && reported[key] === true) return null
      var recordedAt = Math.max(0, Number(lastRecordedAt) || 0)
      var now = typeof nowMs === 'number' ? nowMs : Date.now()
      // 上一档刚记过就不再补；没记过也别补（那说明这一轮还没有任何进度）。
      if (recordedAt <= 0 || now - recordedAt < span) return null
      // 离下一次边界不到两分钟就等它：补一条紧接着又来一条，读起来像重复。
      if (span - (quiet - bucket * span) < 120000) return null
      return { bucket: bucket, key: key, catchUp: true }
    }

    var RECAP_SEP = ' · '

    // ---------------------------------------------------- background jobs

    /**
     * 从客户端 jobs 服务的 roster 里取「还在跑」的后台任务。
     * 只要 `running` / `stopping`：结算后的任务由 DSH 自己通知模型，不再记进度。
     */
    function liveJobsOf(rows, now) {
      var list = Array.isArray(rows) ? rows : []
      var result = []
      var nowMs = typeof now === 'number' ? now : Date.now()
      for (var index = 0; index < list.length; index += 1) {
        var job = list[index]
        if (!job || typeof job.id !== 'string' || job.id === '') continue
        if (job.status !== 'running' && job.status !== 'stopping') continue
        var startedAt = Number(job.startedAt) || 0
        result.push({
          id: job.id,
          kind: typeof job.kind === 'string' ? job.kind : '',
          label: clipText(job.label, 80),
          status: job.status,
          progress: typeof job.progress === 'string' ? clipText(job.progress, 80) : '',
          startedAt: startedAt,
          elapsedMs: startedAt > 0 ? Math.max(0, nowMs - startedAt) : 0,
          outputTotal: job.output && typeof job.output.total === 'number' ? job.output.total : 0,
        })
      }
      return result
    }

    /** 后台任务输出里的最后一行；去掉 ANSI 颜色和 `\r` 覆盖行。 */
    function jobOutputLine(text, maxChars) {
      var clean = String(text === undefined || text === null ? '' : text)
        .replace(/\u001b\[[0-9;]*[A-Za-z]/gu, '')
        .replace(/\r\n/gu, '\n')
        .replace(/\r/gu, '\n')
      var lines = clean.split('\n')
      var line = ''
      for (var index = lines.length - 1; index >= 0; index -= 1) {
        var candidate = lines[index].replace(/\s+/gu, ' ').trim()
        if (candidate !== '') {
          line = candidate
          break
        }
      }
      return clipText(line, maxChars || 120)
    }

    /**
     * 最近几行输出：给摘要模型解释「这个任务在做什么」用。
     * 去掉 ANSI 颜色、把 `\r` 覆盖行展开，只留最近的非空行。
     */
    function jobOutputTail(text, maxChars, maxLines) {
      var limit = Math.max(1, Number(maxChars) || 600)
      var linesLimit = Math.max(1, Number(maxLines) || 6)
      var clean = String(text === undefined || text === null ? '' : text)
        .replace(/\u001b\[[0-9;]*[A-Za-z]/gu, '')
        .replace(/\r\n/gu, '\n')
        .replace(/\r/gu, '\n')
      var lines = clean.split('\n')
      var picked = []
      for (var index = lines.length - 1; index >= 0 && picked.length < linesLimit; index -= 1) {
        var line = lines[index].replace(/\s+/gu, ' ').trim()
        if (line !== '') picked.unshift(line.slice(0, 160))
      }
      var tail = picked.join('\n')
      while (tail.length > limit && picked.length > 1) {
        picked.shift()
        tail = picked.join('\n')
      }
      return tail.length > limit ? '…' + tail.slice(-limit) : tail
    }

    /** 展示名：命令式的 label（带路径/参数）换成「bash 任务」，避免把命令流水再带回来。 */
    function jobDisplayName(job, t) {
      var label = typeof job.label === 'string' ? job.label.trim() : ''
      var kind = typeof job.kind === 'string' ? job.kind : ''
      if (label === '') return kind !== '' ? trf(t, 'progress.jobKindName', { kind: kind }, kind + ' 任务') : tr(t, 'progress.jobGeneric', '后台任务')
      if (label.length > 60 || containsCommandText(label)) {
        return kind !== '' ? trf(t, 'progress.jobKindName', { kind: kind }, kind + ' 任务') : tr(t, 'progress.jobGeneric', '后台任务')
      }
      return label
    }

    /**
     * 这一轮的用户要求：以 turn/start 为界，取它之后第一条真人用户消息。
     *
     * 真实日志里 `turn/start` 先出现、`user/message` 紧随其后，而且用户消息本身
     * 不带 turn 字段；所以按「本轮开头的第一条 user 消息」取，避免把中途的追问
     * （比如「进度呢」）或上一轮的请求当成任务出发点。找不到就返回空，不猜。
     */
    function turnGoalOf(entries, turn) {
      var list = Array.isArray(entries) ? entries : []
      var startIndex = -1
      if (turn > 0) {
        for (var cursor = list.length - 1; cursor >= 0; cursor -= 1) {
          var candidate = eventOf(list[cursor])
          if (candidate && candidate.type === 'turn/start' && eventTurn(candidate) === turn) {
            startIndex = cursor
            break
          }
        }
      }
      if (startIndex >= 0) {
        for (var index = startIndex + 1; index < list.length; index += 1) {
          var event = eventOf(list[index])
          if (!event || event.type !== 'user/message') continue
          var prompt = userPromptOf(event.data)
          if (prompt !== '') return prompt
        }
        return ''
      }
      if (turn > 0) return ''
      // 没有轮次信息（旧窗口/刷新只拿到尾部事件）时退回最后一条用户消息。
      for (var fallbackIndex = list.length - 1; fallbackIndex >= 0; fallbackIndex -= 1) {
        var fallbackEvent = eventOf(list[fallbackIndex])
        if (!fallbackEvent || fallbackEvent.type !== 'user/message') continue
        var fallbackPrompt = userPromptOf(fallbackEvent.data)
        if (fallbackPrompt !== '') return fallbackPrompt
      }
      return ''
    }

    /** 任务在做什么：产出里的最后一行 > 它自己的 progress 行 > 没有输出。 */
    function jobActivityLine(job, t) {
      var line = typeof job.line === 'string' && job.line !== '' ? job.line : ''
      if (line === '') line = job.progress || ''
      if (line === '') return tr(t, 'progress.jobNoOutput', '还没有输出')
      return line
    }

    /**
     * 一行里的后台任务片段：几个在跑 + 其中一个的名字/时长/最近一行输出。
     * 之前只报「已运行」最大值和「最近输出」，名字缺失、两个数字还可能来自不同任务，
     * 多个任务时读不出「到底哪个在干什么」。
     */
    function jobSegmentText(jobs, t, turnRunning) {
      var live = Array.isArray(jobs) ? jobs : []
      if (live.length === 0) return ''
      var head = live.length > 1
        ? (turnRunning
            ? trf(t, 'progress.jobsRunning', { count: live.length }, '后台任务 ' + live.length + ' 个运行中')
            : trf(t, 'progress.jobsStillRunning', { count: live.length }, '后台任务 ' + live.length + ' 个仍在运行'))
        : (turnRunning
            ? tr(t, 'progress.jobsRunningOne', '后台任务运行中')
            : tr(t, 'progress.jobsStillRunningOne', '后台任务仍在运行'))
      // 优先说明「最近有输出」的那个任务：名字、时长、输出放在同一个任务上。
      var described = live[0]
      var line = ''
      for (var cursor = live.length - 1; cursor >= 0; cursor -= 1) {
        line = live[cursor].line || live[cursor].progress || ''
        if (line !== '') {
          described = live[cursor]
          break
        }
      }
      var name = jobDisplayName(described, t)
      var parts = [head]
      if (described.elapsedMs > 0) {
        var duration = formatDuration(described.elapsedMs, t)
        parts.push(trf(t, 'progress.jobNameElapsed', { name: name, duration: duration }, '「' + name + '」已运行 ' + duration))
      } else if (name !== '') {
        parts.push('「' + name + '」')
      }
      parts.push(line !== ''
        ? trf(t, 'progress.jobLastOutput', { line: line }, '最近输出：' + line)
        : tr(t, 'progress.jobNoOutput', '还没有输出'))
      return parts.join(RECAP_SEP)
    }

    /**
     * 写进「会话回顾」的本地摘要：先点出这一轮要什么（会话上下文），
     * 再说哪个任务跑了多久、最后吐了什么（任务输出）。
     */
    function jobProgressSummary(jobs, t, goal) {
      var live = Array.isArray(jobs) ? jobs : []
      if (live.length === 0) return ''
      var perJob = []
      for (var index = 0; index < live.length && index < 3; index += 1) {
        var job = live[index]
        var name = jobDisplayName(job, t)
        var duration = formatDuration(job.elapsedMs, t)
        var latest = jobActivityLine(job, t)
        perJob.push(trf(t, 'progress.jobRunningLabel', { label: name }, '「' + name + '」还在运行')
          + '，' + trf(t, 'progress.jobElapsed', { duration: duration }, '已运行 ' + duration) + '，'
          + trf(t, 'progress.jobLastOutput', { line: latest }, '最近输出：' + latest))
      }
      if (live.length > 3) perJob.push('…×' + live.length)
      var body = perJob.join(RECAP_SEP)
      var context = typeof goal === 'string' ? clipText(goal, 80) : ''
      if (context === '') return body
      return trf(t, 'progress.jobAbout', { goal: context }, '关于「' + context + '」：') + body
    }

    /**
     * 这一秒该不该为后台任务写一条进度。
     *
     * 本轮自己在干活（running 且没在等用户）时不写：轮次进度已经覆盖这段时间，
     * 后台任务只在那一行露脸。本轮结束、或停在等你回答时，任务的新输出才
     * 单独成一条；同一间隔内只写一次。
     */
    function jobProgressDueOf(view, cfg, now, lastAt) {
      if (!view || !cfg || cfg.jobs === false || cfg.progress !== true) return false
      if (typeof view.turn !== 'number' || view.turn < 1) return false
      if (view.running && !view.awaiting) return false
      var span = Math.max(1, Number(cfg.stallMs) || 600000)
      var last = typeof lastAt === 'number' ? lastAt : 0
      return now - last >= span
    }

    /** 某个时间点落在哪一轮（取时间 <= 它的最后一个 turn/start）。 */
    function turnAtTime(items, at) {
      var list = Array.isArray(items) ? items : []
      var time = Number(at) || 0
      var best = 0
      var bestTime = -Infinity
      for (var index = 0; index < list.length; index += 1) {
        var event = eventOf(list[index])
        if (!event || event.type !== 'turn/start') continue
        var started = Number(event.time) || 0
        if (started <= 0 || started > time || started <= bestTime) continue
        var turn = eventTurn(event)
        if (turn < 1) continue
        best = turn
        bestTime = started
      }
      return best
    }

    /** 某一轮的 turn/start 时间；事件窗口里没有就返回 0。 */
    function turnStartedAtOf(items, turn) {
      var list = Array.isArray(items) ? items : []
      for (var index = list.length - 1; index >= 0; index -= 1) {
        var event = eventOf(list[index])
        if (!event || event.type !== 'turn/start') continue
        if (eventTurn(event) !== turn) continue
        var time = Number(event.time) || 0
        if (time > 0) return time
      }
      return 0
    }

    /**
     * 后台任务还在跑时的进度快照：按任务自己的起点分档，同一次运行、同一档只记一条。
     * 只有任务真吐了新东西，调用方才应该发这一条；没有新输出的窗口不写进度。
     */
    function jobProgressEntryOf(jobs, view, settings, t, lang, now, goal, originTurn, originStartedAt) {
      var live = Array.isArray(jobs) ? jobs : []
      if (live.length === 0) return null
      var turn = Number(originTurn) >= 1 ? Number(originTurn) : (view && typeof view.turn === 'number' ? view.turn : 0)
      if (turn < 1) return null
      var span = Math.max(1, Number(settings && settings.stallMs) || 600000)
      var anchor = 0
      for (var index = 0; index < live.length; index += 1) {
        if (live[index].startedAt > 0 && (anchor === 0 || live[index].startedAt < anchor)) anchor = live[index].startedAt
      }
      var nowMs = typeof now === 'number' ? now : Date.now()
      if (anchor === 0) anchor = nowMs
      var bucket = Math.max(1, Math.floor(Math.max(0, nowMs - anchor) / span))
      var from = anchor + (bucket - 1) * span
      var to = Math.min(nowMs, anchor + bucket * span)
      // 任务进度固定归属「最早启动的那个任务」，Host 会按任务起点把后续条目
      // 也收拢到任务启动的那一轮，避免同一个任务被拆到好几个轮次组。
      var primary = live[0]
      for (var primaryIndex = 1; primaryIndex < live.length; primaryIndex += 1) {
        if (live[primaryIndex].startedAt > 0 && (primary.startedAt === 0 || live[primaryIndex].startedAt < primary.startedAt)) primary = live[primaryIndex]
      }
      return {
        turn: turn,
        bucket: bucket,
        events: live.length,
        anchor: anchor,
        jobId: primary.id,
        jobName: jobDisplayName(primary, t),
        jobGoal: clipText(goal, 120),
        status: 'running',
        summary: jobProgressSummary(live, t, goal),
        activity: trf(t, 'progress.jobsRunning', { count: live.length }, '后台任务 ' + live.length + ' 个运行中'),
        digest: {
          reasoning: '',
          actions: [],
          goal: clipText(goal, 120),
          jobs: live.slice(0, 3).map(function (job) {
            return {
              name: jobDisplayName(job, t),
              kind: job.kind,
              status: job.status,
              progress: job.progress,
              elapsedMinutes: Math.max(0, Math.round(job.elapsedMs / 60000)),
              line: jobActivityLine(job, t).slice(0, 300),
              tail: jobOutputTail(job.tail, 600, 6),
            }
          }),
        },
        lang: lang === 'en' ? 'en' : 'zh',
        windowMs: span,
        windowFromMs: from,
        windowToMs: to,
        turnStartedAt: Number(originStartedAt) > 0 ? Number(originStartedAt) : (view && typeof view.startedAt === 'number' ? view.startedAt : 0),
        elapsedMs: Math.max(0, nowMs - anchor),
        silenceMs: 0,
        steps: 0,
      }
    }


    function formatRecap(recap, t) {
      if (!recap) return ''
      if (typeof recap.summary === 'string' && recap.summary.trim() !== '') return recap.summary.trim()
      if (recap.kind === 'question' || recap.question) {
        var question = recap.question || '…'
        return recap.user ? recap.user + RECAP_SEP + question : question
      }
      if (recap.kind === 'answered') {
        var user = recap.user || ''
        var assistant = recap.assistant || ''
        if (user !== '' && assistant !== '') return user + RECAP_SEP + assistant
        return user || assistant
      }
      if (recap.user) {
        return recap.user + RECAP_SEP + tr(t, 'turn.pending', '还没回复')
      }
      return recap.assistant || ''
    }

    /**
     * 输入框上方 / 下方的一行。
     *
     * 组件本身不写任何状态到会话；activity 来自事件窗口，
     * summary 来自 Host 的 `recap` 路由。开关在插件配置里，不进入 prompt。
     */
    function TurnRecapDock(props) {
      var sessionId = props.sessionId
      var useSession = props.useSession
      var useSettings = props.useSettings
      var readFeed = props.readFeed
      var readJobs = props.readJobs
      var openProgress = props.openProgress
      var t = props.t

      var running = (useSession ? useSession(function (s) { return s && s.running }) : false) || false
      var settings = useSettings ? useSettings(function (s) { return s }) : undefined
      var cfg = lineSettings(settings)

      var [entries, setEntries] = useState([])
      var [tick, setTick] = useState(0)
      var [summary, setSummary] = useState(null)
      var [dismissedTurn, setDismissedTurn] = useState(0)
      var [waitedTurn, setWaitedTurn] = useState(0)
      var requested = useRef('')
      var activeSession = useRef('')
      var reportedBuckets = useRef({})
      var reportedJobs = useRef({})
      var lastJobProgressAt = useRef(0)
      var jobLineCache = useRef({})
      var [jobsSnapshot, setJobsSnapshot] = useState(null)
      // 运行中这一行显示的进度摘要：直接取「会话回顾」里这一轮最新的一条。
      var [progressNote, setProgressNote] = useState(null)
      var [noteRevision, setNoteRevision] = useState(0)
      var noteTicket = useRef(0)
      // 上一条已经写下来的进度「记下的时刻」，用来在回到前台时判断漏没漏档。
      var lastNoteAt = useRef(0)
      // 窗口回到前台 / 页面恢复时 +1：触发一次「补一条」的机会，不等档位边界。
      var [resumeTick, setResumeTick] = useState(0)
      var resumeTickRef = useRef(0)
      // /progress 失败（路由没加载、断网）后 30 秒再试一次；边界档可能已经过期，
      // 那时的 Host 兜底会在轮次结束时补，运行中至少不静默丢。
      var [progressRetryTick, setProgressRetryTick] = useState(0)
      var progressRetryTimer = useRef(null)
      // 展开只按轮次记：换轮、换会话都回到单行，不把上一条的长文本留在下一轮。
      var [expandedTurn, setExpandedTurn] = useState(0)

      useEffect(function () {
        return function () {
          if (progressRetryTimer.current !== null) clearTimeout(progressRetryTimer.current)
        }
      }, [])
      function retryProgressSoon() {
        if (progressRetryTimer.current !== null) clearTimeout(progressRetryTimer.current)
        progressRetryTimer.current = setTimeout(function () {
          progressRetryTimer.current = null
          setProgressRetryTick(function (value) { return value + 1 })
        }, 30000)
      }

      // 切换会话时清掉上一会话的摘要、静默标记和请求去重键。
      useEffect(function () {
        setEntries([])
        setSummary(null)
        setDismissedTurn(0)
        setWaitedTurn(0)
        setExpandedTurn(0)
        requested.current = ''
        activeSession.current = ''
        reportedBuckets.current = {}
        reportedJobs.current = {}
        lastJobProgressAt.current = 0
        jobLineCache.current = {}
        setJobsSnapshot(null)
        setProgressNote(null)
        setNoteRevision(0)
        noteTicket.current = 0
        lastNoteAt.current = 0
        resumeTickRef.current = 0
        setResumeTick(0)
      }, [sessionId])

      // 只订阅事件窗口，不写会话。窗口由 Session Controller 维护。
      useEffect(function () {
        if (!sessionId || typeof readFeed !== 'function') {
          activeSession.current = ''
          setEntries([])
          return undefined
        }
        var feed = null
        try {
          feed = readFeed(sessionId)
        } catch (error) {
          feed = null
        }
        if (!feed) {
          activeSession.current = ''
          setEntries([])
          return undefined
        }
        activeSession.current = sessionId
        function update() {
          try {
            var snapshot = feed.getSnapshot()
            setEntries(snapshot && Array.isArray(snapshot.entries) ? snapshot.entries : [])
          } catch (error) {
            // 会话关闭时静默；下一次会话切换会重新订阅。
          }
        }
        update()
        return feed.subscribe(update)
      }, [sessionId, readFeed, running])

      // 后台任务：订阅客户端 jobs 服务的 roster，只看当前会话还在跑的任务。
      // 服务缺失（旧版 DSH 或精简 composition）时这一段整体静默。
      useEffect(function () {
        if (!cfg.jobs || !sessionId || typeof readJobs !== 'function') {
          setJobsSnapshot(null)
          return undefined
        }
        var service = null
        try {
          service = readJobs()
        } catch (error) {
          service = null
        }
        if (!service || !service.state || typeof service.state.getSnapshot !== 'function') {
          setJobsSnapshot(null)
          return undefined
        }
        var stopped = false
        var release = function () {}
        if (typeof service.watchRows === 'function') {
          try {
            release = service.watchRows(sessionId) || release
          } catch (error) {
            release = function () {}
          }
        }
        function update() {
          if (stopped) return
          try {
            setJobsSnapshot(service.state.getSnapshot())
          } catch (error) {
            // 会话关闭时静默；下一次会话切换会重新订阅。
          }
        }
        update()
        var unsubscribe = typeof service.state.subscribe === 'function' ? service.state.subscribe(update) : function () {}
        return function () {
          stopped = true
          unsubscribe()
          release()
        }
      }, [sessionId, cfg.jobs, readJobs])

      void tick
      var nowMs = Date.now()
      var view = deriveTurnView(entries, nowMs, { running: running })

      var jobRows = jobsSnapshot && jobsSnapshot.rows ? jobsSnapshot.rows[sessionId] : null
      var observedJobs = jobsSnapshot && jobsSnapshot.observed ? jobsSnapshot.observed : {}
      var liveJobs = liveJobsOf(jobRows, nowMs)
      for (var jobIndex = 0; jobIndex < liveJobs.length; jobIndex += 1) {
        var observed = observedJobs[liveJobs[jobIndex].id]
        var observedText = observed && typeof observed.text === 'string' ? observed.text : ''
        // 观测文本只在有新输出时变长；按 (任务, 文本) 缓存最后一行，避免每秒重扫 100KB。
        var cachedLine = jobLineCache.current[liveJobs[jobIndex].id]
        if (!cachedLine || cachedLine.text !== observedText) {
          cachedLine = {
            text: observedText,
            line: jobOutputLine(observedText, 100),
            tail: jobOutputTail(observedText, 600, 6),
          }
          jobLineCache.current[liveJobs[jobIndex].id] = cachedLine
        }
        liveJobs[jobIndex].line = cachedLine.line
        liveJobs[jobIndex].tail = cachedLine.tail
        liveJobs[jobIndex].gapBefore = Boolean(observed && observed.gapBefore)
      }
      var liveJobIds = liveJobs.map(function (job) { return job.id }).join(',')

      // 打开观测流：同一任务被面板和这里同时观看时由服务合并成一条流。
      useEffect(function () {
        if (!cfg.jobs || !sessionId || liveJobIds === '' || typeof readJobs !== 'function') return undefined
        var service = null
        try {
          service = readJobs()
        } catch (error) {
          service = null
        }
        if (!service || typeof service.observe !== 'function') return undefined
        var ids = liveJobIds.split(',')
        var releases = []
        for (var observerIndex = 0; observerIndex < ids.length; observerIndex += 1) {
          try {
            releases.push(service.observe(sessionId, ids[observerIndex]))
          } catch (error) {
            // 单个任务观测失败不影响整行；roster 仍然能显示状态。
          }
        }
        return function () {
          for (var releaseIndex = 0; releaseIndex < releases.length; releaseIndex += 1) {
            try {
              releases[releaseIndex]()
            } catch (error) {
              // 释放失败不该打断卸载。
            }
          }
        }
      }, [liveJobIds, sessionId, cfg.jobs, readJobs])

      // 回到前台 / 页面恢复：真正的补记在下面那条 effect 里做，这里只负责叫醒它。
      useEffect(function () {
        var bump = function () {
          if (typeof document !== 'undefined' && document && document.visibilityState && document.visibilityState !== 'visible') return
          resumeTickRef.current += 1
          setResumeTick(resumeTickRef.current)
        }
        var onDoc = typeof document !== 'undefined' && document && typeof document.addEventListener === 'function'
        var onWin = typeof window !== 'undefined' && window && typeof window.addEventListener === 'function'
        if (onDoc) document.addEventListener('visibilitychange', bump)
        if (onWin) {
          window.addEventListener('focus', bump)
          window.addEventListener('pageshow', bump)
        }
        return function () {
          if (onDoc) document.removeEventListener('visibilitychange', bump)
          if (onWin) {
            window.removeEventListener('focus', bump)
            window.removeEventListener('pageshow', bump)
          }
        }
      }, [])

      // 运行中、或后台任务还在跑时每秒刷新耗时；事件窗口本身不保证每秒都有事件。
      useEffect(function () {
        if (!view.running && liveJobIds === '') return undefined
        var timer = setInterval(function () {
          setTick(function (value) { return value + 1 })
        }, 1000)
        return function () { clearInterval(timer) }
      }, [view.running, view.turn, liveJobIds])

      // 两种情况分开：`stalled` 只表示「没有任何事件」（真卡住）；`due` 表示
      // 「跑够久了还没给用户正文回复」，即使工具一直在动也算。
      // 等用户回答 / 等审批时不算「无新输出」：那不是在卡住，是在等人。
      // 行上的锚点/档位也用校正后的 view；否则刷新后计算到的「该不该记」会晚一整段。
      var effectiveView = progressViewOf(view, progressNote)
      var stalled = Boolean(effectiveView.running && cfg.progress && !effectiveView.awaiting && view.silenceMs >= cfg.stallMs)
      var due = Boolean(effectiveView.running && cfg.progress && effectiveView.quietMs >= cfg.stallMs)
      useEffect(function () {
        if (!due) return
        setWaitedTurn(function (current) { return current === view.turn ? current : view.turn })
      }, [due, view.turn])
      var stickyProgress = due || (view.running && waitedTurn === view.turn)
      var progressWindow = effectiveView.running && cfg.progress ? progressWindowOf(effectiveView.quietMs, cfg.stallMs) : null
      var progressBucket = progressWindow === null ? 0 : progressWindow.bucket

      // 运行中的这一行直接显示「会话回顾」里的进度摘要：Host 按时间窗用便宜模型
      // 写好一条，和面板里看到的一致。本地从事件窗口拼的粗摘要会把思考碎片里的
      // 代码片段（`(available == null ?`）带上屏，所以只认已经存下来的正文。
      // 记完新的一条后 noteRevision 会让这里重读，模型刚写完的那一条立刻上屏。
      useEffect(function () {
        if (!sessionId || !cfg.progress || !running) return undefined
        var ticket = noteTicket.current + 1
        noteTicket.current = ticket
        var stopped = false
        requestRecapHistory(sessionId).then(function (result) {
          if (stopped || ticket !== noteTicket.current) return
          // 读失败就沿用上一条，别把已经显示的进展抹掉。
          if (!result || result.error === true) return
          var hit = latestProgressNote(result.items, view.turn)
          if (hit !== null && typeof hit.at === 'number' && hit.at > 0) lastNoteAt.current = hit.at
          setProgressNote(hit)
        }).catch(function () {
          // 读不到就先留着上一条；面板会给读取失败的原因。
        })
        return function () { stopped = true }
      // progressBucket 也在依赖里：页面在前台时 Host 的兜底条目也要能上屏，
      // 不能只等客户端自己写完那一条。
      }, [sessionId, cfg.progress, running, view.turn, noteRevision, progressBucket])

      // Host 兜底是在档尾 + grace 之后才写，档位变化的瞬间读历史还看不到它。
      // 运行中每 30 秒叫醒上面那条读取 effect，和面板的 30 秒刷新同拍；
      // 否则面板已有新条目，行上还停在上一档，甚至误报「已 N 分没更新」。
      useEffect(function () {
        if (!sessionId || !cfg.progress || !running) return undefined
        var timer = setInterval(function () {
          setNoteRevision(function (value) { return value + 1 })
        }, 30000)
        return function () { clearInterval(timer) }
      }, [sessionId, cfg.progress, running])

      // 超过一个间隔还没回复，就往「会话回顾」记一条进度；同一轮同一次等待同一档只发一次。
      // 只记「刚跨过去」的档位：切回会话、刷新、从休眠唤醒时，当前档位常常已经
      // 过了一大半，这时补记一条，下一条边界几十秒后就跟上，看起来像两条只隔 1 分钟。
      useEffect(function () {
        if (!sessionId) return
        var plan = progressDueOf(effectiveView, cfg, reportedBuckets.current)
        // 正常档位没到、但页面刚从后台回来且确实漏了一档：补一条，别让人干等到
        // 下一个边界（挂起一小时后再等 10 分钟，行上还停着一小时前的进度）。
        var catchUp = plan === null
          ? progressCatchUpOf(effectiveView, cfg, reportedBuckets.current, lastNoteAt.current, nowMs)
          : null
        var chosen = plan === null ? catchUp : plan
        if (chosen === null) return
        var snapshot = progressEntryOf(view, cfg, t, entries, activeUiLang(), { catchUp: catchUp !== null, historyEntry: progressNote })
        // 这一档里一个事件都没有（在等用户回答、在等审批、或长命令没吐字）就不记：
        // 之前会每 10 分钟写一条「这段时间没有新输出」，人不在这边时全是噪音。
        if (!snapshot || snapshot.events === 0) return
        reportedBuckets.current[chosen.key] = true
        requestProgress(sessionId, snapshot).then(function (ok) {
          if (!ok) {
            delete reportedBuckets.current[chosen.key]
            retryProgressSoon()
            return
          }
          // 这一条已经写完（模型摘要也生成好了），重读一次让最新进展上屏。
          setNoteRevision(function (value) { return value + 1 })
        }).catch(function () {
          delete reportedBuckets.current[chosen.key]
          retryProgressSoon()
        })
        // progressNote：整页刷新后历史要晚一拍才读到，补记得等它把 lastNoteAt 填上；
        // 值变了才会重跑这条 effect，没漏档时 progressDueOf / progressCatchUpOf 都会先拦住。
      }, [progressBucket, sessionId, view.turn, view.lastReplyAt, resumeTick, progressNote, progressRetryTick])

      // 后台任务有活动时，按同一间隔往「会话回顾」写一条进度：
      // 读它的最新一行输出，按任务起点分档，同一次运行同一档只写一次。
      // 只在新输出到达时触发 —— 任务安静时不做任何事。
      var jobsActivityKey = liveJobs.map(function (job) {
        return job.id + ':' + job.outputTotal + ':' + job.line
      }).join('|')
      useEffect(function () {
        if (!sessionId || liveJobs.length === 0) return
        var now = Date.now()
        if (!jobProgressDueOf(view, cfg, now, lastJobProgressAt.current)) return
        // 观测流可能比 roster 晚到；还没有任何一行输出或进度时不写，避免第一条
        // 记成「还没有输出」。等第一帧输出到了再补这一条。
        var hasSomething = false
        for (var checkIndex = 0; checkIndex < liveJobs.length; checkIndex += 1) {
          if (liveJobs[checkIndex].line !== '' || liveJobs[checkIndex].progress !== '') {
            hasSomething = true
            break
          }
        }
        if (!hasSomething) return
        // 任务可能从更早的轮次开始；用它的起点找 origin turn，目标/轮次都挂那里，
        // 不能拿「当前轮」冒充，否则跨轮任务会被拆组、摘要也会解释错目标。
        var jobStart = 0
        for (var startIndex = 0; startIndex < liveJobs.length; startIndex += 1) {
          if (liveJobs[startIndex].startedAt > 0 && (jobStart === 0 || liveJobs[startIndex].startedAt < jobStart)) jobStart = liveJobs[startIndex].startedAt
        }
        var jobTurn = jobStart > 0 ? turnAtTime(entries, jobStart) : 0
        if (jobTurn < 1) jobTurn = view.turn
        var jobStartedAt = turnStartedAtOf(entries, jobTurn) || view.startedAt
        var entry = jobProgressEntryOf(liveJobs, view, cfg, t, activeUiLang(), now, turnGoalOf(entries, jobTurn), jobTurn, jobStartedAt)
        if (entry === null) return
        var key = entry.turn + ':' + entry.anchor + ':' + entry.bucket
        if (reportedJobs.current[key] === true) return
        reportedJobs.current[key] = true
        lastJobProgressAt.current = now
        requestProgress(sessionId, entry).then(function (ok) {
          if (!ok) {
            delete reportedJobs.current[key]
            lastJobProgressAt.current = 0
            retryProgressSoon()
          }
        }).catch(function () {
          delete reportedJobs.current[key]
          lastJobProgressAt.current = 0
          retryProgressSoon()
        })
      }, [jobsActivityKey, sessionId, view.turn, view.running, view.awaiting, cfg.jobs, cfg.progress, cfg.stallMs, progressRetryTick])

      // 轮次结束后去 Host 要一次语义摘要。Host 侧按 minTurns / cooldown /
      // similarity 决定是否真的调用模型；这里只按轮次去重。
      useEffect(function () {
        if (!cfg.summary) {
          setSummary(null)
          requested.current = ''
          return undefined
        }
        if (!sessionId || running || view.turn === 0) return undefined
        if (activeSession.current !== sessionId) return undefined
        var key = sessionId + ':' + view.turn
        if (requested.current === key) return undefined
        requested.current = key
        // 不在下一轮开始时 abort：上一轮的摘要还在 Host 侧生成，取消会让
        // 它既不出现在这一行，也永远进不了「会话回顾」，上一轮就丢了记录。
        requestRecap(sessionId, view.turn).then(function (recap) {
          if (activeSession.current !== sessionId) return
          var text = formatRecap(recap, t)
          if (text === '') return
          // 上一轮的请求可能比新一轮晚回来；不要让旧摘要覆盖已经拿到的新摘要。
          var base = {
            text: text,
            turn: view.turn,
            reply: typeof recap.assistant === 'string' ? recap.assistant : '',
            question: typeof recap.question === 'string' ? recap.question : '',
          }
          setSummary(function (previous) {
            if (previous !== null && typeof previous.turn === 'number' && previous.turn > view.turn) return previous
            return base
          })
          // 面板的「回复」取的是历史里这一轮记下的那条；摘要接口沿用了上一轮
          // 文字时，带回来的 assistant 可能属于上一轮。以历史为准，同一次复用。
          requestRecapHistory(sessionId).then(function (result) {
            if (activeSession.current !== sessionId) return
            if (!result || result.error === true) return
            var hit = latestTurnReply(result.items, view.turn)
            if (hit === null) return
            setSummary(function (previous) {
              if (previous === null || previous.turn !== view.turn) return previous
              return { text: previous.text, turn: previous.turn, reply: hit.reply, question: hit.question }
            })
          }).catch(function () {
            // 读不到就沿用 recap 自带的那份；不打扰主任务。
          })
        }).catch(function () {
          // 摘要失败时静默：本地三种信息仍然可用，不打扰主任务。
        })
      }, [cfg.summary, sessionId, running, view.turn])

      if (!sessionId) return null

      // 运行中先展示本地活动；语义摘要只在上一条轮次结束后出现，避免把旧摘要说成这一轮。
      var visibleSummary = summary !== null && summary.turn === view.turn && !running ? summary : null
      var hasLiveJobs = liveJobs.length > 0
      // 跑久了还没回复时，这一行显示「会话回顾」里这一轮最新一条进度摘要。
      var noteText = view.running && progressNote !== null && progressNote.turn === view.turn ? progressNoteText(progressNote) : ''
      // 行上显示的是「最后一条已经写下来的进度」；它可能已经过期很久（页面挂起时
      // 不会再写），这时必须说清楚，否则时间点会被当成当前状态。
      var noteStaleMs = noteText === '' ? 0 : progressNoteStaleMs(progressNote, nowMs, cfg.stallMs, view.awaiting)
      var segments = buildTurnSegments(view, cfg, t, visibleSummary, liveJobs, noteText, noteStaleMs)
      // 可见性可以「钉住」，状态永远用实时静默判断，避免恢复输出后还显示无新输出。
      var status = cfg.progress ? turnStatusInfo(view, t, stalled) : null
      var showRunning = (view.running && (cfg.activity || (cfg.progress && stickyProgress))) || hasLiveJobs
      // 完成态只在三种情况下出现：有摘要、用户开了活动流水、或这一轮曾经无新输出。
      // 普通轮次结束后不常驻一条「已完成」，否则又变回噪音。
      var showCompleted = (!view.running && ((cfg.summary && visibleSummary !== null) || cfg.activity || (cfg.progress && waitedTurn === view.turn))) || hasLiveJobs
      // 后台任务还在跑时，即使本轮已经结束也保留这一行，让人不用回来问「跑完没」。
      if ((view.turn === 0 && !hasLiveJobs) || (!showRunning && !showCompleted)) return null
      // 没有可说的内容（活动流水还没开始、进度也关掉）时不只留一个空点。
      if ((segments.length === 0 && (status === null || status.label === '')) || dismissedTurn === view.turn) return null

      var progressInterval = formatDuration(cfg.stallMs, t)
      var progressHint = trf(t, 'turn.progressHint', { duration: progressInterval }, '每 ' + progressInterval + ' 在「会话回顾」记一条进度')

      // 展开：长文本从单行里挪到下面的详情块，单行只留状态和短片段。
      // 同一段话在行里被截一次、在下面又完整出现一次，等于又说两遍。
      // 「这一轮的要求」就是你刚发的那句话，展开后再抄一遍没有新信息，去掉；
      // 换成同一份回顾里的「回复」——那一轮到底说了什么、现在是什么情况。
      // note 可能是 Host 写的整段摘要（最长 500 字），单行只放得下截断版；
      // 当成可展开片段，展开后完整读，和摘要/后台任务/动作一致。
      var wideKeys = { note: true, summary: true, jobs: true, activity: true }
      var expanded = view.turn > 0 && expandedTurn === view.turn
      var detailSegments = expanded ? segments.filter(function (segment) { return wideKeys[segment.key] === true }) : []
      var inlineSegments = expanded
        ? segments.filter(function (segment) { return wideKeys[segment.key] !== true })
        : segments

      // 悬浮提示只描述真正显示出来的那一行；展开后长文本已经在下面的块里。
      var titleParts = status !== null && status.label !== '' ? [status.label] : []
      var fullTitle = titleParts.concat(inlineSegments.map(function (segment) { return segment.text })).join(RECAP_SEP)
      var detailLines = []
      if (expanded) {
        // 回复和摘要来自同一次 recap 请求：摘要是那一行「现在到哪」，
        // 回复是它背后更完整的原话，不再单独取一次。
        if (visibleSummary !== null && typeof visibleSummary.reply === 'string' && visibleSummary.reply !== '') {
          detailLines.push({ key: 'reply', label: tr(t, 'panel.recapReply', '回复'), text: visibleSummary.reply })
        } else if (visibleSummary !== null && typeof visibleSummary.question === 'string' && visibleSummary.question !== '') {
          detailLines.push({ key: 'question', label: tr(t, 'panel.recapQuestion', '待回答'), text: visibleSummary.question })
        }
        if (visibleSummary !== null && typeof visibleSummary.text === 'string' && visibleSummary.text !== '') {
          detailLines.push({ key: 'summary', label: tr(t, 'turn.detailSummary', '摘要'), text: visibleSummary.text })
        }
        for (var detailIndex = 0; detailIndex < detailSegments.length; detailIndex += 1) {
          var detail = detailSegments[detailIndex]
          if (detail.key !== 'note' && detail.key !== 'jobs' && detail.key !== 'activity') continue
          var detailLabel = detail.key === 'jobs'
            ? tr(t, 'turn.detailJobs', '后台任务')
            : detail.key === 'note'
              ? tr(t, 'panel.recapTagProgress', '进度')
              : tr(t, 'turn.detailActivity', '动作')
          detailLines.push({ key: detail.key, label: detailLabel, text: detail.text })
        }
      }
      // 有可以展开的长文本时才给按钮：没有要求、摘要、后台任务或流水时展开是空操作。
      var canExpand = expanded ? detailLines.length > 0 : segments.some(function (segment) { return wideKeys[segment.key] === true })
      var detailId = 'wdxt-detail-' + view.turn

      var children = [h(PluginStyles, { key: 'style', scope: 'turn-line' })]
      // 运行中只剩一个状态点，没有会变词的 live region；异常态和结束态才播报
      // （无新输出 / 等你回答 / 待批准 / 出错 / 已完成…）。
      if (status !== null) children.push(h(StatusChip, { key: 'status', kind: status.kind, label: status.label, live: status.label !== '', t: t }))
      for (var index = 0; index < inlineSegments.length; index += 1) {
        if (index > 0) children.push(h('span', { key: 'sep' + index, className: 'wdxt-sep' }, '·'))
        if (inlineSegments[index].key === 'meta') {
          children.push(metaSegmentNode(inlineSegments[index]))
          continue
        }
        children.push(h('span', {
          key: inlineSegments[index].key,
          className: 'wdxt-seg ' + inlineSegments[index].className,
          title: typeof inlineSegments[index].title === 'string'
            ? inlineSegments[index].title
            : (inlineSegments[index].key === 'note' ? inlineSegments[index].text : (inlineSegments[index].key === 'progress' ? progressHint : undefined)),
        }, inlineSegments[index].text))
      }
      // 操作键固定在第一行最右侧：正文变短（展开后长文本挪走）时也不要往左跑，
      // 否则同一个按钮在展开 / 收起两个状态下换位置，找不到。
      var actions = []
      if (canExpand) {
        actions.push(h('button', {
          key: 'expand',
          type: 'button',
          className: 'wdxt-expand',
          title: tr(t, expanded ? 'turn.collapse' : 'turn.expand', expanded ? '收起完整内容' : '展开完整内容'),
          'aria-label': tr(t, expanded ? 'turn.collapse' : 'turn.expand', expanded ? '收起完整内容' : '展开完整内容'),
          'aria-expanded': expanded,
          'aria-controls': expanded ? detailId : undefined,
          onClick: function () { setExpandedTurn(expanded ? 0 : view.turn) },
        }, h('svg', {
          key: 'chevron',
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        }, h('path', {
          key: 'path',
          // 和「›」同一套 45° 箭头：转 90° 朝上 / 朝下，粗细和视觉尺寸一致。
          d: expanded ? 'M3.4 10.2 8 5.8 12.6 10.2' : 'M3.4 5.8 8 10.2 12.6 5.8',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
        }))))
      }
      if (typeof openProgress === 'function') {
        actions.push(h('button', {
          key: 'open',
          type: 'button',
          className: 'wdxt-open',
          title: tr(t, 'progress.open', '在会话回顾里查看这一轮'),
          'aria-label': tr(t, 'progress.open', '在会话回顾里查看这一轮'),
          onClick: function () { openProgress(view.turn) },
        }, h('svg', {
          key: 'chevron',
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        }, h('path', {
          key: 'path',
          d: 'M5.8 3.4 10.2 8l-4.4 4.6',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
        }))))
      }
      actions.push(h('button', {
        key: 'close',
        type: 'button',
        className: 'wdxt-close',
        title: tr(t, 'turn.dismiss', '本轮不再显示这一行'),
        'aria-label': tr(t, 'turn.dismiss', '本轮不再显示这一行'),
        onClick: function () { setDismissedTurn(view.turn) },
      }, '×'))
      children.push(h('span', { key: 'actions', className: 'wdxt-actions' }, actions))

      return h('div', { className: 'wdxt-root', 'data-wdx-turn-line': true, 'data-placement': 'above', 'data-expanded': expanded ? 'true' : 'false' }, [
        h('div', {
          className: 'wdxt-row',
          title: fullTitle,
          'data-state': view.running ? (view.awaiting ? 'waiting' : (stalled ? 'stalled' : 'running')) : (hasLiveJobs ? 'running' : view.status),
        }, children),
        expanded && detailLines.length > 0
          ? h('div', { key: 'detail', id: detailId, className: 'wdxt-detail' }, detailLines.map(function (line) {
              return h('p', { key: line.key, className: 'wdxt-detailLine' }, [
                h('span', { key: 'label', className: 'wdxt-detailLabel' }, line.label),
                h('span', { key: 'text', className: 'wdxt-detailText' }, line.text),
              ])
            }))
          : null,
      ])
    }

    // --------------------------------------------------------------- relief

    /**
     * WDX Relief 的右侧栏页面。
     *
     * 两个 Tab：会话回顾（摘要 + 进度 + 待跟进）和旁问；
     * 待跟进不再跨会话，而是落在当前会话最新一轮的「待跟进」标记上。
     */

    var RELIEF_TAB = 'wdx-relief'

    function ReliefIcon(props) {
      var size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      }, [
        h('rect', { key: 'frame', x: 2.5, y: 2.5, width: 11, height: 11, rx: 2.5, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { key: 'lines', d: 'M5.2 6.1h5.6M5.2 8.3h5.6M5.2 10.5h3.4', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      ])
    }

    /**
     * 读取当前会话的模型目录。模型选择服务缺失或子会话不公开目录时返回 null。
     */
    function useModelDirectory(modelDirectories, sessionId) {
      var [directory, setDirectory] = useState(null)
      var [state, setState] = useState(null)

      useEffect(function () {
        if (!modelDirectories || !sessionId) {
          setDirectory(null)
          setState(null)
          return undefined
        }
        var next
        try {
          next = modelDirectories.directoryFor(sessionId)
        } catch (error) {
          next = null
        }
        if (!next) {
          setDirectory(null)
          setState(null)
          return undefined
        }
        setDirectory(next)
        setState(next.store.getSnapshot())
        var unsubscribe = next.store.subscribe(function () {
          setState(next.store.getSnapshot())
        })
        next.load().catch(function () {
          // 目录加载失败时保留「模型」占位，旁问仍可用当前会话模型。
        })
        return function () {
          unsubscribe()
        }
      }, [modelDirectories, sessionId])

      return { directory: directory, state: state }
    }

    function modelMenuItems(state) {
      var items = []
      if (!state || !Array.isArray(state.groups)) return items
      for (var groupIndex = 0; groupIndex < state.groups.length; groupIndex += 1) {
        var group = state.groups[groupIndex]
        if (!group || !Array.isArray(group.models)) continue
        for (var modelIndex = 0; modelIndex < group.models.length; modelIndex += 1) {
          var model = group.models[modelIndex]
          if (!model || typeof model.id !== 'string') continue
          items.push({
            id: group.id + '/' + model.id,
            text: model.name || model.id,
            label: model.name || model.id,
            provider: group.id,
            model: model.id,
            group: { name: group.id, label: group.name || group.id },
          })
        }
      }
      return items
    }

    function modelNameOf(state, selection) {
      if (!state || !selection || !Array.isArray(state.groups)) return ''
      for (var groupIndex = 0; groupIndex < state.groups.length; groupIndex += 1) {
        var group = state.groups[groupIndex]
        if (!group || group.id !== selection.provider || !Array.isArray(group.models)) continue
        for (var modelIndex = 0; modelIndex < group.models.length; modelIndex += 1) {
          var model = group.models[modelIndex]
          if (model && model.id === selection.model) return model.name || model.id
        }
      }
      return ''
    }

    /**
     * 会话回顾历史：每次真正生成过一条 recap 就留一条，关掉 composer 上那行之后
     * 仍然可以在这里回看。只读本地记录，不重新生成。
     */
    /** 摘要/回复里以「下一步 / 需要你 / 等你」开头时，视为这一轮留给用户的待跟进。 */
    var RECAP_NEXT_STEP_RE = /^(下一步|接下来|还需要|需要你|需要您|等你|请你|请您|next step|you need|please|waiting for)/iu

    function recapEntryTime(item) {
      return typeof item.at === 'number' ? item.at : 0
    }

    /** 进度记录带 elapsedMs，可以反推出这一轮的开始时间；摘要只能取记录时间。 */
    function recapEntryStart(item) {
      var at = recapEntryTime(item)
      if (item.kind === 'progress' && typeof item.elapsedMs === 'number' && item.elapsedMs > 0) {
        return Math.max(0, at - item.elapsedMs)
      }
      return at
    }

    /**
     * 按轮次分组：同一轮的进度快照和摘要放在一起。
     * 组按轮次排序（后台任务可能跨很多小时，按最后时间排会把旧轮次浮上来），
     * order 为 desc 时反转；组内按时间排序，方向与组一致。
     * 旧记录没有 turn 时归到「更早的记录」。
     */
    function groupRecapEntries(items, order) {
      var groups = []
      var byKey = new Map()
      for (var index = 0; index < items.length; index += 1) {
        var item = items[index]
        var hasTurn = typeof item.turn === 'number'
        var isJob = item.kind === 'progress' && typeof item.jobId === 'string' && item.jobId !== ''
        var key = isJob ? 'j:' + item.jobId : (hasTurn ? 't:' + item.turn : 'u')
        var group = byKey.get(key)
        if (group === undefined) {
          group = { key: key, turn: hasTurn ? item.turn : null, entries: [], firstAt: 0, lastAt: 0, isJob: isJob, jobName: '' }
          byKey.set(key, group)
          groups.push(group)
        }
        if (isJob && group.jobName === '' && typeof item.jobName === 'string' && item.jobName !== '') {
          group.jobName = item.jobName
        }
        group.entries.push(item)
        var at = recapEntryTime(item)
        var start = recapEntryStart(item)
        if (group.firstAt === 0 || start < group.firstAt) group.firstAt = start
        if (at > group.lastAt) group.lastAt = at
      }
      // 后台任务单独成组（按 jobId），轮次组按轮次排序：任务可能跨很多轮跑，
      // 混进轮次组会把「第 44 轮」拖到第 46 轮后面，轮次看起来是倒序。
      // 「最新在前」时任务组放最前（最近有动静的任务最靠前），轮次组按轮次从大到小；
      // 「最早在前」时轮次组从小到大，任务组放其后（按时间正序）。
      var jobGroups = groups.filter(function (group) { return group.isJob === true })
      var turnGroups = groups.filter(function (group) { return group.isJob !== true && group.key !== 'u' })
      var unknown = groups.filter(function (group) { return group.key === 'u' })
      turnGroups.sort(function (left, right) { return left.turn - right.turn })
      jobGroups.sort(function (left, right) { return (left.lastAt || 0) - (right.lastAt || 0) })
      if (order === 'desc') {
        turnGroups.reverse()
        jobGroups.reverse()
        groups = jobGroups.concat(turnGroups).concat(unknown)
      } else {
        groups = turnGroups.concat(jobGroups).concat(unknown)
      }
      for (var cursor = 0; cursor < groups.length; cursor += 1) {
        groups[cursor].entries.sort(function (left, right) { return recapEntryTime(left) - recapEntryTime(right) })
        if (order === 'desc') groups[cursor].entries.reverse()
      }
      return groups
    }

    function recapItemKey(item) {
      if (item.kind === 'progress') return 'p:' + item.seq + ':' + item.turn + ':' + (item.anchor || 0) + ':' + item.bucket
      if (item.kind === 'advisor') return 'a:' + item.seq + ':' + item.turn + ':' + item.step
      return 's:' + item.seq
    }

    /**
     * 「审阅」条目里同一轮连续给出完全相同的建议时，只留最新一条并在行上标 ×N；
     * 不同建议会断开，进度/摘要等非审阅条目不影响审阅的连续性（也不被删掉）。
     * 调用方按轮分组，所以不会跨轮合并。返回的是显示顺序的新数组，代表条目上带
     * `foldCount` / `foldFirstStep` / `foldLastStep`；原始记录仍在 Host 和详情里。
     */
    function foldReviewAdvice(entries) {
      var list = Array.isArray(entries) ? entries : []
      // 每次重算先清掉旧的折标记：筛选/排序切换后，同一条可能不再是“最新”。
      for (var resetIndex = 0; resetIndex < list.length; resetIndex += 1) {
        var resetItem = list[resetIndex]
        if (!resetItem || resetItem.kind !== 'advisor') continue
        delete resetItem.foldCount
        delete resetItem.foldFirstStep
        delete resetItem.foldLastStep
      }
      var groups = []
      var current = null
      for (var index = 0; index < list.length; index += 1) {
        var item = list[index]
        if (!item || item.kind !== 'advisor') continue
        var text = typeof item.summary === 'string' ? item.summary.trim() : ''
        if (text === '') { current = null; continue }
        if (current !== null && current.text === text) {
          current.items.push(item)
        } else {
          current = { text: text, items: [item] }
          groups.push(current)
        }
      }
      var drop = {}
      for (var groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
        var group = groups[groupIndex]
        if (group.items.length < 2) continue
        var latest = group.items[0]
        var firstStep = group.items[0].step || 0
        var lastStep = firstStep
        for (var memberIndex = 0; memberIndex < group.items.length; memberIndex += 1) {
          var member = group.items[memberIndex]
          var at = typeof member.at === 'number' ? member.at : 0
          var latestAt = typeof latest.at === 'number' ? latest.at : 0
          if (at > latestAt || (at === latestAt && (member.step || 0) > (latest.step || 0))) latest = member
          var step = member.step || 0
          if (firstStep === 0 || (step > 0 && step < firstStep)) firstStep = step
          if (step > lastStep) lastStep = step
        }
        latest.foldCount = group.items.length
        latest.foldFirstStep = firstStep
        latest.foldLastStep = lastStep
        for (var dropIndex = 0; dropIndex < group.items.length; dropIndex += 1) {
          if (group.items[dropIndex] !== latest) drop[recapItemKey(group.items[dropIndex])] = true
        }
      }
      return list.filter(function (item) { return drop[recapItemKey(item)] !== true })
    }

    function recapGroupTime(group, t) {
      var last = formatRecapTime(group.lastAt)
      if (last === '') return ''
      // 组里混着后台任务时，跨度是任务运行时长而不是这一轮本身的时长，别混用同一个说法。
      if (group.isJob === true) {
        var jobElapsed = 0
        for (var index = 0; index < group.entries.length; index += 1) {
          var item = group.entries[index]
          if (item.kind !== 'progress' || typeof item.jobId !== 'string' || item.jobId === '') continue
          if (typeof item.elapsedMs === 'number' && item.elapsedMs > jobElapsed) jobElapsed = item.elapsedMs
        }
        if (jobElapsed > 0) {
          var jobDuration = formatDuration(jobElapsed, t)
          return trf(t, 'panel.recapGroupJobTime', { time: last, duration: jobDuration }, last + ' · 任务已运行 ' + jobDuration)
        }
      }
      var span = group.lastAt - group.firstAt
      if (!(span > 0)) return last
      return trf(t, 'panel.recapGroupSpan', { time: last, duration: formatDuration(span, t) }, last + ' · 用时 ' + formatDuration(span, t))
    }

    /** 类型筛选的合法值；默认只看摘要和进度。 */
    var RECAP_KINDS = ['summary', 'progress', 'pending', 'review']

    /** 把外部传入的筛选值规整成 kinds 数组：只认合法值，空数组退回默认。 */
    function normalizeKinds(value) {
      var list = Array.isArray(value) ? value : (typeof value === 'string' && value !== '' ? [value] : [])
      var kinds = list.filter(function (item) { return RECAP_KINDS.indexOf(item) !== -1 })
      return kinds.length === 0 ? ['summary', 'progress'] : kinds
    }

    /** 空列表提示只承诺当前开关真的会产出什么，避免关掉功能后还提示「聊一轮就会出现」。 */
    function recapEmptyText(summaryEnabled, progressEnabled, t) {
      if (!summaryEnabled && !progressEnabled) return tr(t, 'panel.recapEmptyOff', '语义摘要和实时进度都已关闭；在插件设置里打开一个后才会记录')
      if (summaryEnabled && !progressEnabled) return tr(t, 'panel.recapEmptySummary', '还没有摘要；聊过一轮后会出现')
      if (!summaryEnabled && progressEnabled) return tr(t, 'panel.recapEmptyProgress', '还没有进度记录；一轮跑久了还没给你回复时会出现')
      return tr(t, 'panel.recapEmpty', '还没有生成过摘要或进度记录；聊过一轮，或一轮跑久了还没回复时就会出现')
    }

    /** 「待跟进」筛选按轮次计数，和按条计数的摘要 / 进度分开标注单位。 */
    function pendingCountLabel(count, t) {
      if (count === 1) return trf(t, 'panel.recapPendingCountOne', { count: count }, count + ' 轮')
      return trf(t, 'panel.recapPendingCount', { count: count }, count + ' 轮')
    }

    function latestRecordedTurn(entries) {
      var list = Array.isArray(entries) ? entries : []
      for (var index = list.length - 1; index >= 0; index -= 1) {
        var event = eventOf(list[index])
        if (event && event.type === 'turn/start') return eventTurn(event)
      }
      return 0
    }

    /**
     * 当前会话的最新轮次，用来判断「待跟进」是否真的属于最后这一轮。
     * 历史里最大的 turn 可能落后于刚结束、但摘要没写进历史的一轮，不能只看历史。
     */
    function useCurrentTurn(readFeed, sessionId) {
      var [turn, setTurn] = useState(0)
      useEffect(function () {
        if (!sessionId || typeof readFeed !== 'function') {
          setTurn(0)
          return undefined
        }
        var feed = null
        try {
          feed = readFeed(sessionId)
        } catch (error) {
          feed = null
        }
        if (!feed) {
          setTurn(0)
          return undefined
        }
        function update() {
          try {
            var snapshot = feed.getSnapshot()
            setTurn(latestRecordedTurn(snapshot && Array.isArray(snapshot.entries) ? snapshot.entries : []))
          } catch (error) {
            // 会话关闭时静默。
          }
        }
        update()
        return feed.subscribe(update)
      }, [sessionId, readFeed])
      return turn
    }

    /**
     * 会话回顾：摘要和进度快照按轮次分组，组可折叠；支持最新在前 / 最早在前。
     * 只读本地记录，不重新生成；打开期间每 30 秒静默刷新一次。
     */
    function RecapHistorySection(props) {
      var sessionId = props.sessionId
      var t = props.t
      var initialFilter = props.initialFilter
      var initialFilterRevision = props.initialFilterRevision
      var initialOrder = props.initialOrder
      var running = props.running === true
      var summaryEnabled = props.summaryEnabled !== false
      var progressEnabled = props.progressEnabled !== false
      var currentTurn = typeof props.currentTurn === 'number' ? props.currentTurn : 0
      var configuredPendingTurns = Number(props.pendingTurns)
      var pendingTurns = Number.isFinite(configuredPendingTurns) ? Math.max(1, Math.min(20, Math.round(configuredPendingTurns))) : 3
      var jumpTurn = typeof props.jumpTurn === 'number' && props.jumpTurn > 0 ? props.jumpTurn : 0
      var jumpRevision = typeof props.jumpRevision === 'number' ? props.jumpRevision : 0
      var [state, setState] = useState({ status: 'loading', items: [] })
      var [kinds, setKinds] = useState(normalizeKinds(initialFilter))
      var [order, setOrder] = useState(initialOrder === 'asc' ? 'asc' : 'desc')
      var [openKey, setOpenKey] = useState(null)
      var [openTurn, setOpenTurn] = useState(undefined)
      var controllerRef = useRef(null)
      var pendingRef = useRef(false)
      var rootRef = useRef(null)
      var scrolledJumpRef = useRef(0)

      function load(silent) {
        if (!sessionId) {
          if (!silent) setState({ status: 'empty', items: [] })
          return
        }
        // 自动轮询不打断正在进行的手动加载，避免把 loading 状态卡住。
        if (silent && pendingRef.current) return
        if (controllerRef.current) controllerRef.current.abort()
        var controller = new AbortController()
        controllerRef.current = controller
        pendingRef.current = true
        if (!silent) setState({ status: 'loading', items: [] })
        requestRecapHistory(sessionId, controller.signal).then(function (result) {
          pendingRef.current = false
          if (controller.signal.aborted) return
          if (result.error) {
            if (!silent) setState({ status: 'error', items: [], code: result.code || '' })
            return
          }
          var items = result.items || []
          setState({ status: items.length === 0 ? 'empty' : 'ready', items: items })
        }).catch(function () {
          pendingRef.current = false
          if (!controller.signal.aborted && !silent) setState({ status: 'error', items: [] })
        })
      }

      useEffect(function () {
        load(false)
        var timer = setInterval(function () { load(true) }, 30000)
        return function () {
          clearInterval(timer)
          if (controllerRef.current) controllerRef.current.abort()
        }
      }, [sessionId])

      useEffect(function () {
        // 父级传的是 kinds 数组（'summary'/'progress'/'pending'/'review'），
        // 也可能传单个字符串；两种都规整。之前只认字符串，数组永远被跳过，
        // 从行上「›」跳进来时面板还停在旧筛选，目标轮直接被隐藏。
        if (initialFilter === undefined || initialFilter === null) return
        setKinds(normalizeKinds(initialFilter))
        setOpenKey(null)
      }, [initialFilter, initialFilterRevision])

      // 跳转时重读一次：行上刚拿到的摘要/进度可能比 30 秒轮询更新，面板不重读
      // 就会出现「上面有、面板没有」。摘要由 Host 异步生成，再补两次。
      useEffect(function () {
        if (!sessionId || jumpTurn === 0) return undefined
        load(true)
        var later = setTimeout(function () { load(true) }, 1500)
        var latest = setTimeout(function () { load(true) }, 5000)
        var last = setTimeout(function () { load(true) }, 12000)
        return function () {
          clearTimeout(later)
          clearTimeout(latest)
          clearTimeout(last)
        }
      }, [jumpTurn, jumpRevision, sessionId])

      // 轮次结束时刷新一次：上一轮的摘要可能刚写入历史，30 秒轮询太慢。
      // 摘要生成有模型延迟，3 秒后再补一次，尽量不让「主对话有、面板没有」停留在界面上。
      useEffect(function () {
        if (!sessionId || running) return undefined
        load(true)
        var timer = setTimeout(function () { load(true) }, 3000)
        return function () { clearTimeout(timer) }
      }, [running, sessionId])

      useEffect(function () {
        setOpenTurn(undefined)
        setOpenKey(null)
      }, [sessionId])

      // 展开目标轮次；数据还没回来时先把展开键记下，列表刷新后会落到这一组。
      useEffect(function () {
        if (jumpTurn === 0) return
        setOpenTurn('t:' + jumpTurn)
      }, [jumpTurn, jumpRevision])

      // 目标组画出来后再滚过去；用 nearest，别把整页顶到最上面。
      // 只滚一次：30 秒静默刷新也会换 state.items，不能每次刷新都把读者拽回来。
      useEffect(function () {
        if (jumpTurn === 0 || state.status === 'loading') return undefined
        if (scrolledJumpRef.current === jumpRevision) return undefined
        var timer = setTimeout(function () {
          var root = rootRef.current
          if (!root || typeof root.querySelector !== 'function') return
          var node = root.querySelector('[data-wdx-turn="' + jumpTurn + '"]')
          if (!node || typeof node.scrollIntoView !== 'function') return
          node.scrollIntoView({ block: 'nearest' })
          scrolledJumpRef.current = jumpRevision
        }, 60)
        return function () { clearTimeout(timer) }
      }, [jumpTurn, jumpRevision, state.status, state.items])

      var items = state.items
      var groups = groupRecapEntries(items, order)
      var showPending = kinds.indexOf('pending') !== -1
      // 「待跟进」是轮次级筛选：只勾它时，组内的摘要/进度都要留下，否则
      // pendingCount 明明大于 0，列表却因为行类型全被滤掉而显示「没有待跟进」。
      var onlyPending = showPending
        && kinds.indexOf('summary') === -1
        && kinds.indexOf('progress') === -1
        && kinds.indexOf('review') === -1
      function showKinds(item) {
        // 「只看待跟进」时别把未勾选的审阅条目也带进来：审阅默认不打扰，
        // 组头/计数里出现它而 pill 没亮，筛选语义就自相矛盾了。
        if (onlyPending) return item.kind !== 'advisor'
        if (item.kind === 'progress') return kinds.indexOf('progress') !== -1
        if (item.kind === 'advisor') return kinds.indexOf('review') !== -1
        return kinds.indexOf('summary') !== -1
      }
      var summaryCount = 0
      var progressCount = 0
      var reviewCount = 0
      for (var index = 0; index < items.length; index += 1) {
        if (items[index].kind === 'progress') progressCount += 1
        else if (items[index].kind === 'advisor') reviewCount += 1
        else summaryCount += 1
      }

      function groupPending(group) {
        if (group.isJob === true) return false
        if (currentTurn === 0 || typeof group.turn !== 'number') return false
        // 正在跑的这一轮还没结束，不标；已经结束的上一轮即使会话在跑也保留标记。
        if (running && group.turn >= currentTurn) return false
        if (group.turn < currentTurn - pendingTurns + 1 || group.turn > currentTurn) return false
        for (var pendingIndex = 0; pendingIndex < group.entries.length; pendingIndex += 1) {
          var entry = group.entries[pendingIndex]
          if (entry.kind === 'progress' || entry.kind === 'advisor') continue
          if (entry.kind === 'question') return true
          if (typeof entry.question === 'string' && entry.question !== '') return true
          if (typeof entry.assistant === 'string' && RECAP_NEXT_STEP_RE.test(entry.assistant.trim())) return true
          if (typeof entry.summary === 'string' && RECAP_NEXT_STEP_RE.test(entry.summary.trim())) return true
        }
        return false
      }

      var pendingCount = 0
      for (var pendingIndex = 0; pendingIndex < groups.length; pendingIndex += 1) {
        if (groupPending(groups[pendingIndex])) pendingCount += 1
      }

      var visibleGroups = []
      var visibleCount = 0
      for (var groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
        var group = groups[groupIndex]
        var pending = groupPending(group)
        // 「待跟进」是轮次级标记：勾上它时只留被标记的轮次，再按类型过滤组内条目。
        if (showPending && !pending) continue
        var entries = group.entries.filter(function (item) { return showKinds(item) })
        if (entries.length === 0) continue
        var rawEntryCount = entries.length
        var shownProgress = 0
        var shownSummary = 0
        var shownReview = 0
        for (var entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
          if (entries[entryIndex].kind === 'progress') shownProgress += 1
          else if (entries[entryIndex].kind === 'advisor') shownReview += 1
          else shownSummary += 1
        }
        // 连续同一条建议只占一行（×N）；计数仍按原始条目，筛选 pill 的数字不会缩水。
        entries = foldReviewAdvice(entries)
        visibleGroups.push({
          key: group.key,
          turn: group.turn,
          firstAt: group.firstAt,
          lastAt: group.lastAt,
          entries: entries,
          shownProgress: shownProgress,
          shownSummary: shownSummary,
          shownReview: shownReview,
          pending: pending,
        })
        visibleCount += rawEntryCount
      }

      var newestKey = ''
      var newestAt = -1
      for (var newestIndex = 0; newestIndex < visibleGroups.length; newestIndex += 1) {
        // 「更早的记录」不参与默认展开，优先展开最新的真实轮次。
        if (visibleGroups[newestIndex].turn === null) continue
        if ((visibleGroups[newestIndex].lastAt || 0) >= newestAt) {
          newestAt = visibleGroups[newestIndex].lastAt || 0
          newestKey = visibleGroups[newestIndex].key
        }
      }
      if (newestKey === '') {
        for (var fallbackIndex = 0; fallbackIndex < visibleGroups.length; fallbackIndex += 1) {
          if ((visibleGroups[fallbackIndex].lastAt || 0) >= newestAt) {
            newestAt = visibleGroups[fallbackIndex].lastAt || 0
            newestKey = visibleGroups[fallbackIndex].key
          }
        }
      }
      var expandedKey = openTurn === undefined ? newestKey : openTurn

      // 多选：点一下开关这一类；至少留一类，全部关掉没有意义。
      function toggleKind(id) {
        var next = kinds.indexOf(id) === -1 ? kinds.concat([id]) : kinds.filter(function (item) { return item !== id })
        if (next.length === 0) return
        setKinds(next)
        setOpenKey(null)
        setOpenTurn(undefined)
        if (typeof props.onFilterChange === 'function') props.onFilterChange(next)
      }

      function chooseOrder(id) {
        setOrder(id)
        if (typeof props.onOrderChange === 'function') props.onOrderChange(id)
      }

      function pill(id, label, active, onClick, countValue, countText) {
        return h('button', {
          key: id,
          type: 'button',
          className: 'wdxp-filter' + (active ? ' wdxp-filterActive' : ''),
          'aria-pressed': active,
          onClick: onClick,
        }, [
          h('span', { key: 'label' }, label),
          typeof countValue === 'number' && countValue > 0
            ? h('span', { key: 'count', className: 'wdxp-filterCount' }, countText !== undefined ? countText : String(countValue))
            : null,
        ])
      }

      function toggleGroup(key) {
        setOpenTurn(expandedKey === key ? null : key)
      }

      function progressDetail(item) {
        var elapsed = formatDuration(item.elapsedMs, t)
        var silence = formatDuration(item.silenceMs, t)
        var interval = progressIntervalText(item, t)
        return h('div', { key: 'detail', className: 'wdxh-detail' }, [
          typeof item.turn === 'number' ? h('p', { key: 'turn', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.turnLabel', '轮次')),
            trf(t, 'progress.turn', { turn: item.turn }, '第 ' + item.turn + ' 轮'),
          ]) : null,
          interval !== '' ? h('p', { key: 'interval', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.intervalLabel', '时间窗')),
            interval,
          ]) : null,
          h('p', { key: 'elapsed', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.elapsedLabel', '总耗时')),
            elapsed,
          ]),
          item.silenceMs > 0 ? h('p', { key: 'silence', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.quietLabel', '未回复')),
            silence,
          ]) : null,
          typeof item.steps === 'number' && item.steps > 0 ? h('p', { key: 'steps', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.stepsLabel', '步数')),
            String(item.steps),
          ]) : null,
          item.activity ? h('p', { key: 'activity', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.actions', '本段动作')),
            item.activity,
          ]) : null,
          // 页面不在前台时 Host 补的那条：句子是本地写的，不是模型摘要，展开时说明来源。
          item.host === true ? h('p', { key: 'host', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'progress.hostLabel', '来源')),
            tr(t, 'progress.hostSource', 'Host 补记（页面不在时）'),
          ]) : null,
        ])
      }

      function recapDetail(item) {
        return h('div', { key: 'detail', className: 'wdxh-detail' }, [
          item.user !== '' ? h('p', { key: 'q', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapRequest', '要求')),
            item.user,
          ]) : null,
          item.assistant !== '' ? h('p', { key: 'a', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapReply', '回复')),
            item.assistant,
          ]) : null,
          item.question !== '' ? h('p', { key: 'ask', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapQuestion', '待回答')),
            item.question,
          ]) : null,
        ])
      }

      function advisorDetail(item) {
        var model = typeof item.modelName === 'string' && item.modelName !== ''
          ? item.modelName
          : (typeof item.model === 'string' ? item.model : '')
        var steps = typeof item.steps === 'number' && item.steps > 0 ? String(item.steps) : ''
        var duration = typeof item.durationMs === 'number' && item.durationMs > 0
          ? formatDuration(item.durationMs, t)
          : ''
        var summary = typeof item.summary === 'string' ? item.summary.trim() : ''
        var lines = typeof item.summary === 'string' ? item.summary.split('\n').length : 0
        var repeatCount = typeof item.foldCount === 'number' ? item.foldCount : 0
        var firstStep = typeof item.foldFirstStep === 'number' ? item.foldFirstStep : 0
        var lastStep = typeof item.foldLastStep === 'number' ? item.foldLastStep : 0
        return h('div', { key: 'detail', className: 'wdxh-detail' }, [
          repeatCount > 1
            ? h('p', { key: 'repeat', className: 'wdxh-line' }, [
                h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapReviewRepeat', '重复')),
                trf(t, 'panel.recapReviewRepeatDetail', { count: repeatCount, first: firstStep, last: lastStep }, repeatCount + ' 次 · 第 ' + firstStep + '–' + lastStep + ' 步'),
              ])
            : null,
          // 行内折叠成一行后，展开时行里就是全文；这里只补行数和元信息。
          lines > 1 ? h('p', { key: 'lines', className: 'wdxh-line wdxh-adviceMeta' },
            trf(t, 'panel.recapReviewLines', { count: lines }, '共 ' + lines + ' 行')) : null,
          model !== '' ? h('p', { key: 'model', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapReviewModel', '顾问模型')),
            model,
          ]) : null,
          steps !== '' ? h('p', { key: 'steps', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapReviewSteps', '距上次审阅')),
            trf(t, 'progress.stepsCount', { count: steps }, steps + ' 步'),
          ]) : null,
          duration !== '' ? h('p', { key: 'duration', className: 'wdxh-line' }, [
            h('span', { key: 'label', className: 'wdxh-label' }, tr(t, 'panel.recapReviewDuration', '用时')),
            duration,
          ]) : null,
        ])
      }

      function entryRow(item) {
        var key = recapItemKey(item)
        var open = openKey === key
        var isProgress = item.kind === 'progress'
        var isAdvisor = item.kind === 'advisor'
        var interval = isProgress ? progressIntervalText(item, t, 'short') : ''
        return h('li', { key: key, className: 'wdxp-item' }, [
          h('button', {
            key: 'row',
            type: 'button',
            className: 'wdxp-row wdxh-row',
            title: item.summary,
            'aria-expanded': open,
            onClick: function () { setOpenKey(open ? null : key) },
          }, [
            h('span', { key: 'kind', className: 'wdxh-kind' }, [
              h('span', {
                key: 'dot',
                className: 'wdxh-kindDot',
                'data-kind': isProgress ? 'progress' : (isAdvisor ? 'advisor' : (item.degraded === true ? 'local' : 'summary')),
                'aria-hidden': 'true',
              }),
              h('span', { key: 'label' }, isProgress
                ? tr(t, 'panel.recapTagProgress', '进度')
                : (isAdvisor
                    ? tr(t, 'panel.recapTagReview', '审阅')
                    : (item.degraded === true
                        ? tr(t, 'panel.recapTagLocal', '本地摘要')
                        : tr(t, 'panel.recapTagSummary', '摘要')))),
            ]),
            // 审阅建议可能很长（最多 200 词）：未展开时行内只折叠显示首行，
            // 点行展开后这一行就是全文，避免一屏被一条建议占满。
            h('span', {
              key: 'text',
              className: isAdvisor && !open ? 'wdxp-rowText wdxp-rowTextClamp' : 'wdxp-rowText',
            }, item.summary),
            h('span', { key: 'meta', className: 'wdxp-rowMetaCol' }, [
              isAdvisor && typeof item.foldCount === 'number' && item.foldCount > 1
                ? h('span', { key: 'fold', className: 'wdxh-repeat' }, '×' + item.foldCount)
                : null,
              h('span', { key: 'time', className: 'wdxp-rowMeta' }, formatRecapTime(item.at)),
              interval !== '' ? h('span', { key: 'interval', className: 'wdxp-rowInterval' }, interval) : null,
            ]),
          ]),
          open ? (isProgress ? progressDetail(item) : (isAdvisor ? advisorDetail(item) : recapDetail(item))) : null,
        ])
      }

      function groupBlock(group) {
        var expanded = expandedKey === group.key
        var title = group.isJob === true
          ? (group.jobName !== ''
              ? trf(t, 'panel.recapJobGroup', { name: group.jobName }, '后台任务 · ' + group.jobName)
              : tr(t, 'panel.recapJobGroupGeneric', '后台任务'))
          : (group.turn === null
              ? tr(t, 'panel.recapUnknownTurn', '更早的记录')
              : trf(t, 'progress.turn', { turn: group.turn }, '第 ' + group.turn + ' 轮'))
        var time = recapGroupTime(group, t)
        return h('li', {
          key: group.key,
          className: 'wdxp-group',
          // 只给轮次组打标记：后台任务组也带轮次号，跳转时别滚错。
          'data-wdx-turn': group.isJob === true || typeof group.turn !== 'number' ? undefined : String(group.turn),
        }, [
          h('button', {
            key: 'head',
            type: 'button',
            className: 'wdxp-groupHead',
            'aria-expanded': expanded,
            onClick: function () { toggleGroup(group.key) },
          }, [
            h('span', { key: 'title', className: 'wdxp-groupTitle' }, title),
            group.shownProgress > 0
              ? h('span', { key: 'progress', className: 'wdxp-groupCount' }, trf(t, 'panel.recapGroupProgress', { count: group.shownProgress }, '进度 ' + group.shownProgress))
              : null,
            group.shownSummary > 0
              ? h('span', { key: 'summary', className: 'wdxp-groupCount' }, trf(t, 'panel.recapGroupSummary', { count: group.shownSummary }, '摘要 ' + group.shownSummary))
              : null,
            group.shownReview > 0
              ? h('span', { key: 'review', className: 'wdxp-groupCount' }, trf(t, 'panel.recapGroupReview', { count: group.shownReview }, '审阅 ' + group.shownReview))
              : null,
            group.pending
              ? h('span', {
                  key: 'pending',
                  className: 'wdxp-groupPending',
                  title: tr(t, 'panel.recapPendingHint', '这一轮结束时留下了问题或下一步'),
                }, [
                  h('span', { key: 'dot', className: 'wdxp-statusDot', 'aria-hidden': 'true' }),
                  h('span', { key: 'label' }, tr(t, 'panel.recapPending', '待跟进')),
                ])
              : null,
            time !== '' ? h('span', { key: 'time', className: 'wdxp-groupTime' }, time) : null,
            h('span', { key: 'caret', className: 'wdxp-groupCaret', 'aria-hidden': 'true' }, expanded ? '▾' : '▸'),
          ]),
          expanded
            ? h('div', { key: 'body', className: 'wdxp-groupBody' },
                h('ul', { className: 'wdxp-list wdxp-groupList' }, group.entries.map(entryRow)))
            : null,
        ])
      }

      var body
      if (state.status === 'loading') {
        body = h('div', { key: 'skeleton', className: 'wdxp-skeleton' }, [
          h('div', { key: 'a', className: 'wdxp-skeletonRow' }),
          h('div', { key: 'b', className: 'wdxp-skeletonRow' }),
        ])
      } else if (state.status === 'error') {
        body = h('div', { key: 'error', className: 'wdxp-rows' }, [
          h('p', { key: 'message', className: 'wdxp-note' },
            state.code === 'route-missing'
              ? tr(t, 'panel.recapRouteMissing', '回顾历史路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH')
              : tr(t, 'panel.recapError', '回顾历史读取失败')),
          state.code === 'route-missing'
            ? null
            : h('button', {
                key: 'retry',
                type: 'button',
                className: 'wdxp-link',
                onClick: function () { load(false) },
              }, tr(t, 'panel.recapRetry', '重试')),
        ])
      } else if (state.status === 'empty') {
        body = h('p', { key: 'empty', className: 'wdxp-note' }, sessionId
          ? recapEmptyText(summaryEnabled, progressEnabled, t)
          : tr(t, 'panel.recapNoSession', '先打开一个会话'))
      } else {
        var list = visibleGroups.length === 0
          ? h('p', { key: 'filterEmpty', className: 'wdxp-note' }, showPending
              ? (!summaryEnabled
                  ? tr(t, 'panel.recapPendingNoSummary', '语义摘要已关闭；待跟进标记来自摘要记录，打开摘要后才会出现')
                  : (running
                      ? tr(t, 'panel.recapPendingRunning', '正在跑的这轮不标待跟进；已结束的轮次仍会保留')
                      : tr(t, 'panel.recapPendingEmpty', '目前没有待跟进的轮次')))
              : (kinds.length === 1 && kinds[0] === 'review'
                  ? tr(t, 'panel.recapReviewEmpty', '这个筛选下还没有审阅记录')
                  : tr(t, 'panel.recapFilterEmpty', '这个筛选下还没有记录')))
          : h('ul', { key: 'groups', className: 'wdxp-groups' }, visibleGroups.map(groupBlock))
        body = h('div', { key: 'rows', className: 'wdxp-rows' }, [
          h('div', { key: 'toolbar', className: 'wdxh-toolbar' }, [
            h('span', { key: 'count', className: 'wdxh-count' },
              trf(t, 'panel.recapCount', { count: visibleCount }, '共 ' + visibleCount + ' 条')),
            h('div', { key: 'filters', className: 'wdxp-filters' }, [
              pill('summary', tr(t, 'panel.recapFilterSummary', '摘要'), kinds.indexOf('summary') !== -1, function () { toggleKind('summary') }, summaryCount),
              pill('progress', tr(t, 'panel.recapFilterProgress', '进度'), kinds.indexOf('progress') !== -1, function () { toggleKind('progress') }, progressCount),
              pill('pending', tr(t, 'panel.recapFilterPending', '待跟进'), kinds.indexOf('pending') !== -1, function () { toggleKind('pending') }, pendingCount, pendingCountLabel(pendingCount, t)),
              pill('review', tr(t, 'panel.recapFilterReview', '审阅'), kinds.indexOf('review') !== -1, function () { toggleKind('review') }, reviewCount),
            ]),
            h('div', { key: 'order', className: 'wdxp-filters' }, [
              pill('desc', tr(t, 'panel.recapOrderDesc', '最新在前'), order === 'desc', function () { chooseOrder('desc') }),
              pill('asc', tr(t, 'panel.recapOrderAsc', '最早在前'), order === 'asc', function () { chooseOrder('asc') }),
            ]),
            h('button', {
              key: 'refresh',
              type: 'button',
              className: 'wdxh-refresh',
              title: tr(t, 'panel.refresh', '刷新'),
              'aria-label': tr(t, 'panel.refresh', '刷新'),
              onClick: function () { load(false) },
            }, h('svg', {
              key: 'icon',
              viewBox: '0 0 16 16',
              width: 14,
              height: 14,
              fill: 'none',
              'aria-hidden': 'true',
              focusable: 'false',
            }, h('path', {
              key: 'path',
              // 刷新弧 + 箭头：2×2 格子里的圆环开口朝右上，箭头指回弧的起点。
              d: 'M13.2 8a5.2 5.2 0 1 1-1.6-3.75M11.6 1.9v2.6h2.6',
              stroke: 'currentColor',
              strokeWidth: 1.4,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }))),
          ]),
          list,
        ])
      }

      return h('div', { className: 'wdxp-body', ref: rootRef }, body)
    }

    /**
     * 右侧面板里的「旁问」区。
     *
     * 问题直接走 Host 的 `/api/wdx-relief/btw`，不经过命令、不写会话；
     * 回答只保存在这个组件的内存里，面板关闭或切换会话就消失。
     */
    function BtwSection(props) {
      var sessionId = props.sessionId
      var modelDirectories = props.modelDirectories
      var t = props.t
      var [draft, setDraft] = useState('')
      var [items, setItems] = useState([])
      var [asking, setAsking] = useState(false)
      var [override, setOverride] = useState(null)
      var [compactModel, setCompactModel] = useState(false)
      var askingRef = useRef(false)
      var controllerRef = useRef(null)
      var toolbarRef = useRef(null)
      var measureRef = useRef(null)
      var modelDir = useModelDirectory(modelDirectories, sessionId)
      var modelState = modelDir.state
      var modelItems = modelMenuItems(modelState)
      var selection = override || (modelState && modelState.current) || null
      var selectionName = modelNameOf(modelState, selection)
      var modelDisplay = selectionName
        || (modelState && modelState.status === 'loading' ? tr(t, 'btw.modelLoading', '加载模型…') : tr(t, 'btw.model', '模型'))

      useEffect(function () {
        setDraft('')
        setItems([])
        setAsking(false)
        setOverride(null)
        askingRef.current = false
        if (controllerRef.current) controllerRef.current.abort()
        return function () {
          if (controllerRef.current) controllerRef.current.abort()
          askingRef.current = false
        }
      }, [sessionId])

      useLayoutEffect(function () {
        function measure() {
          var toolbar = toolbarRef.current
          var measuring = measureRef.current
          if (!toolbar || !measuring) return
          // 发送键 + 两侧间距 + 数据图标 + 箭头 + 内边距，给模型名留出剩余宽度。
          var reserved = 32 + 6 * 2 + 16 + 4 + 16 + 4 + 10 + 8
          var available = Math.min(Math.max(0, toolbar.clientWidth - reserved), 260)
          var nameWidth = measuring.scrollWidth
          setCompactModel(nameWidth > Math.max(0, available - 4))
        }
        measure()
        var toolbar = toolbarRef.current
        var observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
        if (observer && toolbar) observer.observe(toolbar)
        window.addEventListener('resize', measure)
        return function () {
          if (observer) observer.disconnect()
          window.removeEventListener('resize', measure)
        }
      }, [modelDisplay, sessionId])

      function updateItem(id, patch) {
        setItems(function (prev) {
          return prev.map(function (item) {
            if (item.id !== id) return item
            var next = { ...item }
            Object.keys(patch).forEach(function (name) { next[name] = patch[name] })
            return next
          })
        })
      }

      function ask() {
        var question = draft.trim()
        if (!sessionId || question === '' || asking || askingRef.current) return
        var id = String(Date.now()) + '-' + Math.random().toString(36).slice(2)
        setItems(function (prev) {
          return [{ id: id, question: question, status: 'loading', answer: '', error: '' }].concat(prev).slice(0, 10)
        })
        setDraft('')
        askingRef.current = true
        setAsking(true)
        if (controllerRef.current) controllerRef.current.abort()
        var controller = new AbortController()
        controllerRef.current = controller
        requestBtw(sessionId, question, override, controller.signal, t).then(function (result) {
          if (controller.signal.aborted) return
          askingRef.current = false
          setAsking(false)
          if (result.error) {
            var message = result.code === 'route-missing'
              ? tr(t, 'btw.routeMissing', '旁问路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH。')
              : result.message || tr(t, 'btw.error', '旁问失败')
            updateItem(id, { status: 'error', error: message })
          } else {
            updateItem(id, { status: 'done', answer: result.answer })
          }
        }).catch(function (error) {
          if (controller.signal.aborted) return
          askingRef.current = false
          setAsking(false)
          updateItem(id, { status: 'error', error: String((error && error.message) || error) })
        })
      }

      function stop() {
        if (controllerRef.current) controllerRef.current.abort()
        askingRef.current = false
        setAsking(false)
        setItems(function (prev) {
          return prev.map(function (item) {
            return item.status === 'loading'
              ? { ...item, status: 'cancelled', error: tr(t, 'btw.cancelled', '已取消') }
              : item
          })
        })
      }

      function clear() {
        if (asking) return
        setItems([])
      }

      function onKeyDown(event) {
        if (event.isComposing || event.keyCode === 229) return
        if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey) || event.shiftKey) return
        event.preventDefault()
        ask()
      }

      function chooseModel(id) {
        if (id === '') {
          setOverride(null)
          return
        }
        for (var index = 0; index < modelItems.length; index += 1) {
          if (modelItems[index].id === id) {
            setOverride({ provider: modelItems[index].provider, model: modelItems[index].model })
            break
          }
        }
      }

      var modelControl = h('div', {
        key: 'model',
        className: 'wdxa-modelWrap',
        style: modelItems.length === 0 ? { opacity: 0.55 } : undefined,
      }, [
        DATA_ICON ? h(DATA_ICON, { key: 'icon', size: 16, className: 'wdxa-modelIcon' }) : null,
        compactModel
          ? null
          : h('span', { key: 'name', className: 'wdxa-modelName', 'aria-hidden': true }, modelDisplay),
        h('span', {
          key: 'measure',
          ref: measureRef,
          className: 'wdxa-modelMeasure',
          'aria-hidden': true,
        }, modelDisplay),
        CHEVRON ? h(CHEVRON, { key: 'chevron', className: 'wdxa-modelChevron' }) : null,
        h('select', {
          key: 'select',
          className: 'wdxa-modelSelect',
          title: tr(t, 'btw.modelHint', '旁问使用的模型，不改变主会话'),
          'aria-label': tr(t, 'btw.modelHint', '旁问使用的模型，不改变主会话') + ': ' + modelDisplay,
          value: selection ? selection.provider + '/' + selection.model : '',
          disabled: modelItems.length === 0,
          onChange: function (event) { chooseModel(event.target.value) },
        }, [
          h('option', { key: 'none', value: '' }, tr(t, 'btw.model', '模型')),
          ...(modelState && Array.isArray(modelState.groups) ? modelState.groups : []).map(function (group) {
            return h('optgroup', { key: group.id, label: group.name || group.id },
              (group.models || []).map(function (model) {
                return h('option', { key: model.id, value: group.id + '/' + model.id }, model.name || model.id)
              }))
          }),
        ]),
      ])

      var sendIcon = asking
        ? h('svg', { key: 'icon', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, focusable: 'false' },
            h('rect', { x: 4, y: 4, width: 8, height: 8, rx: 1.5, fill: 'currentColor' }))
        : h('svg', { key: 'icon', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, focusable: 'false' },
            h('path', {
              d: 'M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z',
              fill: 'currentColor',
            }))

      var sendButton = h('button', {
        key: 'send',
        type: 'button',
        className: 'wdxa-send',
        'aria-label': asking ? tr(t, 'btw.stop', '停止') : tr(t, 'btw.ask', '问'),
        title: asking ? tr(t, 'btw.stop', '停止') : '⌘/Ctrl + Enter',
        disabled: !asking && (!sessionId || draft.trim() === ''),
        onClick: asking ? stop : ask,
      }, sendIcon)

      var composer = sessionId
        ? h('div', { key: 'composer', className: 'wdxa-composer' }, [
            h('textarea', {
              key: 'input',
              className: 'wdxa-textarea',
              'aria-label': tr(t, 'section.btw', '旁问'),
              value: draft,
              maxLength: 4000,
              rows: 2,
              placeholder: tr(t, 'btw.placeholder', '问点什么…'),
              spellCheck: false,
              onChange: function (event) { setDraft(event.target.value) },
              onKeyDown: onKeyDown,
            }),
            h('div', { key: 'toolbar', ref: toolbarRef, className: 'wdxa-toolbar' }, [
              h('span', { key: 'spacer', className: 'wdxa-spacer' }),
              modelControl,
              sendButton,
            ]),
          ])
        : h('p', { key: 'nosession', className: 'wdxa-note' }, tr(t, 'btw.noSession', '先打开一个会话，才能带着上下文旁问。'))

      var list = items.length > 0
        ? h('div', { key: 'list', className: 'wdxa-list' }, items.map(function (item) {
            var body
            if (item.status === 'loading') {
              body = h('div', { key: 'body', className: 'wdxa-loading' }, tr(t, 'btw.asking', '回答中…'))
            } else if (item.status === 'cancelled') {
              body = h('div', { key: 'body', className: 'wdxa-note' }, item.error || tr(t, 'btw.cancelled', '已取消'))
            } else if (item.status === 'error') {
              body = h('div', { key: 'body', className: 'wdxa-error' }, item.error || tr(t, 'btw.error', '旁问失败'))
            } else {
              body = h('div', { key: 'body', className: 'wdxa-answer' },
                MARKDOWN
                  ? h(MARKDOWN, { text: item.answer })
                  : h('pre', { className: 'wdxa-pre' }, item.answer))
            }
            return h('article', { key: item.id, className: 'wdxa-item' }, [
              h('div', { key: 'q', className: 'wdxa-q' }, item.question),
              body,
            ])
          }))
        : h('p', { key: 'empty', className: 'wdxa-note' }, tr(t, 'btw.empty', '还没有旁问'))

      return h('div', { className: 'wdxa-pane' }, [
        composer,
        list,
        items.length > 0 && !asking
          ? h('div', { key: 'meta', className: 'wdxa-meta' }, [
              h('button', { key: 'clear', type: 'button', className: 'wdxa-clear', onClick: clear }, tr(t, 'btw.clear', '清空')),
            ])
          : null,
      ])
    }

    /**
     * 连续多次「顾问审阅没有意见」在日志里是同样的一行，占地方又没信息。
     * 把同一个 turn 内、中间没有「真建议 / 失败」打断的连续 no-concerns 折成一组：
     * `items` 是最新在前的原始列表；返回 `groups`（每条含按时间正序的 items、
     * 最新一条 `newest`、稳定 key）和需要隐藏的成员 id（`folded`）。
     */
    function foldNoConcerns(items) {
      var list = Array.isArray(items) ? items : []
      var groups = []
      var streak = null
      for (var index = list.length - 1; index >= 0; index -= 1) {
        var item = list[index]
        if (!item || typeof item !== 'object') { streak = null; continue }
        var noConcerns = item.kind === 'advisor' && item.event === 'skip' && item.noConcerns === true
        if (noConcerns === true) {
          if (streak !== null && streak.turn === item.turn) {
            streak.items.push(item)
          } else {
            streak = { turn: item.turn, items: [item] }
            groups.push(streak)
          }
          continue
        }
        // 真正的建议或失败才打断连续；开始/摘要/进度不打断。
        if (item.kind === 'advisor' && (item.event === 'done' || item.event === 'error')) streak = null
      }
      var merged = []
      var folded = []
      for (var groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
        var group = groups[groupIndex]
        if (group.items.length < 2) continue
        group.newest = group.items[group.items.length - 1]
        // 用最老一条的 id 做 key：新审阅加入时展开状态不会丢。
        group.key = 'fold-' + group.items[0].id
        merged.push(group)
        for (var memberIndex = 0; memberIndex < group.items.length - 1; memberIndex += 1) {
          folded.push(group.items[memberIndex].id)
        }
      }
      return { groups: merged, folded: folded }
    }

    /**
     * 右侧面板里的「日志」区：摘要、进度、顾问审阅每次「触发 / 跳过 / 失败」都按时间列出来。
     *
     * 数据来自 Host 的 `/api/wdx-relief/trace`（内存环形缓冲，进程重启即清空）。
     * 顾问状态顺带读 `/api/wdx-relief/advisor`，好把「关了」和「还没到第 N 步」分开。
     */
    function TraceSection(props) {
      var sessionId = props.sessionId
      var t = props.t
      var aliveRef = useRef(true)
      var [state, setState] = useState({ status: 'loading', items: [], error: '', stats: null })
      var [advisorInfo, setAdvisorInfo] = useState(null)
      var [notice, setNotice] = useState('')
      // 折叠的「连续没有意见」组默认收起；key 是最老一条的 id，新审阅加入不会丢掉展开状态。
      var [openGroups, setOpenGroups] = useState({})
      // 输入结构默认收起：只在排查时展开，避免又把右栏占满。
      var [showStructure, setShowStructure] = useState(false)

      /** 一次日志读取；和顾问路由共用同一套 origin 兜底与超时（404 会被识别）。 */
      async function requestTrace(body) {
        return await requestRouteJson(TRACE_PATH, body)
      }

      function failureText(error) {
        if (error && error.code === 'route-missing') {
          return tr(t, 'trace.routeMissing', '日志路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH。')
        }
        var detail = error && error.message ? String(error.message) : String(error)
        return tr(t, 'trace.error', '日志读取失败') + ' · ' + detail
      }

      async function load(silent) {
        if (!sessionId) {
          setState({ status: 'empty', items: [], error: '', stats: null })
          return
        }
        if (!silent) setState(function (previous) { return { status: previous.items.length === 0 ? 'loading' : previous.status, items: previous.items, error: '', stats: previous.stats } })
        var items = []
        var stats = null
        var failure = ''
        try {
          var data = await requestTrace({ sessionId: sessionId, limit: 200 })
          items = Array.isArray(data.items) ? data.items : []
          stats = data.stats !== null && typeof data.stats === 'object' ? data.stats : null
        } catch (error) {
          failure = failureText(error)
        }
        var advisorData = null
        try {
          // 只要状态行（开关/间隔/有没有选模型），不要让 5 秒轮询把模型目录也读一遍。
          advisorData = await requestAdvisor({ action: 'status', sessionId: sessionId })
        } catch (error) {
          advisorData = null
        }
        if (!aliveRef.current) return
        if (advisorData !== null) setAdvisorInfo(advisorData)
        if (failure !== '') {
          setState(function (previous) {
            return { status: previous.items.length === 0 ? 'error' : previous.status, items: previous.items, error: failure, stats: previous.stats }
          })
          return
        }
        setState({ status: items.length === 0 ? 'empty' : 'ready', items: items, error: '', stats: stats })
      }

      useEffect(function () {
        aliveRef.current = true
        setNotice('')
        // 切会话时别让顶部顾问状态保留上一个会话的值；第一次 status 回来后再填。
        setAdvisorInfo(null)
        setState({ status: 'loading', items: [], error: '', stats: null })
        void load(false)
        var timer = setInterval(function () { void load(true) }, 5000)
        return function () {
          aliveRef.current = false
          clearInterval(timer)
        }
      }, [sessionId])

      async function clearLog() {
        if (!sessionId) return
        var removed = 0
        try {
          var data = await requestTrace({ sessionId: sessionId, clear: true })
          removed = typeof data.removed === 'number' ? data.removed : 0
        } catch (error) {
          if (!aliveRef.current) return
          setNotice(failureText(error))
          return
        }
        if (!aliveRef.current) return
        setNotice(trf(t, 'trace.cleared', { count: removed }, '已清空 ' + removed + ' 条记录'))
        setState(function (previous) { return { status: 'empty', items: [], error: '', stats: previous.stats } })
      }

      function clockOf(ms) {
        var date = new Date(typeof ms === 'number' ? ms : 0)
        if (isNaN(date.getTime())) return ''
        function pad(value) { return ('0' + value).slice(-2) }
        return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
      }

      function advisorStatusText() {
        if (advisorInfo === null) return ''
        if (advisorInfo.enabled !== true) return tr(t, 'trace.advisorOff', '顾问：关闭')
        var selected = advisorInfo.selected
        if (!selected || typeof selected.model !== 'string' || selected.model === '') return tr(t, 'trace.advisorNoModel', '顾问：没选模型')
        if (selected.sameAsMain === true) return tr(t, 'trace.advisorSameMain', '顾问：与主模型相同，不会审阅')
        return trf(t, 'trace.advisorOn', { interval: advisorInfo.interval }, '顾问：开 · 每 ' + advisorInfo.interval + ' 步审一次')
      }

      /** token / 字符的统一紧凑显示；title 里保留精确值。 */
      function tokenCount(value) {
        var number = Number(value)
        if (!Number.isFinite(number) || number < 0) return '—'
        if (number >= 1000000) return (number / 1000000).toFixed(1).replace(/\.0$/, '') + 'M'
        if (number >= 1000) return (number / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
        return String(Math.round(number))
      }

      /**
       * 单个模型桶的「用量」：和 Host 的 usage.totalTokens 同口径——
       * 输入 + 输出 + 缓存读 + 缓存写（输入里不含缓存，见 pi-ai 归一化）。
       * 失败调用带的全 0 usage 不算已知用量，返回 0。
       */
      function usageTotalOf(bucket) {
        if (!bucket || typeof bucket !== 'object') return 0
        var known = typeof bucket.usageKnown === 'boolean' ? bucket.usageKnown : bucket.usageCalls > 0
        if (!known) return 0
        function count(value) {
          var number = Number(value)
          return Number.isFinite(number) && number > 0 ? number : 0
        }
        return count(bucket.inputTokens) + count(bucket.outputTokens)
          + count(bucket.cacheReadTokens) + count(bucket.cacheWriteTokens)
      }

      /** 占比文案：小于 0.1% 不显示成 0.0%；四舍五入到 100% 时直接写 100%。 */
      function sharePercent(part, total) {
        if (!(total > 0)) return '0%'
        var percent = Math.max(0, Math.min(100, (part / total) * 100))
        if (percent >= 99.95) return '100%'
        if (percent < 0.1) return '<0.1%'
        return percent.toFixed(1) + '%'
      }

      /** TTFT 统一用秒、保留一位小数（0.9 s / 2.1 s），不混用 ms。 */
      function formatTtft(ms) {
        if (ms === null || ms === undefined || !Number.isFinite(Number(ms))) return '—'
        return (Math.max(0, Number(ms)) / 1000).toFixed(1) + ' s'
      }

      function statCell(key, label, value, exact) {
        // exact 既可以是精确数字（输入/输出），也可以是整段说明（缓存读/写、TTFT）。
        var title = typeof exact === 'number'
          ? String(Math.round(exact))
          : (typeof exact === 'string' && exact !== '' ? exact : undefined)
        return h('span', {
          key: key,
          className: 'wdxl-statCell',
          title: title,
        }, [
          h('span', { key: 'k', className: 'wdxl-statKey' }, label),
          h('span', { key: 'v', className: 'wdxl-statVal' }, value),
        ])
      }

      function statCard(label, stats, key) {
        // 失败调用常带全 0 的 usage chunk；「已知」以 Host 的 usageKnown 为准，
        // 没有这个字段时退回旧判断（usageCalls > 0），兼容旧 Host。
        var known = typeof stats.usageKnown === 'boolean' ? stats.usageKnown : stats.usageCalls > 0
        var model = stats.provider !== '' && stats.model !== ''
          ? stats.provider + '/' + stats.model
          : (stats.model !== '' ? stats.model : '—')
        var calls = trf(t, 'trace.statsCalls', { count: stats.calls }, '调用 ' + stats.calls + ' 次')
          + (stats.errors > 0 ? ' · ' + trf(t, 'trace.statsErrors', { count: stats.errors }, '失败 ' + stats.errors) : '')
        // 这些 provider 只产生缓存读取、不写入；只展示读取，避免「读 / 写」的歧义。
        var cache = known ? tokenCount(stats.cacheReadTokens) : '—'
        var cacheExact = known ? String(stats.cacheReadTokens) : undefined
        var ttft = formatTtft(stats.avgTtftMs)
        var tps = stats.tokensPerSecond !== null && stats.tokensPerSecond !== undefined
          ? stats.tokensPerSecond.toFixed(1)
          : '—'
        var cells = [
          statCell('input', tr(t, 'trace.statsInput', '输入'), known ? tokenCount(stats.inputTokens) : '—', known ? stats.inputTokens : undefined),
          statCell('output', tr(t, 'trace.statsOutput', '输出'), known ? tokenCount(stats.outputTokens) : '—', known ? stats.outputTokens : undefined),
          statCell('cache', tr(t, 'trace.statsCache', '缓存读'), cache, cacheExact),
          statCell('ttft', tr(t, 'trace.statsTtft', 'TTFT'), ttft, tr(t, 'trace.statsTtftHint', '平均首 token 时间（TTFT）')),
          statCell('tps', tr(t, 'trace.statsTps', 'tok/s'), tps),
        ]
        if (stats.reasoningTokens > 0) {
          cells.push(statCell('reasoning', tr(t, 'trace.statsReasoning', '推理'), tokenCount(stats.reasoningTokens), stats.reasoningTokens))
        }
        return h('div', { key: key, className: 'wdxl-stat' }, [
          h('div', { key: 'head', className: 'wdxl-statHead' }, [
            h('span', { key: 'label', className: 'wdxl-statLabel' }, label),
            h('span', { key: 'model', className: 'wdxl-statModel', title: model }, model),
            h('span', { key: 'calls', className: 'wdxl-statCalls' }, calls),
          ]),
          h('div', { key: 'grid', className: 'wdxl-statGrid' }, cells),
        ])
      }

      function blockTypesText(blocks) {
        var parts = []
        for (var name in blocks) {
          if (Object.prototype.hasOwnProperty.call(blocks, name)) parts.push(name + '×' + blocks[name])
        }
        return parts.join(' ')
      }

      function structureSection(label, structure, key) {
        if (!structure) return null
        var msgs = Array.isArray(structure.messages) ? structure.messages : []
        var tools = structure.tools || { count: 0, names: [], omitted: 0, chars: 0 }
        var toolNames = Array.isArray(tools.names) ? tools.names : []
        var params = structure.params || {}
        var summary = trf(t, 'trace.structureMessages', { count: structure.messageCount }, '消息 ' + structure.messageCount + ' 条')
          + ' · ' + trf(t, 'trace.structureSystem', { count: tokenCount(structure.systemChars) }, '系统 ' + tokenCount(structure.systemChars) + ' 字')
          + ' · ' + trf(t, 'trace.structureChars', { count: tokenCount(structure.totalChars) }, '总字符 ' + tokenCount(structure.totalChars))
          + (tools.count > 0 ? ' · ' + trf(t, 'trace.structureTools', { count: tools.count }, '工具 ' + tools.count + ' 个') : '')
        var paramText = (params.temperature !== null ? '温度 ' + params.temperature : '温度 —')
          + ' · max ' + (params.maxTokens !== null ? tokenCount(params.maxTokens) : '—')
          + ' · reasoning ' + (params.reasoningEffort !== '' ? params.reasoningEffort : '—')
        var historyText = structure.toolHistory && (structure.toolHistory.tools > 0 || structure.toolHistory.updates > 0)
          ? 'toolHistory：' + structure.toolHistory.tools + ' 个工具 · ' + structure.toolHistory.updates + ' 次变更'
          : ''
        return h('div', { key: 'structure-' + key, className: 'wdxl-structureKind' }, [
          h('div', { key: 'head', className: 'wdxl-structureHead' }, [
            h('strong', { key: 'label' }, label),
            h('span', { key: 'model' }, structure.provider !== '' ? structure.provider + '/' + structure.model : structure.model || '—'),
          ]),
          h('div', { key: 'summary', className: 'wdxl-detail' }, summary),
          h('div', { key: 'params', className: 'wdxl-detail' }, paramText),
          msgs.length > 0 ? h('div', { key: 'msgs', className: 'wdxl-structureMsgs' }, msgs.map(function (message) {
            var types = blockTypesText(message.blocks || {})
            return h('div', { key: 'msg-' + key + '-' + message.index, className: 'wdxl-structureMsg' }, [
              h('div', { key: 'head', className: 'wdxl-structureMsgHead' }, '#' + message.index + ' ' + message.role
                + ' · ' + tokenCount(message.chars) + ' 字'
                + (types !== '' ? ' · ' + types : '')
                + (message.tools ? ' · ' + message.tools : '')),
              message.preview ? h('div', { key: 'preview', className: 'wdxl-structurePreview', title: message.preview }, message.preview) : null,
            ])
          })) : null,
          structure.omitted > 0
            ? h('div', { key: 'omitted', className: 'wdxl-detail' }, trf(t, 'trace.structureMore', { count: structure.omitted }, '还有 ' + structure.omitted + ' 条未展示'))
            : null,
          tools.count > 0
            ? h('div', { key: 'tools', className: 'wdxl-detail' }, trf(t, 'trace.structureToolList', {
                names: toolNames.join(', ') + (tools.omitted > 0 ? ' …' : ''),
              }, '工具：' + toolNames.join(', ') + (tools.omitted > 0 ? ' …' : '')))
            : null,
          historyText !== '' ? h('div', { key: 'history', className: 'wdxl-detail' }, historyText) : null,
        ])
      }

      var stats = state.stats
      var mainStats = stats && stats.main && stats.main.calls > 0 ? stats.main : null
      var advisorStats = stats && stats.advisor && stats.advisor.calls > 0 ? stats.advisor : null
      // 摘要/进度也是真实模型调用；只记主力 + 顾问会让「只有摘要」的会话看不到任何用量。
      var summaryStats = stats && stats.summary && stats.summary.calls > 0 ? stats.summary : null
      // 用量占比：三种模型共用一个堆叠条，一眼看出顾问的占用是不是只有很小一截。
      var shareParts = []
      if (stats) {
        var shareCandidates = [
          { key: 'main', label: tr(t, 'trace.statsMain', '主力模型'), tokens: usageTotalOf(stats.main) },
          { key: 'summary', label: tr(t, 'trace.statsSummary', '摘要/进度模型'), tokens: usageTotalOf(stats.summary) },
          { key: 'advisor', label: tr(t, 'trace.statsAdvisor', '顾问模型'), tokens: usageTotalOf(stats.advisor) },
        ]
        for (var shareIndex = 0; shareIndex < shareCandidates.length; shareIndex += 1) {
          if (shareCandidates[shareIndex].tokens > 0) shareParts.push(shareCandidates[shareIndex])
        }
      }
      var shareTotal = 0
      for (var shareSum = 0; shareSum < shareParts.length; shareSum += 1) shareTotal += shareParts[shareSum].tokens
      var shareBlock = shareParts.length > 0
        ? h('div', { key: 'share', className: 'wdxl-share' }, [
            h('div', { key: 'head', className: 'wdxl-shareHead' }, [
              h('span', {
                key: 'title',
                className: 'wdxl-shareTitle',
                title: tr(t, 'trace.shareHint', '按 token 计：输入 + 输出 + 缓存读 / 写'),
              }, tr(t, 'trace.shareTitle', '用量占比')),
              h('span', { key: 'total', className: 'wdxl-shareTotal' },
                trf(t, 'trace.shareTotal', { count: tokenCount(shareTotal) }, '总计 ' + tokenCount(shareTotal) + ' tokens')),
            ]),
            h('div', { key: 'track', className: 'wdxl-shareTrack' }, shareParts.map(function (part) {
              var percent = sharePercent(part.tokens, shareTotal)
              return h('span', {
                key: 'seg-' + part.key,
                className: 'wdxl-shareSeg',
                'data-kind': part.key,
                style: { width: ((part.tokens / shareTotal) * 100).toFixed(2) + '%' },
                title: trf(t, 'trace.sharePart', { label: part.label, percent: percent, count: tokenCount(part.tokens) },
                  part.label + ' ' + percent + ' · ' + tokenCount(part.tokens) + ' tokens'),
              })
            })),
            h('div', { key: 'legend', className: 'wdxl-shareLegend' }, shareParts.map(function (part) {
              var percent = sharePercent(part.tokens, shareTotal)
              return h('span', {
                key: 'legend-' + part.key,
                className: 'wdxl-shareItem',
                title: trf(t, 'trace.sharePart', { label: part.label, percent: percent, count: tokenCount(part.tokens) },
                  part.label + ' ' + percent + ' · ' + tokenCount(part.tokens) + ' tokens'),
              }, [
                h('span', { key: 'dot', className: 'wdxl-shareDot', 'data-kind': part.key }),
                h('span', { key: 'name', className: 'wdxl-shareName' }, part.label),
                h('span', { key: 'percent', className: 'wdxl-sharePercent' }, percent),
              ])
            })),
          ])
        : null
      var statsBlock = (mainStats || advisorStats || summaryStats)
        ? h('div', { key: 'stats', className: 'wdxl-stats' }, [
            shareBlock,
            mainStats ? statCard(tr(t, 'trace.statsMain', '主力模型'), mainStats, 'main') : null,
            summaryStats ? statCard(tr(t, 'trace.statsSummary', '摘要/进度模型'), summaryStats, 'summary') : null,
            advisorStats ? statCard(tr(t, 'trace.statsAdvisor', '顾问模型'), advisorStats, 'advisor') : null,
          ])
        : null
      var input = stats && stats.input ? stats.input : null
      var hasStructure = Boolean(input && (input.main || input.advisor || input.summary))
      var structureToggle = hasStructure
        ? h('button', {
            key: 'structure-toggle',
            type: 'button',
            className: 'wdxl-structureToggle',
            'aria-expanded': showStructure,
            onClick: function () { setShowStructure(!showStructure) },
          }, [
            h('span', { key: 'label' }, tr(t, 'trace.structureTitle', '输入结构（最近一次）')),
            CHEVRON ? h(CHEVRON, { key: 'chevron', className: 'wdxl-chevron' + (showStructure ? ' wdxl-chevronOpen' : '') }) : null,
          ])
        : null
      var structureBody = hasStructure && showStructure
        ? h('div', { key: 'structure', className: 'wdxl-structure' }, [
            input.main ? structureSection(tr(t, 'trace.statsMain', '主力模型'), input.main, 'main') : null,
            input.summary ? structureSection(tr(t, 'trace.statsSummary', '摘要/进度模型'), input.summary, 'summary') : null,
            input.advisor ? structureSection(tr(t, 'trace.statsAdvisor', '顾问模型'), input.advisor, 'advisor') : null,
          ])
        : null

      var items = state.items
      var kindLabel = function (kind) {
        if (kind === 'advisor') return tr(t, 'trace.kind.advisor', '顾问')
        if (kind === 'progress') return tr(t, 'trace.kind.progress', '进度')
        return tr(t, 'trace.kind.recap', '摘要')
      }
      var eventLabel = function (event) {
        var fallback = event
        if (event === 'ready') fallback = '开始'
        else if (event === 'done') fallback = '完成'
        else if (event === 'skip') fallback = '跳过'
        else if (event === 'start') fallback = '进行中'
        else if (event === 'error') fallback = '失败'
        return tr(t, 'trace.event.' + event, fallback)
      }

      /** 一条日志的正文，普通行和折叠展开的成员共用。 */
      function rowContent(item) {
        var meta = []
        if (item.turn > 0) meta.push(trf(t, 'trace.meta.turnStep', { turn: item.turn, step: item.step || 0 }, '第 ' + item.turn + ' 轮 · 第 ' + (item.step || 0) + ' 步'))
        if (item.model) meta.push(item.model)
        if (item.outcome) meta.push(item.outcome)
        if (item.durationMs > 0) meta.push(formatDuration(item.durationMs, t))
        // 模型只留 meta 这一处；历史条目 + 新条目都可能在 detail 末尾又带一遍。
        var detail = typeof item.detail === 'string' ? item.detail : ''
        if (item.model && detail !== '') {
          detail = detail.split(' · ').filter(function (part) { return part !== item.model }).join(' · ')
        }
        return [
          h('div', { key: 'head', className: 'wdxl-head' }, [
            h('span', { key: 'kind', className: 'wdxl-kind', 'data-kind': item.kind }, kindLabel(item.kind)),
            h('span', { key: 'event', className: 'wdxl-badge', 'data-event': item.event }, eventLabel(item.event)),
            h('span', { key: 'time', className: 'wdxl-time' }, clockOf(item.at)),
          ]),
          h('div', { key: 'text', className: 'wdxl-text' + (item.event === 'error' ? ' wdxl-eventError' : '') }, item.text),
          detail !== '' ? h('div', { key: 'detail', className: 'wdxl-detail' }, detail) : null,
          meta.length > 0 ? h('div', { key: 'meta', className: 'wdxl-detail' }, meta.join(' · ')) : null,
        ]
      }

      var folded = foldNoConcerns(items)
      var groupAt = {}
      var hidden = {}
      for (var groupIndex = 0; groupIndex < folded.groups.length; groupIndex += 1) {
        groupAt[folded.groups[groupIndex].newest.id] = folded.groups[groupIndex]
      }
      for (var foldedIndex = 0; foldedIndex < folded.folded.length; foldedIndex += 1) {
        hidden[folded.folded[foldedIndex]] = true
      }
      function toggleGroup(key) {
        setOpenGroups(function (previous) {
          var next = {}
          for (var name in previous) {
            if (Object.prototype.hasOwnProperty.call(previous, name)) next[name] = previous[name]
          }
          next[key] = previous[key] !== true
          return next
        })
      }

      var list = null
      if (state.status === 'loading') {
        list = h('p', { key: 'loading', className: 'wdxp-note' }, tr(t, 'trace.loading', '正在读取…'))
      } else if (state.status === 'error') {
        list = h('p', { key: 'error', className: 'wdxa-error' }, state.error)
      } else if (state.status === 'empty') {
        list = h('p', { key: 'empty', className: 'wdxp-note' }, sessionId
          ? tr(t, 'trace.empty', '还没有记录：摘要写完、进度记上、顾问审阅过之后会出现在这里')
          : tr(t, 'btw.noSession', '先打开一个会话'))
      } else {
        list = h('ul', { key: 'rows', className: 'wdxl-list' }, items.map(function (item) {
          if (hidden[item.id] === true) return null
          var group = groupAt[item.id]
          if (group) {
            var isOpen = openGroups[group.key] === true
            return h('li', { key: group.key, className: 'wdxl-row wdxl-groupRow' }, [
              h('button', {
                key: 'toggle',
                type: 'button',
                className: 'wdxl-groupHead',
                'aria-expanded': isOpen,
                onClick: function () { toggleGroup(group.key) },
              }, [
                h('div', { key: 'head', className: 'wdxl-head' }, [
                  h('span', { key: 'kind', className: 'wdxl-kind', 'data-kind': 'advisor' }, kindLabel('advisor')),
                  h('span', { key: 'event', className: 'wdxl-badge', 'data-event': 'skip' }, eventLabel('skip')),
                  h('span', { key: 'time', className: 'wdxl-time' }, clockOf(group.newest.at)),
                  CHEVRON ? h(CHEVRON, { key: 'chevron', className: 'wdxl-chevron' + (isOpen ? ' wdxl-chevronOpen' : '') }) : null,
                ]),
                h('div', { key: 'summary', className: 'wdxl-text' }, trf(t, 'trace.noConcernsSummary', { count: group.items.length }, '连续 ' + group.items.length + ' 次没有意见（不写进会话）')),
              ]),
              isOpen
                ? h('div', { key: 'body', className: 'wdxl-groupBody' }, group.items.slice().reverse().map(function (member) {
                  return h('div', { key: 'member-' + member.id, className: 'wdxl-groupItem' }, rowContent(member))
                }))
                : null,
            ])
          }
          return h('li', { key: 'trace-' + item.id, className: 'wdxl-row' }, rowContent(item))
        }))
      }

      return h('div', { className: 'wdxp-body' }, [
        h('div', { key: 'toolbar', className: 'wdxl-toolbar' }, [
          h('span', { key: 'status', className: 'wdxl-status' }, [
            advisorStatusText(),
            trf(t, 'trace.count', { count: items.length }, '共 ' + items.length + ' 条'),
          ].filter(function (part) { return part !== '' }).join(' · ')),
          // 清空按会话清；没有会话时不给按钮，避免把别的会话的记录一起清掉。
          sessionId
            ? h('button', {
                key: 'clear',
                type: 'button',
                className: 'wdxp-link wdxl-spacer',
                onClick: function () { void clearLog() },
              }, tr(t, 'trace.clear', '清空'))
            : h('span', { key: 'spacer', className: 'wdxl-spacer' }),
          h('button', {
            key: 'refresh',
            type: 'button',
            className: 'wdxp-link',
            onClick: function () { void load(false) },
          }, tr(t, 'trace.refresh', '刷新')),
        ]),
        h('p', { key: 'hint', className: 'wdxp-note' }, tr(t, 'trace.hint', '') + (notice !== '' ? ' · ' + notice : '')),
        statsBlock,
        structureToggle,
        structureBody,
        list,
      ])
    }

    function ReliefPanel(props) {
      var sessionId = props.sessionId
      var modelDirectories = props.modelDirectories
      var readFeed = props.readFeed
      var currentTurn = useCurrentTurn(readFeed, sessionId)
      var t = props.t
      var requestedTab = props.requestedTab
      var requestedRevision = props.requestedRevision
      var requestedFilter = props.requestedFilter
      var requestedTurn = props.requestedTurn
      var configuredTab = props.defaultTab
      var sessionRunning = props.running === true
      var summaryEnabled = props.summaryEnabled !== false
      var progressEnabled = props.progressEnabled !== false
      var configuredPendingTurns = Number(props.pendingTurns)
      var pendingTurns = Number.isFinite(configuredPendingTurns) ? Math.max(1, Math.min(20, Math.round(configuredPendingTurns))) : 3
      var initialTab = configuredTab === 'btw' ? 'btw' : (configuredTab === 'trace' ? 'trace' : 'recaps')
      var [tab, setTab] = useState(initialTab)
      var [recapKinds, setRecapKinds] = useState(['summary', 'progress'])
      var [recapFilterRevision, setRecapFilterRevision] = useState(0)
      var [recapOrder, setRecapOrder] = useState('desc')

      // 从输入框上方那一行跳进来时，直接落到「会话回顾」并按「进度」筛选；
      // 重复点击靠 revision 再触发一次。
      useEffect(function () {
        if (requestedTab === 'recaps' || requestedTab === 'btw' || requestedTab === 'trace') setTab(requestedTab)
      }, [requestedTab, requestedRevision])

      useEffect(function () {
        if (requestedFilter !== undefined && RECAP_KINDS.indexOf(requestedFilter) !== -1) {
          setRecapKinds([requestedFilter])
          setRecapFilterRevision(function (value) { return value + 1 })
        }
      }, [requestedFilter, requestedRevision])

      // 从输入框上方那一行跳进来：对齐行上正在显示的摘要，切回默认筛选，
      // 并把这一轮交给列表去展开和重读（不要只筛进度，否则行上的摘要会被藏起来）。
      useEffect(function () {
        if (!(typeof requestedTurn === 'number' && requestedTurn > 0)) return
        setTab('recaps')
        setRecapKinds(['summary', 'progress'])
        setRecapFilterRevision(function (value) { return value + 1 })
      }, [requestedTurn, requestedRevision])

      function tabClass(id) {
        return 'wdxp-tab' + (tab === id ? ' wdxp-tabActive' : '')
      }

      return h('div', { className: 'wdxp-page' }, [
        h(PluginStyles, { key: 'style', scope: 'relief' }),
        h('div', { key: 'tabs', className: 'wdxp-tabs', role: 'tablist' }, [
          h('button', {
            key: 'recaps',
            id: 'wdxp-tab-recaps',
            type: 'button',
            role: 'tab',
            'aria-selected': tab === 'recaps',
            'aria-controls': 'wdxp-pane-recaps',
            className: tabClass('recaps'),
            onClick: function () { setTab('recaps') },
          }, tr(t, 'section.recaps', '会话回顾')),
          h('button', {
            key: 'btw',
            id: 'wdxp-tab-btw',
            type: 'button',
            role: 'tab',
            'aria-selected': tab === 'btw',
            'aria-controls': 'wdxp-pane-btw',
            className: tabClass('btw'),
            onClick: function () { setTab('btw') },
          }, tr(t, 'section.btw', '旁问')),
          h('button', {
            key: 'trace',
            id: 'wdxp-tab-trace',
            type: 'button',
            role: 'tab',
            'aria-selected': tab === 'trace',
            'aria-controls': 'wdxp-pane-trace',
            className: tabClass('trace'),
            onClick: function () { setTab('trace') },
          }, tr(t, 'section.trace', '日志')),
        ]),
        h('div', {
          key: 'recaps',
          id: 'wdxp-pane-recaps',
          role: 'tabpanel',
          'aria-labelledby': 'wdxp-tab-recaps',
          className: 'wdxp-pane',
          hidden: tab !== 'recaps',
        }, tab === 'recaps' ? h(RecapHistorySection, {
          key: 'recaps-body',
          sessionId: sessionId,
          t: t,
          initialFilter: recapKinds,
          initialFilterRevision: recapFilterRevision,
          jumpTurn: typeof requestedTurn === 'number' ? requestedTurn : 0,
          jumpRevision: requestedRevision,
          initialOrder: recapOrder,
          running: sessionRunning,
          summaryEnabled: summaryEnabled,
          progressEnabled: progressEnabled,
          pendingTurns: pendingTurns,
          currentTurn: currentTurn,
          onFilterChange: setRecapKinds,
          onOrderChange: setRecapOrder,
        }) : null),
        h('div', {
          key: 'btw',
          id: 'wdxp-pane-btw',
          role: 'tabpanel',
          'aria-labelledby': 'wdxp-tab-btw',
          className: 'wdxp-pane',
          hidden: tab !== 'btw',
        }, tab === 'btw' ? h(BtwSection, { key: 'btw-body', sessionId: sessionId, t: t, modelDirectories: modelDirectories }) : null),
        h('div', {
          key: 'trace',
          id: 'wdxp-pane-trace',
          role: 'tabpanel',
          'aria-labelledby': 'wdxp-tab-trace',
          className: 'wdxp-pane',
          hidden: tab !== 'trace',
        }, tab === 'trace' ? h(TraceSection, { key: 'trace-body', sessionId: sessionId, t: t }) : null),
      ])
    }

    // --------------------------------------------------------- settings UI

    function oneOf(value, allowed) {
      return typeof value === 'string' && allowed.indexOf(value) !== -1 ? value : undefined
    }

    function readConfig(scope) {
      try {
        var snapshot = scope.getSnapshot()
        if (snapshot && snapshot.value && typeof snapshot.value === 'object') return snapshot.value
      } catch (error) {
        // 配置尚未就绪时按默认值显示。
      }
      return {}
    }

    function legacyStyle(scope) {
      var value = readConfig(scope)
      if (value.writingStyle === true) return 'follow'
      if (value.baseStyle === 'professional' || value.baseStyle === 'friendly' || value.baseStyle === 'blunt') return value.baseStyle
      return 'default'
    }

    function booleanText(value) {
      return value === false ? 'false' : 'true'
    }

    function parseBoolean(text) {
      if (text === 'true') return { kind: 'set', value: true }
      if (text === 'false') return { kind: 'set', value: false }
      return undefined
    }

    function choiceField(name, allowed, fallback) {
      return {
        field: name,
        format: function (value) {
          return oneOf(value, allowed) || fallback
        },
        parse: function (text) {
          var value = oneOf(text, allowed)
          return value === undefined ? undefined : { kind: 'set', value: value }
        },
      }
    }

    function numberField(name, fallback, min, max, step) {
      return {
        field: name,
        format: function (value) {
          var number = typeof value === 'number' && Number.isFinite(value) ? value : fallback
          return String(number)
        },
        parse: function (text) {
          var trimmed = String(text === undefined || text === null ? '' : text).trim()
          if (trimmed === '') return { kind: 'clear' }
          var number = Number(trimmed)
          if (!Number.isFinite(number)) return undefined
          var clamped = Math.min(max, Math.max(min, number))
          return { kind: 'set', value: step === undefined ? clamped : Math.round(clamped / step) * step }
        },
      }
    }

    function textField(name) {
      return {
        field: name,
        format: function (value) {
          return typeof value === 'string' ? value : ''
        },
        parse: function (text) {
          var value = String(text === undefined || text === null ? '' : text).trim()
          return value === '' ? { kind: 'clear' } : { kind: 'set', value: value }
        },
      }
    }

    function createSettingsModel(scope) {
      var model = new SETTINGS_FORM_MODEL(scope, [
        { field: 'enabled', format: booleanText, parse: parseBoolean },
        { field: 'recap', format: booleanText, parse: parseBoolean },
        { field: 'recapProgress', format: booleanText, parse: parseBoolean },
        numberField('recapStallSeconds', 600, 60, 3600, 60),
        numberField('pendingTurns', 3, 1, 20, 1),
        { field: 'recapActivity', format: booleanText, parse: parseBoolean },
        { field: 'recapJobs', format: booleanText, parse: parseBoolean },
        { field: 'advisor', format: booleanText, parse: parseBoolean },
        choiceField('advisorMode', ADVISOR_MODE_VALUES, 'periodic'),
        numberField('advisorInterval', 10, 1, 100, 1),
        choiceField('defaultTab', DEFAULT_TAB_VALUES, 'recaps'),
        choiceField('verbosity', VERBOSITY_OPTIONS, 'low'),
        { field: 'actionable', format: booleanText, parse: parseBoolean },
        { field: 'eli5', format: booleanText, parse: parseBoolean },
        { field: 'potatoSister', format: booleanText, parse: parseBoolean },
        {
          field: 'style',
          format: function (value) {
            return oneOf(value, STYLE_OPTIONS) || legacyStyle(scope)
          },
          parse: function (text) {
            var value = oneOf(text, STYLE_OPTIONS)
            return value === undefined ? undefined : { kind: 'set', value: value }
          },
        },
        {
          field: 'customInstructions',
          format: function (value) {
            return typeof value === 'string' ? value.slice(0, MAX_CUSTOM_CHARS) : ''
          },
          parse: function (text) {
            var value = text.slice(0, MAX_CUSTOM_CHARS)
            return value === '' ? { kind: 'clear' } : { kind: 'set', value: value }
          },
        },
        { field: 'toolRepair', format: booleanText, parse: parseBoolean },
        { field: 'toolRepairJson', format: booleanText, parse: parseBoolean },
        choiceField('toolRepairLang', TOOLREPAIR_LANGS, 'zh'),
        numberField('toolRepairMaxCorrections', 2, 0, 10, 1),
        { field: 'toolRepairDebugLog', format: booleanText, parse: parseBoolean },
      ])

      var store = model.bind(function () {
        return {
          ...model.shell(),
          enabled: model.field('enabled'),
          recap: model.field('recap'),
          recapProgress: model.field('recapProgress'),
          recapStallSeconds: model.field('recapStallSeconds'),
          pendingTurns: model.field('pendingTurns'),
          recapActivity: model.field('recapActivity'),
          recapJobs: model.field('recapJobs'),
          advisor: model.field('advisor'),
          advisorMode: model.field('advisorMode'),
          advisorInterval: model.field('advisorInterval'),
          defaultTab: model.field('defaultTab'),
          verbosity: model.field('verbosity'),
          actionable: model.field('actionable'),
          eli5: model.field('eli5'),
          potatoSister: model.field('potatoSister'),
          style: model.field('style'),
          customInstructions: model.field('customInstructions'),
          toolRepair: model.field('toolRepair'),
          toolRepairJson: model.field('toolRepairJson'),
          toolRepairLang: model.field('toolRepairLang'),
          toolRepairMaxCorrections: model.field('toolRepairMaxCorrections'),
          toolRepairDebugLog: model.field('toolRepairDebugLog'),
        }
      })

      return { model: model, store: store }
    }

    function FieldText(props) {
      var t = props.t
      return h('div', { className: 'wdxs-rowText' }, [
        h('div', { key: 'title', className: 'wdxs-title' }, [
          props.title,
          props.badge ? h('span', { key: 'badge', className: 'wdxs-badge' }, props.badge) : null,
        ]),
        props.description ? h('div', { key: 'desc', className: 'wdxs-desc' }, props.description) : null,
        props.overridden
          ? h('button', {
              key: 'reset',
              type: 'button',
              className: 'wdxs-reset',
              onClick: props.onReset,
            }, tr(t, 'form.reset', '恢复默认'))
          : null,
      ])
    }

    function ToggleField(props) {
      var field = props.field
      var checked = typeof props.checked === 'boolean' ? props.checked : field.text !== 'false'
      var disabled = props.disabled === true
      return h('div', { className: 'wdxs-row' }, [
        h(FieldText, {
          key: 'text',
          t: props.t,
          title: props.title,
          badge: props.badge,
          description: props.description,
          overridden: field.overridden === true && typeof props.onReset === 'function',
          onReset: props.onReset,
        }),
        SWITCH
          ? h(SWITCH, {
              key: 'switch',
              checked: checked,
              label: props.title,
              disabled: disabled,
              onChange: function (next) { props.onChange(next) },
            })
          : h('button', {
              key: 'fallback',
              type: 'button',
              'aria-pressed': checked,
              disabled: disabled,
              onClick: function () { props.onChange(!checked) },
              className: 'wdxs-select',
            }, checked ? 'On' : 'Off'),
      ])
    }

    function SelectField(props) {
      var [open, setOpen] = useState(false)
      var options = props.options
      var selected = options.filter(function (option) { return option.id === props.value })[0] || options[0]
      var disabled = props.disabled === true
      // 宿主 Menu 只认 `label`（ReactNode）；本字段的选项历史上只写了 `text`，
      // 直接传进去菜单能开、每行却都是空白。这里统一补一层 `label`，
      // 触发按钮继续优先用 `text`（纯字符串，不会被当成节点拼接）。
      var menuItems = options.map(function (option) {
        return {
          id: option.id,
          label: option.label !== undefined
            ? option.label
            : (option.text !== undefined ? option.text : option.id),
        }
      })
      var anchor = h('button', {
        type: 'button',
        className: 'wdxs-select',
        'aria-label': props.title || undefined,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        disabled: disabled,
        onClick: function () { setOpen(function (value) { return !value }) },
      }, [
        h('span', { key: 'label' }, selected ? (selected.text || selected.label) : ''),
        CHEVRON ? h(CHEVRON, { key: 'chevron', className: 'wdxs-chevron' }) : null,
      ])

      var control = MENU
        ? h(MENU, {
            key: 'menu',
            open: open,
            onClose: function () { setOpen(false) },
            items: menuItems,
            selectedId: props.value,
            onSelect: function (id) {
              setOpen(false)
              props.onChange(id)
            },
            align: 'end',
            portal: true,
            anchor: anchor,
          })
        : h('select', {
            key: 'select',
            className: 'wdxs-select',
            value: props.value,
            disabled: disabled,
            onChange: function (event) { props.onChange(event.target.value) },
          }, options.map(function (option) {
            return h('option', {
              key: option.id,
              value: option.id,
            }, option.text !== undefined ? option.text : (typeof option.label === 'string' ? option.label : option.id))
          }))

      return h('div', { className: 'wdxs-row' }, [
        h(FieldText, {
          key: 'text',
          t: props.t,
          title: props.title,
          description: props.description,
          overridden: props.overridden === true,
          onReset: props.onReset,
        }),
        control,
      ])
    }

    function NumberField(props) {
      var field = props.field
      return h('div', { className: 'wdxs-row' }, [
        h(FieldText, {
          key: 'text',
          t: props.t,
          title: props.title,
          description: props.description,
          overridden: field.overridden === true,
          onReset: props.onReset,
        }),
        h('div', { key: 'control', className: 'wdxs-numberWrap' }, [
          h('input', {
            key: 'input',
            type: 'number',
            className: 'wdxs-number',
            value: field.text,
            min: props.min,
            max: props.max,
            step: props.step,
            disabled: props.disabled === true,
            onChange: function (event) { props.onChange(event.target.value) },
          }),
          props.suffix
            ? h('span', { key: 'suffix', className: 'wdxs-unit' }, props.suffix)
            : null,
        ]),
      ])
    }

    function TextField(props) {
      var field = props.field
      return h('div', { className: 'wdxs-row' }, [
        h(FieldText, {
          key: 'text',
          t: props.t,
          title: props.title,
          description: props.description,
          overridden: field.overridden === true,
          onReset: props.onReset,
        }),
        h('input', {
          key: 'input',
          type: 'text',
          className: 'wdxs-textInput',
          value: field.text,
          placeholder: props.placeholder,
          spellCheck: false,
          disabled: props.disabled === true,
          onChange: function (event) { props.onChange(event.target.value) },
        }),
      ])
    }

    function CustomTextField(props) {
      var field = props.field
      var disabled = props.disabled === true
      return h('div', { className: 'wdxs-custom' }, [
        h(FieldText, {
          key: 'text',
          t: props.t,
          title: props.title,
          description: props.description,
          overridden: field.overridden === true,
          onReset: props.onReset,
        }),
        h('textarea', {
          key: 'input',
          className: 'wdxs-textarea',
          value: field.text,
          maxLength: MAX_CUSTOM_CHARS,
          placeholder: props.placeholder,
          spellCheck: false,
          disabled: disabled,
          onChange: function (event) { props.onChange(event.target.value) },
        }),
      ])
    }

    function BundleSettingsPage(props) {
      var t = props.t
      if (props.view === 'summary') return tr(t, 'settings.summary', '预测下一句，输入框上给一行进度；右侧面板按轮次看摘要、进度和待跟进，并可旁问且不污染上下文。')

      var useSettings = props.useSettings
      // 顾问设置是会话级的；设置页没有 sessionId，用最近挂载的会话作为「当前会话」。
      var initialAdvisorSession = typeof props.activeSession === 'function' ? props.activeSession() : ''
      var advisorSessionState = useState(initialAdvisorSession)
      var advisorSession = advisorSessionState[0]
      var setAdvisorSession = advisorSessionState[1]
      var advisorSessionRef = useRef(advisorSession)
      advisorSessionRef.current = advisorSession
      useEffect(function () {
        if (typeof props.subscribeActiveSession !== 'function') return undefined
        return props.subscribeActiveSession(function () {
          var next = typeof props.activeSession === 'function' ? props.activeSession() : ''
          setAdvisorSession(next)
        })
      }, [])
      // 芯片/浮层写的是同一个 store；设置页订阅它，开关和下拉才不会落后于
      // 刚刚在输入框旁做的选择。状态 payload 可能没有 groups，保留已有的目录。
      useEffect(function () {
        return advisorStatusStore.subscribe(function (changedSession) {
          var target = advisorSessionRef.current
          if (changedSession !== target) return
          var payload = advisorStatusStore.lastPayload(target)
          if (payload === null) return
          setAdvisorModels(function (previous) {
            if (previous && Array.isArray(previous.groups) && previous.groups.length > 0
                && (!Array.isArray(payload.groups) || payload.groups.length === 0)) {
              return Object.assign({}, payload, { groups: previous.groups })
            }
            return payload
          })
          setAdvisorModelsError(null)
          setAdvisorModelsLoading(false)
        })
      }, [])
      var lineAdvancedState = useState(false)
      var toolAdvancedState = useState(false)
      var state = useSettings ? useSettings(function (s) { return s }) : undefined
      if (!state) return null

      var lineAdvanced = lineAdvancedState[0]
      var setLineAdvanced = lineAdvancedState[1]
      var toolAdvanced = toolAdvancedState[0]
      var setToolAdvanced = toolAdvancedState[1]
      // 顾问模型目录：和输入框旁「顾问」芯片的选择共用同一份本地偏好，选完立即生效。
      // 会话自己的缓存（芯片/浮层已经拉过）先拿来用，避免打开设置页先闪一下
      // Config 层的「无/关」；没有缓存才显示加载态。
      var initialAdvisorModels = typeof initialAdvisorSession === 'string' && initialAdvisorSession !== '' ? advisorStatusStore.lastPayload(initialAdvisorSession) : null
      var advisorModelsState = useState(initialAdvisorModels)
      var advisorModels = advisorModelsState[0]
      var setAdvisorModels = advisorModelsState[1]
      var advisorModelsLoadingState = useState(initialAdvisorModels === null)
      var advisorModelsLoading = advisorModelsLoadingState[0]
      var setAdvisorModelsLoading = advisorModelsLoadingState[1]
      var advisorModelsErrorState = useState(null)
      var advisorModelsError = advisorModelsErrorState[0]
      var setAdvisorModelsError = advisorModelsErrorState[1]
      var disabled = state.writable === false || state.saving === true
      var emptyField = { text: '', overridden: false, invalid: false }
      var enabled = state.enabled || emptyField
      var recap = state.recap || emptyField
      var recapProgress = state.recapProgress || emptyField
      var recapStallSeconds = state.recapStallSeconds || emptyField
      var pendingTurns = state.pendingTurns || emptyField
      var recapActivity = state.recapActivity || emptyField
      var recapJobs = state.recapJobs || emptyField
      var advisor = state.advisor || emptyField
      var advisorMode = state.advisorMode || emptyField
      var advisorInterval = state.advisorInterval || emptyField
      var defaultTab = state.defaultTab || emptyField
      var verbosity = state.verbosity || emptyField
      var actionable = state.actionable || emptyField
      var eli5 = state.eli5 || emptyField
      var potatoSister = state.potatoSister || emptyField
      var style = state.style || emptyField
      var customInstructions = state.customInstructions || emptyField
      var toolRepair = state.toolRepair || emptyField
      var toolRepairJson = state.toolRepairJson || emptyField
      var toolRepairLang = state.toolRepairLang || emptyField
      var toolRepairMaxCorrections = state.toolRepairMaxCorrections || emptyField
      var toolRepairDebugLog = state.toolRepairDebugLog || emptyField

      // 动作用当前真实会话；设置页的订阅可能晚一拍，不能拿旧 state 去改别的会话。
      function currentAdvisorSession() {
        if (typeof props.activeSession === 'function') {
          var live = props.activeSession()
          if (typeof live === 'string' && live !== '') return live
        }
        return advisorSessionRef.current
      }

      function advisorErrorMessage(error) {
        if (error && error.code === 'route-missing') {
          return tr(t, 'settings.advisorModel.routeMissing', 'Host 侧插件还没加载顾问路由；在插件管理页把插件关掉再打开即可重载，不用重启 DSH。')
        }
        return String((error && error.message) || error)
      }

      function loadAdvisorModels(attempt) {
        var tries = typeof attempt === 'number' ? attempt : 0
        var target = advisorSessionRef.current
        setAdvisorModelsLoading(true)
        requestAdvisor({ action: 'catalog', sessionId: target }).then(function (data) {
          if (advisorSessionRef.current !== target) return
          // 设置页和芯片/浮层共用同一份会话状态：这里也写进 store，
          // 否则从芯片改了模型，设置页还停在打开时的那份旧选择。
          if (target !== '') advisorStatusStore.set(target, data)
          setAdvisorModels(data)
          setAdvisorModelsError(null)
          setAdvisorModelsLoading(false)
        }).catch(function (error) {
          if (advisorSessionRef.current !== target) return
          // 芯片/浮层可能已经有一份可用的目录；设置页自己拉失败时先用它，
          // 不要只剩一行错误而看不到开关和已选模型。
          var cached = target !== '' ? advisorStatusStore.lastPayload(target) : null
          if (cached !== null) {
            setAdvisorModels(cached)
            setAdvisorModelsError(null)
            setAdvisorModelsLoading(false)
            return
          }
          if (tries < 3) {
            setTimeout(function () { loadAdvisorModels(tries + 1) }, 700)
            return
          }
          setAdvisorModelsError(advisorErrorMessage(error))
          setAdvisorModelsLoading(false)
        })
      }

      /**
       * 顾问开关/模型是「按一下就生效」的会话级偏好：Host 写本地 advisor.json 的会话条目；
       * 只有没有当前会话时改的默认层才通过 configEditor 写回插件 Config。
       * 只有默认动作会写 Config；这类动作先保存设置页的暂存改动，否则外部写 Config
       * 会让表单基线过期。会话动作只写本地 advisor.json，不需要先保存。
       */
      function flushPendingEdits() {
        try {
          var pending = typeof props.flushSettings === 'function' ? props.flushSettings() : true
          return Promise.resolve(pending).catch(function () { return false })
        } catch (error) {
          return Promise.resolve(false)
        }
      }

      /** 「无」传空 provider/model；其它按 id 里的斜杠拆开。 */
      /** 开关按一下就生效：写 Host 的本地偏好，不依赖表单「保存」。 */
      function toggleAdvisor(next) {
        var target = currentAdvisorSession()
        // 默认动作会写插件 Config，先保存暂存表单；会话动作只写本地，不需要。
        var ready = target === '' ? flushPendingEdits() : true
        Promise.resolve(ready).then(function (ok) {
          if (!ok) {
            setAdvisorModelsError(tr(t, 'settings.advisor.saveFirst', '先保存当前设置失败；请重试后再改顾问。'))
            return
          }
          setAdvisorModelsLoading(true)
          return requestAdvisor({ action: 'enable', enabled: next === true, sessionId: target }).then(function (data) {
            // 这条会话的芯片状态要跟着更新；别的会话不动。
            advisorStatusStore.set(target, data)
            if (advisorSessionRef.current !== target) return
            setAdvisorModels(data)
            setAdvisorModelsError(data && data.persisted === false ? tr(t, 'settings.advisor.persistFailed', '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限。') : null)
            setAdvisorModelsLoading(false)
          }).catch(function (error) {
            if (advisorSessionRef.current !== target) return
            setAdvisorModelsError(advisorErrorMessage(error))
            setAdvisorModelsLoading(false)
          })
        })
      }

      function applyAdvisorModel(id) {
        var ref = typeof id === 'string' ? id : ''
        var slash = ref.indexOf('/')
        var provider = slash === -1 ? '' : ref.slice(0, slash)
        var model = slash === -1 ? '' : ref.slice(slash + 1)
        var target = currentAdvisorSession()
        // 默认动作会写插件 Config，先保存暂存表单；会话动作只写本地，不需要。
        var ready = target === '' ? flushPendingEdits() : true
        Promise.resolve(ready).then(function (ok) {
          if (!ok) {
            setAdvisorModelsError(tr(t, 'settings.advisor.saveFirst', '先保存当前设置失败；请重试后再改顾问。'))
            return
          }
          setAdvisorModelsLoading(true)
          return requestAdvisor({ action: 'set', provider: provider, model: model, sessionId: target }).then(function (data) {
            advisorStatusStore.set(target, data)
            if (advisorSessionRef.current !== target) return
            setAdvisorModels(data)
            setAdvisorModelsError(data && data.persisted === false ? tr(t, 'settings.advisor.persistFailed', '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限。') : null)
            setAdvisorModelsLoading(false)
          }).catch(function (error) {
            if (advisorSessionRef.current !== target) return
            setAdvisorModelsError(advisorErrorMessage(error))
            setAdvisorModelsLoading(false)
          })
        })
      }

      /** 恢复默认：删掉这条会话的显式覆盖，让它在默认层/Config 之上重新继承。 */
      function resetAdvisorModel() {
        var target = currentAdvisorSession()
        var ready = target === '' ? flushPendingEdits() : true
        Promise.resolve(ready).then(function (ok) {
          if (!ok) {
            setAdvisorModelsError(tr(t, 'settings.advisor.saveFirst', '先保存当前设置失败；请重试后再改顾问。'))
            return
          }
          setAdvisorModelsLoading(true)
          return requestAdvisor({ action: 'reset', sessionId: target }).then(function (data) {
            advisorStatusStore.set(target, data)
            if (advisorSessionRef.current !== target) return
            setAdvisorModels(data)
            setAdvisorModelsError(data && data.persisted === false ? tr(t, 'settings.advisor.persistFailed', '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限。') : null)
            setAdvisorModelsLoading(false)
          }).catch(function (error) {
            if (advisorSessionRef.current !== target) return
            setAdvisorModelsError(advisorErrorMessage(error))
            setAdvisorModelsLoading(false)
          })
        })
      }

      /** 改当前会话（或默认层）的顾问思考强度；不依赖模型选择，立即生效。 */
      function applyAdvisorReasoning(id) {
        var reasoning = typeof id === 'string' ? id : ''
        var target = currentAdvisorSession()
        // 默认动作会写插件 Config，先保存暂存表单；会话动作只写本地，不需要。
        var ready = target === '' ? flushPendingEdits() : true
        Promise.resolve(ready).then(function (ok) {
          if (!ok) {
            setAdvisorModelsError(tr(t, 'settings.advisor.saveFirst', '先保存当前设置失败；请重试后再改顾问。'))
            return
          }
          setAdvisorModelsLoading(true)
          return requestAdvisor({ action: 'set-reasoning', reasoning: reasoning, sessionId: target }).then(function (data) {
            advisorStatusStore.set(target, data)
            if (advisorSessionRef.current !== target) return
            setAdvisorModels(data)
            setAdvisorModelsError(data && data.persisted === false ? tr(t, 'settings.advisor.persistFailed', '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限。') : null)
            setAdvisorModelsLoading(false)
          }).catch(function (error) {
            if (advisorSessionRef.current !== target) return
            setAdvisorModelsError(advisorErrorMessage(error))
            setAdvisorModelsLoading(false)
          })
        })
      }

      useEffect(function () {
        // 会话切换时先显示该会话已有的缓存，再拉新目录；不要无条件清空。
        setAdvisorModels(typeof advisorSession === 'string' && advisorSession !== '' ? advisorStatusStore.lastPayload(advisorSession) : null)
        setAdvisorModelsError(null)
        loadAdvisorModels(0)
      }, [advisorSession])

      function edit(name, value) {
        if (typeof props.edit === 'function') props.edit(name, value)
      }

      function reset(name) {
        if (typeof props.resetField === 'function') props.resetField(name)
      }

      var verbosityOptions = VERBOSITY_OPTIONS.map(function (id) {
        return { id: id, label: tr(t, 'reply.verbosity.' + id, id) }
      })
      var toolRepairLangOptions = TOOLREPAIR_LANGS.map(function (id) {
        return { id: id, label: tr(t, 'settings.toolRepairLang.' + id, id === 'en' ? 'English' : '中文') }
      })
      var advisorModeOptions = ADVISOR_MODE_VALUES.map(function (id) {
        return { id: id, label: tr(t, 'settings.advisorMode.' + id, id) }
      })
      var advisorReasoningOptions = [{
        id: '',
        label: tr(t, 'settings.advisorReasoning.default', '默认（high）'),
      }].concat(ADVISOR_REASONING_VALUES.map(function (id) {
        return { id: id, label: tr(t, 'settings.advisorReasoning.' + id, id) }
      }))
      var defaultTabOptions = DEFAULT_TAB_VALUES.map(function (id) {
        return { id: id, label: tr(t, 'settings.defaultTab.' + id, id) }
      })
      var styleOptions = STYLE_OPTIONS.map(function (id) {
        var name = tr(t, 'reply.style.' + id, id)
        return {
          id: id,
          text: name,
          label: h('span', { className: 'wdxs-item' }, [
            h('span', { key: 'name', className: 'wdxs-itemName' }, name),
            h('span', { key: 'desc', className: 'wdxs-itemDesc' }, tr(t, 'reply.style.option.' + id + '.desc', '')),
          ]),
        }
      })

      var advisorGroups = advisorModels && Array.isArray(advisorModels.groups) ? advisorModels.groups : []
      var advisorChoiceOptions = [{
        id: '',
        text: tr(t, 'settings.advisorModel.none', '无（不使用顾问）'),
      }]
      for (var advisorGroupIndex = 0; advisorGroupIndex < advisorGroups.length; advisorGroupIndex += 1) {
        var advisorGroup = advisorGroups[advisorGroupIndex]
        if (!advisorGroup || !Array.isArray(advisorGroup.models)) continue
        for (var advisorModelIndex = 0; advisorModelIndex < advisorGroup.models.length; advisorModelIndex += 1) {
          var advisorEntry = advisorGroup.models[advisorModelIndex]
          if (!advisorEntry || typeof advisorEntry.id !== 'string' || advisorEntry.id === '') continue
          advisorChoiceOptions.push({
            id: advisorGroup.id + '/' + advisorEntry.id,
            text: (advisorEntry.name || advisorEntry.id) + ' · ' + (advisorGroup.name || advisorGroup.id),
          })
        }
      }
      var advisorSelected = advisorModels && advisorModels.selected ? advisorModels.selected : null
      var advisorModelValue = advisorSelected
        ? advisorSelected.provider + '/' + advisorSelected.model
        : ''
      var advisorModelPlaceholder = advisorModelsLoading
        ? tr(t, 'settings.advisorModel.loading', '正在读取模型目录…')
        : advisorModelsError !== null
          ? tr(t, 'settings.advisorModel.unavailable', '模型目录读不出来；在插件管理页把插件关掉再打开（重载 Host）后重试')
          : ''
      if (advisorChoiceOptions.length === 1 && advisorModelPlaceholder !== '') {
        advisorChoiceOptions.push({ id: 'advisor-placeholder', text: advisorModelPlaceholder })
      }
      var advisorValueKnown = advisorChoiceOptions.some(function (option) { return option.id === advisorModelValue })
      if (advisorModelValue !== '' && !advisorValueKnown) {
        advisorChoiceOptions.push({
          id: advisorModelValue,
          text: advisorModelValue + (advisorSelected && advisorSelected.sameAsMain === true
            ? tr(t, 'settings.advisorModel.sameMainOption', '（与主模型相同，不会审阅）')
            : tr(t, 'settings.advisorModel.unavailableModel', '（不在当前目录）')),
        })
      }

      var formLabels = {
        unavailable: tr(t, 'form.unavailable', '配置暂不可用。'),
        readOnly: tr(t, 'form.readOnly', '当前部署只读。'),
        saveFailed: tr(t, 'form.saveFailed', '保存失败，请重试。'),
        save: tr(t, 'form.save', '保存'),
        saving: tr(t, 'form.saving', '保存中…'),
      }

      var Form = SETTINGS_FORM || function (formProps) {
        return h('div', { className: 'wdxs-fallback' }, formProps.children)
      }

      return h('div', { className: 'wdxs-page' }, [
        h(PluginStyles, { key: 'style', scope: 'settings' }),
        h('div', { key: 'intro', className: 'wdxs-intro' }, tr(t, 'settings.intro', '上半部分是各功能开关，下半部分是回复与工作偏好；这些偏好只打进 system prompt，不改变任务目标和工具权限。')),
        h(Form, {
          key: 'form',
          labels: formLabels,
          state: state,
          onSave: function () { if (typeof props.save === 'function') props.save() },
          onDiscard: function () { if (typeof props.discard === 'function') props.discard() },
        }, [
          h('div', { key: 'features', className: 'wdxs-group' }, [
            h('div', { key: 'head', className: 'wdxs-groupHead' }, tr(t, 'settings.group.features', '功能')),
            h(ToggleField, {
              key: 'prediction',
              t: t,
              title: tr(t, 'settings.title', '显示预测消息'),
              description: tr(t, 'settings.description', '根据对话预测你接下来要发送的消息'),
              field: enabled,
              disabled: disabled,
              onChange: function (next) { edit('enabled', String(next)) },
              onReset: function () { reset('enabled') },
            }),
            h(SelectField, {
              key: 'defaultTab',
              t: t,
              title: tr(t, 'settings.defaultTab.title', '默认 Tab'),
              description: tr(t, 'settings.defaultTab.description', '打开右侧 WDX Relief 面板时先显示哪个 Tab；默认「会话回顾」'),
              options: defaultTabOptions,
              value: defaultTab.text || 'recaps',
              overridden: defaultTab.overridden === true,
              disabled: disabled,
              onChange: function (next) { edit('defaultTab', next) },
              onReset: function () { reset('defaultTab') },
            }),
            h('div', {
              key: 'btwHint',
              className: 'wdxs-desc',
              style: { paddingBottom: '16px' },
            }, tr(t, 'settings.btwHint', '提示：右侧 WDX Relief 面板的「旁问」Tab 可以直接问当前模型，底部可以选旁问模型；问答不会进入主上下文。')),
          ]),
          h('div', { key: 'turnLine', className: 'wdxs-group' }, [
            h('div', { key: 'head', className: 'wdxs-groupHead' }, tr(t, 'settings.turnLine', '输入框上的一行')),
            h('div', { key: 'note', className: 'wdxs-desc', style: { marginBottom: '8px' } }, tr(t, 'settings.turnLine.note', '')),
            h(ToggleField, {
              key: 'recapProgress',
              t: t,
              title: tr(t, 'settings.recapProgress.title', '实时进度'),
              description: tr(t, 'settings.recapProgress.description', ''),
              field: recapProgress,
              disabled: disabled,
              onChange: function (next) { edit('recapProgress', String(next)) },
              onReset: function () { reset('recapProgress') },
            }),
            h(ToggleField, {
              key: 'recap',
              t: t,
              title: tr(t, 'settings.recap.title', '语义摘要'),
              description: tr(t, 'settings.recap.description', ''),
              field: recap,
              disabled: disabled,
              onChange: function (next) { edit('recap', String(next)) },
              onReset: function () { reset('recap') },
            }),
            h(ToggleField, {
              key: 'recapActivity',
              t: t,
              title: tr(t, 'settings.recapActivity.title', '活动流水'),
              description: tr(t, 'settings.recapActivity.description', ''),
              field: recapActivity,
              disabled: disabled,
              onChange: function (next) { edit('recapActivity', String(next)) },
              onReset: function () { reset('recapActivity') },
            }),
            h(ToggleField, {
              key: 'recapJobs',
              t: t,
              title: tr(t, 'settings.recapJobs.title', '后台任务进度'),
              description: tr(t, 'settings.recapJobs.description', ''),
              field: recapJobs,
              disabled: disabled,
              onChange: function (next) { edit('recapJobs', String(next)) },
              onReset: function () { reset('recapJobs') },
            }),
            h('button', {
              key: 'advanced',
              type: 'button',
              className: 'wdxs-advanced',
              'aria-expanded': lineAdvanced,
              onClick: function () { setLineAdvanced(function (value) { return !value }) },
            }, lineAdvanced ? tr(t, 'settings.advancedHide', '收起高级设置') : tr(t, 'settings.advanced', '高级（一般不用改）')),
            lineAdvanced
              ? h('div', { key: 'advancedFields' }, [
                  h(NumberField, {
                    key: 'stallSeconds',
                    t: t,
                    title: tr(t, 'settings.recapStallSeconds.title', '进度记录间隔（秒）'),
                    description: tr(t, 'settings.recapStallSeconds.description', ''),
                    field: recapStallSeconds,
                    min: 60,
                    max: 3600,
                    step: 60,
                    disabled: disabled || recapProgress.text === 'false',
                    onChange: function (next) { edit('recapStallSeconds', next) },
                    onReset: function () { reset('recapStallSeconds') },
                  }),
                  h(NumberField, {
                    key: 'pendingTurns',
                    t: t,
                    title: tr(t, 'settings.pendingTurns.title', '待跟进窗口（最近 N 轮）'),
                    description: tr(t, 'settings.pendingTurns.description', '在「会话回顾」里把最近这么多轮的问题/下一步标成待跟进；默认 3'),
                    field: pendingTurns,
                    min: 1,
                    max: 20,
                    step: 1,
                    disabled: disabled,
                    onChange: function (next) { edit('pendingTurns', next) },
                    onReset: function () { reset('pendingTurns') },
                  }),
                ])
              : null,
          ]),
          h('div', { key: 'advisor', className: 'wdxs-group' }, [
            h('div', { key: 'head', className: 'wdxs-groupHead' }, tr(t, 'settings.group.advisor', '顾问')),
            h(ToggleField, {
              key: 'advisor',
              t: t,
              title: tr(t, 'settings.advisor.title', '顾问'),
              badge: 'Beta',
              description: tr(t, 'settings.advisor.description', ''),
              field: advisor,
              checked: advisorModels && typeof advisorModels.enabled === 'boolean'
                ? advisorModels.enabled
                : undefined,
              disabled: disabled || advisorModelsLoading || advisorModels === null,
              onChange: function (next) { toggleAdvisor(next) },
            }),
            h(SelectField, {
              key: 'advisorModel',
              t: t,
              title: tr(t, 'settings.advisorModel.title', '顾问模型'),
              description: tr(t, 'settings.advisorModel.description', '当前会话的顾问模型；输入框旁「顾问」芯片和这里是同一条会话的选择，选完立即生效，不用点保存'),
              options: advisorChoiceOptions,
              value: advisorModelValue,
              overridden: advisorModels !== null && advisorModels.overridden === true,
              disabled: disabled || advisorModelsLoading || advisorModels === null,
              onChange: function (next) {
                if (next === 'advisor-placeholder') return
                applyAdvisorModel(next)
              },
              onReset: function () { resetAdvisorModel() },
            }),
            advisorModels !== null && advisorModels.enabled === true && advisorModels.selected === null
              ? h('div', { key: 'advisorModelEmpty', className: 'wdxs-desc' },
                  tr(t, 'settings.advisorModel.noModelHint', '顾问已开启，但当前会话还没选顾问模型，不会审阅。'))
              : null,
            advisorModels !== null && advisorModels.enabled === true
              && advisorModels.selected !== null && advisorModels.selected.sameAsMain === true
              ? h('div', { key: 'advisorModelSame', className: 'wdxs-desc' },
                  tr(t, 'settings.advisorModel.sameMainHint', '当前顾问和主模型相同（或同属 DeepSeek 系），不会审阅；换一个别的模型。'))
              : null,
            advisorModelsError !== null
              ? h('div', {
                  key: 'advisorModelError',
                  className: 'wdxs-desc',
                  style: { color: 'var(--dsw-alias-state-error-primary)' },
                }, advisorModelsError)
              : null,
            h(SelectField, {
              key: 'advisorMode',
              t: t,
              title: tr(t, 'settings.advisorMode.title', '顾问介入方式'),
              description: tr(t, 'settings.advisorMode.description', ''),
              options: advisorModeOptions,
              value: advisorMode.text || 'periodic',
              overridden: advisorMode.overridden === true,
              // 介入方式和间隔是「以后要用」的偏好：顾问总开关关着、
              // 模型目录还没回来时也应该能先设好，不能跟着禁用。
              disabled: disabled,
              onChange: function (next) { edit('advisorMode', next) },
              onReset: function () { reset('advisorMode') },
            }),
            h(NumberField, {
              key: 'advisorInterval',
              t: t,
              title: tr(t, 'settings.advisorInterval.title', '审阅间隔'),
              description: tr(t, 'settings.advisorInterval.description', ''),
              field: advisorInterval,
              min: 1,
              max: 100,
              step: 1,
              suffix: tr(t, 'settings.advisorInterval.unit', '步'),
              disabled: disabled,
              onChange: function (next) { edit('advisorInterval', next) },
              onReset: function () { reset('advisorInterval') },
            }),
            h(SelectField, {
              key: 'advisorReasoning',
              t: t,
              title: tr(t, 'settings.advisorReasoning.title', '顾问思考强度'),
              description: tr(t, 'settings.advisorReasoning.description', ''),
              options: advisorReasoningOptions,
              // 没有显式覆盖时显示「默认」；有覆盖时显示实际档位。
              value: advisorModels !== null && advisorModels.reasoningOverridden === true
                ? (typeof advisorModels.reasoning === 'string' ? advisorModels.reasoning : '')
                : '',
              overridden: advisorModels !== null && advisorModels.reasoningOverridden === true,
              // 思考强度不依赖模型选择：模型目录没回来、顾问开关关着时也应能先设好。
              disabled: disabled || advisorModelsLoading || advisorModels === null,
              onChange: function (next) { applyAdvisorReasoning(next) },
              onReset: function () { resetAdvisorModel() },
            }),
            h('div', {
              key: 'note',
              className: 'wdxs-desc',
              style: { paddingBottom: '16px' },
            }, tr(t, 'settings.advisor.note', '')),
          ]),
          h('div', { key: 'toolRepair', className: 'wdxs-group' }, [
            h('div', { key: 'head', className: 'wdxs-groupHead' }, tr(t, 'reply.group.toolRepair', '工具调用守卫')),
            h(ToggleField, {
              key: 'toolRepair',
              t: t,
              title: tr(t, 'settings.toolRepair.title', '工具调用泄漏守卫'),
              description: tr(t, 'settings.toolRepair.description', ''),
              field: toolRepair,
              disabled: disabled,
              onChange: function (next) { edit('toolRepair', String(next)) },
              onReset: function () { reset('toolRepair') },
            }),
            h(ToggleField, {
              key: 'toolRepairJson',
              t: t,
              title: tr(t, 'settings.toolRepairJson.title', '参数 JSON 损坏自动重发'),
              description: tr(t, 'settings.toolRepairJson.description', ''),
              field: toolRepairJson,
              disabled: disabled || toolRepair.text === 'false',
              onChange: function (next) { edit('toolRepairJson', String(next)) },
              onReset: function () { reset('toolRepairJson') },
            }),
            h('button', {
              key: 'advanced',
              type: 'button',
              className: 'wdxs-advanced',
              'aria-expanded': toolAdvanced,
              onClick: function () { setToolAdvanced(function (value) { return !value }) },
            }, toolAdvanced ? tr(t, 'settings.advancedHide', '收起高级设置') : tr(t, 'settings.advanced', '高级（一般不用改）')),
            toolAdvanced
              ? h('div', { key: 'advancedFields' }, [
                  h(SelectField, {
                    key: 'toolRepairLang',
                    t: t,
                    title: tr(t, 'settings.toolRepairLang.title', '修复提示语言'),
                    description: tr(t, 'settings.toolRepairLang.description', ''),
                    options: toolRepairLangOptions,
                    value: toolRepairLang.text || 'zh',
                    overridden: toolRepairLang.overridden === true,
                    disabled: disabled || toolRepair.text === 'false',
                    onChange: function (next) { edit('toolRepairLang', next) },
                    onReset: function () { reset('toolRepairLang') },
                  }),
                  h(NumberField, {
                    key: 'toolRepairMaxCorrections',
                    t: t,
                    title: tr(t, 'settings.toolRepairMaxCorrections.title', '每轮最多纠正次数'),
                    description: tr(t, 'settings.toolRepairMaxCorrections.description', ''),
                    field: toolRepairMaxCorrections,
                    min: 0,
                    max: 10,
                    step: 1,
                    disabled: disabled || toolRepair.text === 'false',
                    onChange: function (next) { edit('toolRepairMaxCorrections', next) },
                    onReset: function () { reset('toolRepairMaxCorrections') },
                  }),
                  h(ToggleField, {
                    key: 'toolRepairDebugLog',
                    t: t,
                    title: tr(t, 'settings.toolRepairDebugLog.title', '诊断日志'),
                    description: tr(t, 'settings.toolRepairDebugLog.description', ''),
                    field: toolRepairDebugLog,
                    disabled: disabled || toolRepair.text === 'false',
                    onChange: function (next) { edit('toolRepairDebugLog', String(next)) },
                    onReset: function () { reset('toolRepairDebugLog') },
                  }),
                ])
              : null,
          ]),
          h('div', { key: 'reply', className: 'wdxs-group' }, [
            h('div', { key: 'head', className: 'wdxs-groupHead' }, tr(t, 'reply.group.reply', '回复方式')),
            h(SelectField, {
              key: 'verbosity',
              t: t,
              title: tr(t, 'reply.verbosity.title', '输出详细程度'),
              description: tr(t, 'reply.verbosity.description', ''),
              options: verbosityOptions,
              value: verbosity.text || 'low',
              overridden: verbosity.overridden === true,
              disabled: disabled,
              onChange: function (next) { edit('verbosity', next) },
              onReset: function () { reset('verbosity') },
            }),
            h(SelectField, {
              key: 'style',
              t: t,
              title: tr(t, 'reply.style.title', '回复风格'),
              description: tr(t, 'reply.style.description', ''),
              options: styleOptions,
              value: style.text,
              overridden: style.overridden === true,
              disabled: disabled,
              onChange: function (next) { edit('style', next) },
              onReset: function () { reset('style') },
            }),
            h(ToggleField, {
              key: 'eli5',
              t: t,
              title: tr(t, 'reply.eli5.title', 'ELI5 模式'),
              description: tr(t, 'reply.eli5.description', ''),
              field: eli5,
              disabled: disabled,
              onChange: function (next) { edit('eli5', String(next)) },
              onReset: function () { reset('eli5') },
            }),
            h(ToggleField, {
              key: 'actionable',
              t: t,
              title: tr(t, 'reply.actionable.title', '便于行动'),
              description: tr(t, 'reply.actionable.description', ''),
              field: actionable,
              disabled: disabled,
              onChange: function (next) { edit('actionable', String(next)) },
              onReset: function () { reset('actionable') },
            }),
            h(CustomTextField, {
              key: 'custom',
              t: t,
              title: tr(t, 'reply.custom.title', '自定义指令'),
              description: tr(t, 'reply.custom.description', ''),
              placeholder: tr(t, 'reply.custom.placeholder', ''),
              field: customInstructions,
              disabled: disabled,
              onChange: function (next) { edit('customInstructions', next) },
              onReset: function () { reset('customInstructions') },
            }),
          ]),
          h('div', { key: 'potato', className: 'wdxs-group' }, [
            h('div', { key: 'head', className: 'wdxs-groupHead' }, tr(t, 'settings.group.workstyle', '工作方式')),
            h(ToggleField, {
              key: 'potatoSister',
              t: t,
              title: tr(t, 'potato.title', '土豆姐模式'),
              description: tr(t, 'potato.description', ''),
              field: potatoSister,
              disabled: disabled,
              onChange: function (next) { edit('potatoSister', String(next)) },
              onReset: function () { reset('potatoSister') },
            }),
            h('div', {
              key: 'note',
              className: 'wdxs-desc',
              style: { paddingBottom: '16px' },
            }, tr(t, 'potato.note', '')),
          ]),
        ]),
      ])
    }

    // ------------------------------------------------------- 顾问模式 UI

    /** 顾问状态按会话隔离：A 开、B 关互不影响。芯片的状态点订阅自己会话的条目。 */
    var advisorCatalogInflight = new Set()
    var advisorStatusEntries = Object.create(null)
    var advisorStatusListeners = new Set()
    var advisorActiveSession = ''
    var advisorActiveSessionListeners = new Set()

    function advisorStatusEntry(sessionId) {
      var key = typeof sessionId === 'string' ? sessionId : ''
      if (advisorStatusEntries[key] === undefined) {
        advisorStatusEntries[key] = { payload: null, failed: false, key: '', cache: null }
      }
      return advisorStatusEntries[key]
    }

    function advisorStatusSnapshot(sessionId) {
      var entry = advisorStatusEntry(sessionId)
      if (entry.cache !== null) return entry.cache
      var payload = entry.payload
      var selected = payload && payload.selected ? payload.selected : null
      entry.cache = {
        hasData: payload !== null,
        failed: entry.failed,
        enabled: payload && typeof payload.enabled === 'boolean' ? payload.enabled : false,
        selectedName: advisorSelectedName(selected),
        // 选了顾问、但它和主模型是同一个（或同属 DeepSeek 系）时不会审阅；
        // 芯片和状态行必须说出来，否则看起来「开着」实际一次都没跑。
        sameAsMain: Boolean(selected && selected.sameAsMain === true),
      }
      return entry.cache
    }

    function advisorStatusNotify(sessionId) {
      var listeners = Array.from(advisorStatusListeners)
      for (var index = 0; index < listeners.length; index += 1) listeners[index](sessionId)
    }

    /** 设置页没有会话上下文：记住最近挂载的会话，用它来定位「当前会话」。 */
    function noteAdvisorActiveSession(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '' || sessionId === advisorActiveSession) return
      advisorActiveSession = sessionId
      var listeners = Array.from(advisorActiveSessionListeners)
      for (var index = 0; index < listeners.length; index += 1) listeners[index]()
    }

    var advisorStatusStore = {
      set: function (sessionId, payload) {
        var entry = advisorStatusEntry(sessionId)
        var enabled = payload && typeof payload.enabled === 'boolean' ? payload.enabled : false
        var selected = payload && payload.selected ? payload.selected : null
        var name = advisorSelectedName(selected)
        var sameAsMain = Boolean(selected && selected.sameAsMain === true)
        var key = enabled + '|' + sameAsMain + '|' + (selected ? [selected.provider || '', selected.model || '', name].join('|') : '')
        var changed = entry.key !== key || entry.failed === true || entry.payload !== payload
        entry.payload = payload || null
        if (!changed) return
        entry.key = key
        entry.failed = false
        entry.cache = null
        advisorStatusNotify(typeof sessionId === 'string' ? sessionId : '')
      },
      /** 目录读不出来且还没有旧数据时，让芯片显示失败态并留一个重试入口。 */
      setFailed: function (sessionId) {
        var entry = advisorStatusEntry(sessionId)
        if (entry.failed || entry.payload !== null) return
        entry.failed = true
        entry.cache = null
        advisorStatusNotify(typeof sessionId === 'string' ? sessionId : '')
      },
      lastPayload: function (sessionId) {
        return advisorStatusEntry(sessionId).payload
      },
      subscribe: function (listener) {
        advisorStatusListeners.add(listener)
        return function () { advisorStatusListeners.delete(listener) }
      },
    }

    function useAdvisorStatus(sessionId) {
      var subscribe = React.useCallback(function (notify) {
        return advisorStatusStore.subscribe(notify)
      }, [])
      var getSnapshot = React.useCallback(function () { return advisorStatusSnapshot(sessionId) }, [sessionId])
      return React.useSyncExternalStore(subscribe, getSnapshot, function () { return advisorStatusSnapshot(sessionId) })
    }

    /**
     * 顾问状态常驻组件：不渲染可见内容，负责两件事——
     * 1. 目录还没拉过时自己拉一次，填全局顾问状态 store（状态芯片、选择浮层共享）；
     * 2. 挂上顾问这一组的样式。composer 上的状态芯片和选择浮层都靠它。
     */
    function AdvisorStyleHost(props) {
      // 目录按主模型过滤，主模型是会话级的：请求必须带上 sessionId，
      // 让 Host 用这条会话的模型而不是部署默认模型来过滤。
      var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      var status = useAdvisorStatus(sessionId)

      // 这是当前会话唯一的常驻挂载点；把当前会话记给设置页用。
      useEffect(function () {
        noteAdvisorActiveSession(sessionId)
      }, [sessionId])

      // 目录还没拉过就自己拉一次填这条会话的 store（芯片只读 store，不打开浮层也得有数据）。
      // inflight 按会话防重复：StrictMode 双挂载/重渲染时只发一次。
      useEffect(function () {
        if (sessionId === '') return undefined
        if (advisorCatalogInflight.has(sessionId) || advisorStatusStore.lastPayload(sessionId) !== null) return undefined
        advisorCatalogInflight.add(sessionId)
        var alive = true
        function finish(data) {
          advisorCatalogInflight.delete(sessionId)
          if (!alive) return
          advisorStatusStore.set(sessionId, data)
        }
        function fail(failure) {
          advisorCatalogInflight.delete(sessionId)
          // 有旧数据就继续显示旧状态；一次都没成功过才让芯片进失败态（点一下重试）。
          if (alive) advisorStatusStore.setFailed(sessionId)
          if (typeof console !== 'undefined' && console.error) {
            console.error('[wdx-advisor-status] catalog 拉取失败:', failure)
          }
        }
        requestAdvisor({ action: 'catalog', sessionId: sessionId }).then(finish).catch(fail)
        return function () { alive = false }
      }, [status && status.hasData, sessionId])

      // 主模型是会话级的，切换后「顾问是否和主模型相同」会变；目录只拉一次不够，
      // 这里每分钟用便宜的 status 轮询校正开关/选择/同模型标记，组目录沿用旧的那份。
      useEffect(function () {
        if (sessionId === '') return undefined
        var alive = true
        var timer = setInterval(function () {
          requestAdvisor({ action: 'status', sessionId: sessionId }).then(function (data) {
            if (!alive) return
            var previous = advisorStatusStore.lastPayload(sessionId)
            if (previous && Array.isArray(previous.groups) && previous.groups.length > 0) {
              data = Object.assign({}, data, { groups: previous.groups })
            }
            advisorStatusStore.set(sessionId, data)
          }).catch(function () {
            /* 状态轮询失败保留旧值，下一次再试 */
          })
        }, 60000)
        return function () {
          alive = false
          clearInterval(timer)
        }
      }, [sessionId])

      // 组件本身不渲染可见内容，只把这一组的样式挂进 DOM，芯片和浮层才有人管。
      return h(PluginStyles, { key: 'style', scope: 'advisor' })
    }

    /** 顾问选择器的打开状态：输入框旁的「顾问」芯片负责打开，浮层负责渲染。 */
    var advisorPickerStore = {
      open: false,
      listeners: new Set(),
      set: function (open) {
        if (this.open === open) return
        this.open = open
        var listeners = Array.from(this.listeners)
        for (var index = 0; index < listeners.length; index += 1) listeners[index]()
      },
      subscribe: function (listener) {
        this.listeners.add(listener)
        var self = this
        return function () { self.listeners.delete(listener) }
      },
    }

    /** 打开顾问选择浮层（芯片点击调用）。 */
    function openAdvisorPicker() {
      advisorPickerStore.set(true)
    }

    /** 芯片既是入口也是开关：再点一下关掉浮层。 */
    function toggleAdvisorPicker() {
      advisorPickerStore.set(!advisorPickerStore.open)
    }


    var CHECK = primitives && primitives.IconCheckOutlineRegular
    var CHEVRON_RIGHT = primitives && primitives.IconChevronRightOutlineRegular

    function useAdvisorPickerOpen() {
      if (typeof React.useSyncExternalStore !== 'function') {
        var pair = useState(advisorPickerStore.open)
        useEffect(function () {
          return advisorPickerStore.subscribe(function () { pair[1](advisorPickerStore.open) })
        }, [])
        return pair[0]
      }
      return React.useSyncExternalStore(
        function (notify) { return advisorPickerStore.subscribe(notify) },
        function () { return advisorPickerStore.open },
        function () { return false },
      )
    }

    function advisorErrorText(failure, t) {
      if (failure && failure.code === 'route-missing') {
        return tr(t, 'advisor.routeMissing', '顾问选择路由还没加载：在插件管理页把插件关掉再打开即可重载，不用重启 DSH。')
      }
      return String((failure && failure.message) || failure)
    }

    function advisorSelectedName(selected) {
      if (!selected || typeof selected.model !== 'string' || selected.model === '') return ''
      return typeof selected.name === 'string' && selected.name !== '' ? selected.name : selected.model
    }

    /**
     * 状态芯片要显示什么。顾问选择已经完全从模型菜单里拆出来，这颗芯片就是唯一的
     * 入口和状态显示：目录还没回来时返回 null（避免闪一个错的状态），之后一直显示。
     * - 开着、选了模型：蓝点 + 模型名
     * - 开着、还没选：橙点 + 「未选」
     * - 关着：灰点 + 模型名（或「未启用」，点了可以选模型/查看）
     * - 目录读取失败且没有旧数据：红点 + 「读取失败」，点一下重试
     * @param {{hasData: boolean, failed?: boolean, enabled: boolean, selectedName: string}|null} status 顾问状态快照
     * @param {Function} t 当前 locale 的翻译函数
     * @returns {{state: 'on'|'unselected'|'off', value: string, title: string}|null}
     */
    function advisorChipView(status, t) {
      if (!status) return null
      if (status.hasData !== true) {
        if (status.failed !== true) return null
        return {
          state: 'error',
          showLabel: true,
          value: tr(t, 'advisor.chipFailed', '读取失败'),
          title: tr(t, 'advisor.chipFailedTitle', '顾问目录读取失败；点一下重试'),
        }
      }
      var on = status.enabled === true
      var name = typeof status.selectedName === 'string' ? status.selectedName : ''
      if (on && name !== '' && status.sameAsMain === true) {
        return {
          state: 'same',
          showLabel: true,
          value: name,
          title: tr(t, 'advisor.chipSameMain', '当前顾问和主模型是同一个模型，不会审阅；点一下换一个'),
        }
      }
      var state = on ? (name === '' ? 'unselected' : 'on') : 'off'
      // 开着但没选模型时是「未选顾问」，不是「不用顾问」：后者是用户明确选择，
      // 会把「还没配」误读成「已经选了 No advisor」。关着才说「未启用」。
      var value = name !== ''
        ? name
        : (on ? tr(t, 'advisor.unselected', '未选顾问') : tr(t, 'advisor.disabled', '未启用'))
      var showLabel = name !== '' || !on
      var title = !on
        ? (name === ''
            ? tr(t, 'advisor.chipOffEmpty', '顾问已关闭、还没选模型；点一下选顾问（在设置页打开当前会话的开关后才会审阅）')
            : tr(t, 'advisor.chipOff', '顾问已关闭；点一下查看已选的顾问'))
        : (name === ''
            ? tr(t, 'advisor.chipPick', '顾问已开启，还没选模型；点一下选顾问')
            : trf(t, 'advisor.chipCurrent', { model: name }, '当前顾问：' + name + '；点一下换'))
      return { state: state, showLabel: showLabel, value: value, title: title }
    }

    /**
     * composer 工具行里的顾问状态芯片：顾问选择的唯一入口，常驻在模型选择器左边。
     * 点一下打开选择浮层；状态（开没开、选了哪个模型）不用打开任何菜单就看得到。
     */
    function AdvisorStatusChip(props) {
      var t = props.t
      // conversation.input.right 是会话级 slot，标准 props 自带 sessionId。
      var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      useEffect(function () {
        noteAdvisorActiveSession(sessionId)
      }, [sessionId])
      var status = useAdvisorStatus(sessionId)
      var view = advisorChipView(status, t)
      if (view === null) return null
      return h('button', {
        type: 'button',
        className: 'wdxa-chip',
        'data-wdx-advisor-chip': true,
        'aria-haspopup': 'dialog',
        'aria-label': view.title,
        title: view.title,
        'data-state': view.state,
        onClick: function () { toggleAdvisorPicker() },
      }, [
        h('span', { key: 'expanded', className: 'wdxa-chipExpanded' }, [
          h('span', { key: 'dot', className: 'wdxa-chipDot', 'data-state': view.state }),
          view.showLabel
            ? h('span', { key: 'label', className: 'wdxa-chipLabel' }, tr(t, 'advisor.rowLabel', '顾问'))
            : null,
          h('span', { key: 'name', className: 'wdxa-chipName', 'data-state': view.state }, view.value),
        ]),
        h('span', { key: 'compact', className: 'wdxa-chipCompact' }, [
          h('span', { key: 'inner', className: 'wdxa-chipCompactInner' }, [
            h('svg', {
              key: 'icon',
              className: 'wdxa-chipIcon',
              width: 16,
              height: 16,
              viewBox: '0 0 16 16',
              fill: 'none',
              'aria-hidden': true,
              'focusable': false,
            }, [
              h('path', {
                key: 'bubble',
                d: 'M3 3.2h10v6.6H7.4L4.2 12.4v-2.6H3z',
                stroke: 'currentColor',
                strokeWidth: 1.4,
                strokeLinejoin: 'round',
              }),
              h('path', {
                key: 'spark',
                d: 'M11.4 5.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5z',
                fill: 'currentColor',
              }),
            ]),
            h('span', { key: 'dot', className: 'wdxa-chipDot wdxa-chipDotCompact', 'data-state': view.state }),
          ]),
        ]),
      ])
    }

    /**
     * 顾问选择浮层。
     *
     * 顾问选择已经完全从模型菜单里拆出来：芯片点击直接打开这里，不再经过模型
     * 菜单。浮层挂在输入框 overlay 槽上，用绝对定位的卡片，不依赖父级裁剪；
     * 具体贴哪一侧、朝上还是朝下由下面的布局 effect 决定。
     */
    function AdvisorPicker(props) {
      var t = props.t
      var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      var open = useAdvisorPickerOpen()
      // 只拿本会话缓存的目录；不要用别的会话的选择闪一下。
      var payloadState = useState(advisorStatusStore.lastPayload(sessionId))
      var payload = payloadState[0]
      var setPayload = payloadState[1]
      var loadingState = useState(false)
      var loading = loadingState[0]
      var setLoading = loadingState[1]
      var savingState = useState(false)
      var saving = savingState[0]
      var setSaving = savingState[1]
      var errorState = useState(null)
      var error = errorState[0]
      var setError = errorState[1]
      var cardRef = useRef(null)
      var backdropRef = useRef(null)
      // 弹层是三态两级结构（宿主模型选择器同款）：top 只有「模型」「推理等级」
      // 两行入口；model/reasoning 是各自的二级列表。top → model/reasoning → top。
      var viewState = useState('top')
      var view = viewState[0]
      var setView = viewState[1]

      // 弹层要贴着触发它的顾问芯片：视线就在芯片上；弹层跑到屏幕顶上会被
      // 会话内容压住，第一项也够不着。overlay 槽是输入框卡片顶边一条 0 高度锚点，浮层自己
      // 定位；这里用锚点 + 芯片两个 rect（同一套视口坐标）算出相对锚点
      // 的 right / top / bottom，不用 position:fixed，免得被祖先的
      // transform 或 backdrop-filter 拽成另一个坐标系。
      // 芯片找不到时退回「锚点两侧空间」：上方够 200px 就向上，否则向下。
      useLayoutEffect(function () {
        if (!open) return undefined
        var node = cardRef.current
        var backdrop = backdropRef.current
        if (!node || !backdrop) return undefined

        function findTrigger() {
          if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null
          // 触发入口就是 composer 工具行里的顾问芯片，优先贴着它定位；
          // 拿不到时退回模型选择器（弹层至少还在输入框右下角）。
          var chips = document.querySelectorAll('[data-wdx-advisor-chip]')
          if (chips && chips.length > 0 && chips[0]) return chips[0]
          var cards = document.querySelectorAll('[data-composer-card]')
          for (var index = 0; index < cards.length; index += 1) {
            var card = cards[index]
            if (!card || typeof card.querySelector !== 'function') continue
            var label = card.querySelector('[data-model-id]')
            if (!label) continue
            if (typeof label.closest === 'function') {
              var button = label.closest('button')
              if (button) return button
            }
            return label
          }
          return null
        }

        function place() {
          var height = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 0
          var width = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 0
          var anchor = typeof backdrop.getBoundingClientRect === 'function' ? backdrop.getBoundingClientRect() : null
          var trigger = findTrigger()
          var chip = trigger && typeof trigger.getBoundingClientRect === 'function' ? trigger.getBoundingClientRect() : null

          // 先清掉上一次的方向与尺寸，避免窗口缩放后叠加。
          backdrop.classList.remove('wdxa-backdropBelow')
          node.style.position = ''
          node.style.left = ''
          node.style.right = ''
          node.style.top = ''
          node.style.bottom = ''
          node.style.width = ''
          node.style.transform = ''

          if (anchor && chip && height > 0 && width > 0 && chip.top > 0) {
            var cardWidth = Math.min(260, Math.max(200, width - 24))
            // 右边缘对齐芯片，但不越出输入框卡片和窗口。
            var rightEdge = Math.min(chip.right, anchor.right - 8)
            rightEdge = Math.max(rightEdge, anchor.left + 8 + cardWidth)
            var aboveRoom = Math.max(0, Math.min(chip.top - 12, anchor.top - 12))
            var belowRoom = Math.max(0, height - chip.bottom - 12)
            var flip = aboveRoom < 240 && belowRoom > aboveRoom
            // right/top/bottom 只在绝对定位下生效；卡片脱离 flex 行，
            // 位置完全由下面这几个值决定。先设 position，再读 offsetParent
            // ——绝对定位的偏量以它的 padding box 为准，不一定是 overlay 锚点。
            node.style.position = 'absolute'
            node.style.width = cardWidth + 'px'
            node.style.left = 'auto'
            node.style.maxHeight = Math.max(160, Math.min(520, flip ? belowRoom : aboveRoom)) + 'px'
            var host = node.offsetParent || backdrop
            var hostBox = typeof host.getBoundingClientRect === 'function' ? host.getBoundingClientRect() : anchor
            node.style.right = Math.max(8, hostBox.right - rightEdge) + 'px'
            if (flip) node.style.top = (chip.bottom + 8 - hostBox.top) + 'px'
            else node.style.bottom = (hostBox.bottom - (chip.top - 8)) + 'px'
            return
          }

          // 退回锚点两侧空间：锚点 0 高度，rect.bottom 即 rect.top。
          var top = anchor ? Math.max(0, anchor.top) : 0
          var above = Math.max(0, top - 16)
          var below = height > 0 ? Math.max(0, height - top - 16) : 0
          var fallbackFlip = above < 200 && below > above
          node.style.maxHeight = Math.max(160, Math.min(520, fallbackFlip ? below : above)) + 'px'
          backdrop.classList.toggle('wdxa-backdropBelow', fallbackFlip)
        }

        place()
        var onResize = function () { place() }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('resize', onResize)
        }
        return function () {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', onResize)
          }
        }
      }, [open, payload])

      useEffect(function () {
        if (!open) return undefined
        var alive = true
        setLoading(true)
        setError(null)
        requestAdvisor({ action: 'catalog', sessionId: sessionId }).then(function (data) {
          if (!alive) return
          advisorStatusStore.set(sessionId, data)
          setPayload(data)
          setLoading(false)
        }).catch(function (failure) {
          if (!alive) return
          setLoading(false)
          setError(advisorErrorText(failure, t))
        })
        return function () { alive = false }
      }, [open, sessionId])

      useEffect(function () {
        if (!open) {
          // 关掉时复位视图：下次打开从 top（两行入口）开始，不会停在二级页。
          setView('top')
          return undefined
        }
        function onKey(event) {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          // 二级页先按 Esc 回 top，再按一次才关弹层（宿主菜单同款习惯）。
          if (view !== 'top') { setView('top'); return }
          advisorPickerStore.set(false)
        }
        function onPointerDown(event) {
          // 点卡片外就关（菜单同款约定）；卡片内由选项自己的 onClick 处理。
          // 点芯片不算「外面」：交给芯片自己切换，否则会先关后开、永远关不掉。
          if (event.target && event.target.closest
            && (event.target.closest('.wdxa-card') || event.target.closest('[data-wdx-advisor-chip]'))) return
          advisorPickerStore.set(false)
        }
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('pointerdown', onPointerDown, true)
        return function () {
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('pointerdown', onPointerDown, true)
        }
      }, [open, view])

      if (!open) return null

      function choose(provider, model) {
        if (saving) return
        setSaving(true)
        setError(null)
        // 会话级选择只写本地偏好，不碰设置表单的 Config，所以不用先flush暂存表单。
        requestAdvisor({ action: 'set', provider: provider, model: model, sessionId: sessionId }).then(function (data) {
          advisorStatusStore.set(sessionId, data)
          setPayload(data)
          setSaving(false)
          if (data && data.persisted === false) {
            setError(tr(t, 'advisor.persistFailed', '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限后重试。'))
            return
          }
          // 选完模型回到 top 两行入口：模型行立刻显示新选的模型名。
          setView('top')
        }).catch(function (failure) {
          setSaving(false)
          setError(advisorErrorText(failure, t))
        })
      }

      // 思考强度：和模型选择同一套「即时生效、不关弹层」的写法，选完回到
      // top——两行入口都刷新，能顺带确认模型和档位各自的状态。
      function chooseReasoning(reasoning) {
        if (saving) return
        setSaving(true)
        setError(null)
        requestAdvisor({ action: 'set-reasoning', reasoning: reasoning, sessionId: sessionId }).then(function (data) {
          advisorStatusStore.set(sessionId, data)
          setPayload(data)
          setSaving(false)
          if (data && data.persisted === false) {
            setError(tr(t, 'advisor.persistFailed', '选择生效了，但本地偏好写入失败；重启后会丢失。请检查磁盘/权限后重试。'))
            return
          }
          setView('top')
        }).catch(function (failure) {
          setSaving(false)
          setError(advisorErrorText(failure, t))
        })
      }

      var selected = payload && payload.selected ? payload.selected : null
      var selectedProvider = selected ? selected.provider : ''
      var selectedModel = selected ? selected.model : ''
      // 目录已由 Host 按主模型过滤：和主模型相同 / 主模型已是 DeepSeek 的同族模型不列。
      var groups = payload && Array.isArray(payload.groups) ? payload.groups : []
      var excluded = payload && Number.isFinite(Number(payload.excluded)) ? Number(payload.excluded) : 0
      var options = []

      // 「不用顾问」只在**明确写过**空选择时打勾：全新配置的 enabled=false
      // 只是「未启用」，不是用户做过选择；开着但没选模型更不该打勾。
      var noneSelected = selectedModel === '' && payload !== null
        && payload.enabled === false && payload.overridden === true
      options.push(h('button', {
        key: 'none',
        type: 'button',
        className: 'wdxa-option wdxa-optionSticky',
        disabled: saving,
        onClick: function () { choose('', '') },
      }, [
        h('span', { key: 'check', className: 'wdxa-check' }, noneSelected ? (CHECK ? h(CHECK) : '✓') : null),
        h('span', { key: 'name', className: 'wdxa-optionName' }, tr(t, 'advisor.none', '不用顾问')),
      ]))

      for (var groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
        var group = groups[groupIndex]
        if (!group || !Array.isArray(group.models)) continue
        for (var modelIndex = 0; modelIndex < group.models.length; modelIndex += 1) {
          var entry = group.models[modelIndex]
          if (!entry || typeof entry.id !== 'string' || entry.id === '') continue
          var active = selectedProvider === group.id && selectedModel === entry.id
          options.push(h('button', {
            key: group.id + '/' + entry.id,
            type: 'button',
            className: 'wdxa-option',
            disabled: saving,
            onClick: (function (provider, model) {
              return function () { choose(provider, model) }
            })(group.id, entry.id),
          }, [
            h('span', { key: 'check', className: 'wdxa-check' }, active ? (CHECK ? h(CHECK) : '✓') : null),
            h('span', { key: 'name', className: 'wdxa-optionName' }, entry.name || entry.id),
            h('span', { key: 'provider', className: 'wdxa-optionProvider' }, group.name || group.id),
          ]))
        }
      }

      var modelCount = options.length - 1
      var listChildren = []
      if (loading && payload === null) {
        listChildren.push(h('div', { key: 'loading', className: 'wdxa-note' }, tr(t, 'advisor.loading', '正在读取模型目录…')))
      } else if (modelCount === 0) {
        listChildren.push(h('div', {
          key: 'empty',
          className: 'wdxa-note',
        }, excluded > 0
          ? tr(t, 'advisor.emptySameModel', '主模型已经是 DeepSeek，不用再选 DeepSeek 做顾问；换个别的模型再选。')
          : tr(t, 'advisor.empty', '暂无可用模型')))
      }
      for (var optionIndex = 0; optionIndex < options.length; optionIndex += 1) listChildren.push(options[optionIndex])
      var body = h('div', { key: 'list', className: 'wdxa-list' }, listChildren)

      // —— 推理等级视图 ——
      // 选项来自模型实际支持的档位（payload.reasoningSupported.efforts，host 用
      // resolveModelInfo 查的）；查不到时回落全部档位，host 的 review() 会兜底降级。
      var reasoningValue = payload && typeof payload.reasoning === 'string' ? payload.reasoning : ''
      var reasoningOverridden = payload && payload.reasoningOverridden === true
      var supported = payload && payload.reasoningSupported
        && Array.isArray(payload.reasoningSupported.efforts) && payload.reasoningSupported.efforts.length > 0
        ? payload.reasoningSupported.efforts.filter(function (id) {
            return typeof id === 'string' && ADVISOR_REASONING_VALUES.indexOf(id) !== -1
          })
        : null
      var reasoningLevels = supported !== null ? supported : ADVISOR_REASONING_VALUES
      var currentReasoningLabel = reasoningOverridden
        ? tr(t, 'advisor.reasoning.' + reasoningValue, reasoningValue)
        : tr(t, 'advisor.reasoningDefault', '默认')

      // 「默认」项：清掉本会话覆盖，回落到插件 Config/默认值。
      function defaultReasoningOption() {
        return h('button', {
          key: 'reasoning/default',
          type: 'button',
          className: 'wdxa-option',
          disabled: saving,
          onClick: function () { chooseReasoning('') },
        }, [
          h('span', { key: 'check', className: 'wdxa-check' }, !reasoningOverridden ? (CHECK ? h(CHECK) : '✓') : null),
          h('span', { key: 'name', className: 'wdxa-optionName' }, tr(t, 'advisor.reasoningDefault', '默认')),
          h('span', { key: 'provider', className: 'wdxa-optionProvider' },
            tr(t, 'settings.advisorReasoning.default', '跟随插件设置')),
        ])
      }

      // 二级视图：推理等级选项列表（「默认」+ 模型支持的档位）。
      // 头部有「‹ 选择顾问」返回行；点外面/再点芯片/Esc 也回一级。
      var reasoningChildren = [defaultReasoningOption()]
      for (var levelIndex = 0; levelIndex < reasoningLevels.length; levelIndex += 1) {
        var level = reasoningLevels[levelIndex]
        var levelActive = reasoningOverridden && reasoningValue === level
        reasoningChildren.push(h('button', {
          key: 'reasoning/level/' + level,
          type: 'button',
          className: 'wdxa-option',
          disabled: saving,
          onClick: (function (value) {
            return function () { chooseReasoning(value) }
          })(level),
        }, [
          h('span', { key: 'check', className: 'wdxa-check' }, levelActive ? (CHECK ? h(CHECK) : '✓') : null),
          h('span', { key: 'name', className: 'wdxa-optionName' }, tr(t, 'advisor.reasoning.' + level, level)),
        ]))
      }
      var reasoningBody = h('div', { key: 'reasoningList', className: 'wdxa-list' }, reasoningChildren)

      // —— top 视图：宿主模型选择器同款两行入口 ——
      // 「模型」行显示当前顾问模型名（没选则「未选顾问」），点进 model 二级列表。
      var modelRowLabel = selected
        ? (selected.name || selected.model)
        : tr(t, 'advisor.unselected', '未选顾问')
      var modelRow = h('button', {
        key: 'modelRow',
        type: 'button',
        className: 'wdxa-entryRow',
        disabled: saving || loading,
        onClick: function () { setView('model') },
      }, [
        h('span', { key: 'label', className: 'wdxa-entryLabel' }, tr(t, 'advisor.modelLabel', '模型')),
        h('span', { key: 'value', className: 'wdxa-entryValue' }, modelRowLabel),
        h('span', { key: 'chevron', className: 'wdxa-entryChevron' }, CHEVRON_RIGHT ? h(CHEVRON_RIGHT) : '›'),
      ])
      // 「推理等级」行显示当前档位（未覆盖时「默认」），点进 reasoning 二级列表。
      // 没选顾问模型时置灰并提示先选模型。
      var reasoningRow = h('button', {
        key: 'reasoningRow',
        type: 'button',
        className: 'wdxa-entryRow',
        disabled: saving || loading || selectedModel === '',
        title: selectedModel === '' ? tr(t, 'advisor.reasoningNeedModel', '先选顾问模型，再设思考强度') : '',
        onClick: function () { setView('reasoning') },
      }, [
        h('span', { key: 'label', className: 'wdxa-entryLabel' }, tr(t, 'advisor.reasoningLabel', '推理等级')),
        h('span', { key: 'value', className: 'wdxa-entryValue' }, selectedModel === '' ? '—' : currentReasoningLabel),
        h('span', { key: 'chevron', className: 'wdxa-entryChevron' }, CHEVRON_RIGHT ? h(CHEVRON_RIGHT) : '›'),
      ])
      var topBody = h('div', { key: 'topList', className: 'wdxa-list' }, [modelRow, reasoningRow])

      var isTop = view === 'top'
      var listBody = view === 'model' ? body : (view === 'reasoning' ? reasoningBody : topBody)
      var backRow = !isTop
        ? h('button', {
            key: 'backRow',
            type: 'button',
            className: 'wdxa-backRow',
            disabled: saving,
            onClick: function () { setView('top') },
          }, [
            h('span', { key: 'arrow', className: 'wdxa-entryChevron' }, '‹'),
            view === 'model' ? tr(t, 'advisor.backToAdvisor', '选择顾问') : tr(t, 'advisor.reasoningBack', '选择顾问'),
          ])
        : null
      var headerTitle = isTop
        ? tr(t, 'advisor.title', '选择顾问')
        : (view === 'model' ? tr(t, 'advisor.modelListTitle', '选择顾问模型') : tr(t, 'advisor.reasoningTitle', '顾问推理等级'))
      var headerHint = isTop
        ? tr(t, 'advisor.hint', '建议选更强的模型')
        : (view === 'model'
          ? tr(t, 'advisor.hint', '建议选更强的模型')
          : (selectedModel === ''
            ? tr(t, 'advisor.reasoningNeedModel', '先选顾问模型，再设思考强度')
            : trf(t, 'advisor.reasoningHint', { model: selectedModel }, '为 {model} 选择思考强度；默认跟随插件设置。')))

      return h(React.Fragment, null,
        h(PluginStyles, { key: 'style', scope: 'advisor' }),
        h('div', {
          key: 'backdrop',
          ref: backdropRef,
          className: 'wdxa-backdrop',
        }, h('div', {
          key: 'card',
          ref: cardRef,
          className: 'wdxa-card',
          role: 'dialog',
        'aria-label': headerTitle,
      }, [
        h('div', { key: 'head', className: 'wdxa-head' }, [
          h('span', { key: 'title', className: 'wdxa-title' }, headerTitle),
          h('span', { key: 'hint', className: 'wdxa-hint' }, headerHint),
        ]),
        error !== null ? h('div', { key: 'error', className: 'wdxa-error' }, error) : null,
        backRow,
        listBody,
      ])))
    }

    // ---------------------------------------------------------------- apply

    var name = 'wdx-relief'
    var inject = ['slots', 'configForms', 'locale', 'sidebarRight', 'sidebarRightTabs', 'modelDirectories', 'sessions']

    function apply(ctx) {
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en })
      }, 'wdx-relief: dictionaries')

      var form = ctx.configForms.get(NS)
      var settings = createSettingsModel(form)

      /**
       * 顾问开关/模型选择会即时写插件 Config；如果设置页还有暂存的改动，先保存它们。
       * 外部写 Config 会让 SettingsFormModel 的基线过期，之后点「保存」会一直冲突。
       */
      async function savePendingSettings() {
        var shell = settings.model.shell()
        if (!shell || shell.dirty !== true) return true
        try {
          await settings.model.save()
        } catch (error) {
          return false
        }
        var after = settings.model.shell()
        return !after || (after.failed !== true && after.dirty !== true)
      }
      ctx.effect(function () {
        return function () { settings.model.dispose() }
      }, 'wdx-relief: settings form')

      // 预测组件只需要只读的配置快照；配置页使用上面的暂存 model。
      var formSource = {
        getSnapshot: function () { return form.getSnapshot() },
        subscribe: function (listener) { return form.subscribe(listener) },
      }

      var boundT = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : function (key) { return key }

      /** 打开右侧 WDX Relief 面板；params 可选，用来落到指定筛选。 */
      function openReliefTab(params) {
        try {
          var sidebar = ctx.sidebarRight || (typeof ctx.get === 'function' ? ctx.get('sidebarRight') : undefined)
          if (sidebar && typeof sidebar.openTab === 'function') {
            sidebar.openTab(RELIEF_TAB, params ? { params: params } : undefined)
          }
        } catch (error) {
          console.warn('[wdx-relief] open panel failed', error)
        }
      }

      /**
       * 从输入框上方那一行跳到「会话回顾」。
       * 带上轮次：面板会展开这一轮、强制重读一次，并对齐行上正在显示的摘要，
       * 并把筛选切回默认（摘要 + 进度），行上的摘要才不会被筛掉。
       */
      function openProgressTab(turn) {
        var target = typeof turn === 'number' && turn > 0 ? Math.floor(turn) : 0
        if (target > 0) {
          openReliefTab({ wdxReliefTab: 'recaps', wdxRecapTurn: target })
        } else {
          openReliefTab({ wdxReliefTab: 'recaps', wdxRecapFilter: 'progress' })
        }
      }

      /** 顶栏入口：和 wdx-git 的按钮并排，点一下打开右侧面板。 */
      function HeaderReliefButton() {
        var label = boundT('panel.open')
        return h(React.Fragment, null,
          h('style', { key: 'wdx-relief-header-css', 'data-plugin-css': NS + ':header' }, HEADER_CSS),
          h('button', {
            type: 'button',
            className: 'wdxr-headerBtn',
            title: label,
            'aria-label': label,
            onClick: function () { openReliefTab() },
          }, h(ReliefIcon, { size: 16 })))
      }

      ctx.effect(function () {
        return ctx.sidebarRightTabs.register({
          id: RELIEF_TAB,
          kind: RELIEF_TAB,
          priority: 'extension',
          title: function () { return boundT('panel.title') },
          guide: [{
            id: 'wdx-relief',
            order: 35,
            title: function () { return boundT('panel.title') },
            description: function () { return boundT('panel.guide') },
            icon: ReliefIcon,
          }],
        })
      }, 'wdx-relief: sidebar page')

      // 顶栏按钮：order 12 紧跟在 wdx-git 的 11 后面。
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'wdx-relief',
          order: 12,
          label: function () { return boundT('panel.open') },
        }, HeaderReliefButton)
      })

      ctx.slots.inject('sidebar.right.pane.tab', function () {
        return ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: RELIEF_TAB,
          locale: NS,
          inject: function (sessionId) {
            var value = {}
            try {
              var snapshot = formSource.getSnapshot()
              if (snapshot && snapshot.value && typeof snapshot.value === 'object') value = snapshot.value
            } catch (error) {
              // 配置未就绪时按默认 Tab 处理。
            }
            var defaultTab = value.defaultTab === 'btw' ? 'btw' : (value.defaultTab === 'trace' ? 'trace' : 'recaps')
            var runningSource = null
            try {
              var binding = ctx.sessions && typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : null
              runningSource = binding && binding.session ? binding.session : null
            } catch (error) {
              runningSource = null
            }
            var hooks = { settings: formSource }
            if (runningSource !== null) hooks.running = runningSource
            return { sessionId: sessionId, defaultTab: defaultTab, readFeed: readTurnFeed, hooks: hooks }
          },
        }, function ReliefTabBody(props) {
          var tabInfo = props && typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
          var navigation = tabInfo && tabInfo.tab && tabInfo.tab.navigation ? tabInfo.tab.navigation : null
          var params = navigation && navigation.params && typeof navigation.params === 'object' ? navigation.params : null
          var running = props && typeof props.useRunning === 'function'
            ? props.useRunning(function (snapshot) { return Boolean(snapshot && snapshot.running) })
            : false
          var settings = props && typeof props.useSettings === 'function'
            ? props.useSettings(function (snapshot) { return snapshot })
            : undefined
          var configuredTurns = settings && settings.value ? Number(settings.value.pendingTurns) : 3
          var pendingTurns = Number.isFinite(configuredTurns) ? Math.max(1, Math.min(20, Math.round(configuredTurns))) : 3
          var settingsValue = settings && settings.value ? settings.value : {}
          return h(ReliefPanel, {
            sessionId: props && props.sessionId,
            t: props && props.t,
            running: running,
            summaryEnabled: settingsValue.recap !== false,
            progressEnabled: settingsValue.recapProgress !== false,
            modelDirectories: ctx.modelDirectories,
            defaultTab: props && props.defaultTab,
            readFeed: props && props.readFeed,
            requestedTab: params ? params.wdxReliefTab : undefined,
            requestedFilter: params ? params.wdxRecapFilter : undefined,
            requestedTurn: params && typeof params.wdxRecapTurn === 'number' ? params.wdxRecapTurn : 0,
            requestedRevision: navigation && typeof navigation.revision === 'number' ? navigation.revision : 0,
          })
        })
      })

      ctx.slots.inject('conversation.input.overlay', function () {
        return ctx.slots.register({
          name: 'conversation.input.overlay',
          id: 'wdx-prediction',
          order: 50,
          locale: NS,
          inject: function (sessionId) {
            return { sessionId: sessionId, hooks: { settings: formSource } }
          },
        }, PredictionOverlay)
      })

      ctx.slots.inject('conversation.input.overlay', function () {
        return ctx.slots.register({
          name: 'conversation.input.overlay',
          id: 'wdx-advisor-picker',
          order: 60,
          locale: NS,
          inject: function (sessionId) {
            return { sessionId: sessionId, flushSettings: savePendingSettings }
          },
        }, AdvisorPicker)
      })

      // composer 工具行里的顾问状态芯片：模型选择器左边常驻，不打开菜单也看得到状态。
      ctx.slots.inject('conversation.input.right', function () {
        return ctx.slots.register({
          name: 'conversation.input.right',
          id: 'wdx-advisor-chip',
          order: 40,
          locale: NS,
          // 状态按会话存；显式注入，别依赖宿主是否把 sessionId 当标准 props 传过来。
          inject: function (sessionId) { return { sessionId: sessionId } },
        }, AdvisorStatusChip)
      })

      // 顾问状态常驻组件：目录预热进全局 store，并挂上顾问这一组的样式
      // （状态芯片和选择浮层都靠它，不能只依赖浮层打开时的那份）。
      ctx.slots.inject('conversation.input.overlay', function () {
        return ctx.slots.register({
          name: 'conversation.input.overlay',
          id: 'wdx-advisor-status',
          order: 55,
          locale: NS,
          inject: function (sessionId) {
            return { sessionId: sessionId }
          },
        }, AdvisorStyleHost)
      })

      // 一行固定放在输入框上方（input.dock）。
      function readJobsService() {
        try {
          return typeof ctx.get === 'function' ? ctx.get('jobs') : undefined
        } catch (error) {
          return undefined
        }
      }

      function readTurnFeed(sessionId) {
        try {
          var binding = ctx.sessions && typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : undefined
          return binding && binding.eventSource
        } catch (error) {
          return undefined
        }
      }

      function registerTurnLine(slot, id) {
        ctx.slots.inject(slot, function () {
          return ctx.slots.register({
            name: slot,
            id: id,
            order: 30,
            locale: NS,
            inject: function (sessionId) {
              return {
                sessionId: sessionId,
                readFeed: readTurnFeed,
                readJobs: readJobsService,
                openProgress: openProgressTab,
                hooks: { settings: formSource },
              }
            },
          }, TurnRecapDock)
        })
      }

      registerTurnLine('conversation.input.dock', 'wdx-turn-line-above')

      /**
       * 设置页是 root slot，没有 sessionId。优先用宿主维护的当前会话（`uiSession`
       * 的主 binding），拿不到才退回「最近挂载的芯片会话」。否则设置页会把默认层
       * 当成当前会话：显示「不用顾问」，真正在跑的会话却还留着一条模型覆盖。
       */
      function currentUiSessionSource() {
        try {
          var uiSession = typeof ctx.get === 'function' ? ctx.get('uiSession') : undefined
          var current = uiSession && uiSession.adapter ? uiSession.adapter.current : null
          return current && typeof current.getSnapshot === 'function' ? current : null
        } catch (error) {
          return null
        }
      }
      function currentSessionId() {
        // 每次现取，不缓存：服务可能在这个插件 apply 之后才挂上。
        var source = currentUiSessionSource()
        if (source !== null) {
          try {
            var snap = source.getSnapshot()
            var key = snap && typeof snap.key === 'string' ? snap.key : ''
            if (key !== '') return key
          } catch (error) {
            /* fall through to the chip's last session */
          }
        }
        return advisorActiveSession
      }

      ctx.slots.inject('plugins.bundle.config', function () {
        return ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-wdx-relief',
          locale: NS,
          inject: function () {
            return {
              hooks: { settings: settings.store },
              ...settings.model.actions(),
              // 顾问开关/模型按一下就写本地会话偏好；先存暂存表单，避免外部写让表单基线过期。
              flushSettings: savePendingSettings,
              // 设置页是 root slot，没有会话上下文：先问宿主的当前会话，再用芯片会话兜底。
              activeSession: function () { return currentSessionId() },
              subscribeActiveSession: function (listener) {
                advisorActiveSessionListeners.add(listener)
                var source = currentUiSessionSource()
                var off = source !== null && typeof source.subscribe === 'function'
                  ? source.subscribe(function () { listener() })
                  : null
                return function () {
                  advisorActiveSessionListeners.delete(listener)
                  if (typeof off === 'function') off()
                }
              },
            }
          },
        }, BundleSettingsPage)
      })
    }

    exports.name = name
    exports.inject = inject
    exports.apply = apply
    exports.PredictionOverlay = PredictionOverlay
    exports.TurnRecapDock = TurnRecapDock
    exports.RecapDock = TurnRecapDock
    exports.deriveTurnView = deriveTurnView
    exports.formatDuration = formatDuration
    exports.compactDuration = compactDuration
    exports.lineSettings = lineSettings
    exports.groupRecapEntries = groupRecapEntries
    exports.recapGroupTime = recapGroupTime
    exports.progressEntryOf = progressEntryOf
    exports.jobProgressEntryOf = jobProgressEntryOf
    exports.jobProgressDueOf = jobProgressDueOf
    exports.jobGoalOf = turnGoalOf
    exports.turnGoalOf = turnGoalOf
    exports.jobDisplayName = jobDisplayName
    exports.liveJobsOf = liveJobsOf
    exports.jobOutputLine = jobOutputLine
    exports.jobOutputTail = jobOutputTail
    exports.jobSegmentText = jobSegmentText
    exports.progressWindowOf = progressWindowOf
    exports.progressDueOf = progressDueOf
    exports.progressCatchUpOf = progressCatchUpOf
    exports.latestProgressNote = latestProgressNote
    exports.progressNoteText = progressNoteText
    exports.progressNoteStaleMs = progressNoteStaleMs
    exports.latestTurnReply = latestTurnReply
    exports.collectProgressDigest = collectProgressDigest
    exports.progressIntervalText = progressIntervalText
    exports.turnStatusInfo = turnStatusInfo
    exports.buildTurnSegments = buildTurnSegments
    exports.StatusChip = StatusChip
    exports.advisorChipView = advisorChipView
    exports.openAdvisorPicker = openAdvisorPicker
    exports.toggleAdvisorPicker = toggleAdvisorPicker
    exports.activityText = activityText
    exports.describeToolCall = describeToolCall
    exports.ReliefPanel = ReliefPanel
    exports.ReliefIcon = ReliefIcon
    exports.BtwSection = BtwSection
    exports.TraceSection = TraceSection
    exports.foldNoConcerns = foldNoConcerns
    exports.foldReviewAdvice = foldReviewAdvice
    exports.RecapHistorySection = RecapHistorySection
    exports.formatRecapTime = formatRecapTime
    exports.RELIEF_TAB = RELIEF_TAB
    exports.BundleSettingsPage = BundleSettingsPage
    exports.formatRecap = formatRecap
    exports.trf = trf
    exports.readRouteJson = readRouteJson
    return module.exports
  },
})