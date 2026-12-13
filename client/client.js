/**
 * dsh-wdx-relief 网页客户端。
 *
 * 三块 UI：
 * 1. 右侧栏 WDX Relief 页面：默认「旁问」，另一个 Tab 是「日志」。
 * 2. `conversation.input.overlay`：在输入框里显示「下一句消息」灰字预测，
 *    Tab 填入（Codex 式），点击也可以填入。
 * 3. `plugins.bundle.config`：侧边栏「插件」里 dsh-wdx-relief 的配置页。
 *
 * 预测/回顾/旁问都由 Host 侧对应路由生成；这里只负责触发、渲染和开关读写。
 * 回顾历史是纯 UI：不写会话、不注入 prompt，也不进入模型上下文。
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
      '.wdxs-fallback{border:0;padding:0;margin:0}',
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
      '.wdxp-row{box-sizing:border-box;width:100%;border:0;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:inherit;font:inherit;text-align:left;cursor:pointer;align-items:flex-start;gap:10px;padding:8px 10px;display:flex}',
      '@media (hover:hover){.wdxp-row:hover{background:var(--dsw-alias-interactive-bg-hover)}}',
      '.wdxp-row:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color);outline-offset:-1px}',
      '.wdxp-rowMeta{color:var(--dsw-alias-label-caption);white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;margin-top:2px;font-size:11px;line-height:15px}',
      '.wdxp-note{color:var(--dsw-alias-label-tertiary);align-items:center;gap:6px;margin:2px 0 0;font-size:12px;line-height:18px;display:flex}',
      '.wdxp-link{color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:0;padding:0;font:inherit;font-size:12px;line-height:18px;text-decoration:underline;align-self:flex-start;text-align:left}',
      '@media (hover:hover){.wdxp-link:hover{color:var(--dsw-alias-label-primary)}}',
      '.wdxp-groupBody{border-top:.5px solid var(--dsw-alias-border-l3);padding:4px 6px 6px}',
      '.wdxp-groupBody .wdxp-row{background:var(--dsw-alias-bg-base)}',
      '.wdxp-groupBody .wdxp-rowMeta{color:var(--dsw-alias-label-caption);white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;margin-top:2px;font-size:11px;line-height:15px}',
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
      'settings.advisor.note': '顾问模型只读当前对话快照，不调用任何工具。tool 模式的建议作为 advisor 工具结果回到主模型；proactive 模式的建议作为运行时上下文进入会话，并在日志里留一条记录。',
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
      'settings.advanced': '高级（一般不用改）',
      'settings.advancedHide': '收起高级设置',
      'settings.btwHint': '提示：右侧 WDX Relief 面板的「旁问」Tab 可以直接问当前模型，底部可以选旁问模型；问答不会进入主上下文。',
      'settings.summary': '预测下一句；右侧面板可以随手旁问，或在日志里排查顾问审阅，且不污染上下文。',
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
      'duration.seconds': '{s} 秒',
      'duration.minutes': '{m} 分 {s} 秒',
      'duration.minuteOnly': '{m} 分',
      'duration.hours': '{h} 小时 {m} 分',
      'duration.hoursOnly': '{h} 小时',
      'settings.defaultTab.title': '默认 Tab',
      'settings.defaultTab.description': '打开右侧 WDX Relief 面板时先显示哪个 Tab；默认「旁问」',
      'settings.defaultTab.btw': '旁问',
      'settings.defaultTab.trace': '日志',
      'panel.title': 'WDX Relief',
      'panel.guide': '随手旁问，或在日志里排查顾问审阅',
      'panel.open': '打开 WDX Relief：旁问 / 日志',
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
      'trace.hint': '顾问审阅真正跑过什么，按时间记在这里',
      'trace.empty': '还没有记录：顾问审阅过之后会出现在这里',
      'trace.offHint': '顾问还没在跑；打开顾问之后才会有记录',
      'trace.loading': '正在读取…',
      'trace.routeMissing': '日志路由还没加载：Host 插件没加载这段代码，保存任意设置项让 Host 重载插件，不用重启 DSH。',
      'trace.noConcernsSummary': '连续 {count} 次没有意见（不写进会话）',
      'trace.statsCalls': '调用 {count} 次',
      'trace.statsErrors': '失败 {count}',
      'trace.statsMain': '主力模型',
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
      'settings.advisor.note': 'The advisor model reads the current conversation snapshot and calls no tools. In tool mode the advice returns as the advisor tool result; in proactive mode it enters the session as runtime context and leaves a Log entry.',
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
      'settings.advanced': 'Advanced (rarely needed)',
      'settings.advancedHide': 'Hide advanced settings',
      'settings.btwHint': 'Tip: the Aside tab in the WDX Relief panel asks the current model; pick a model at the bottom. The exchange never enters the model context.',
      'settings.summary': 'Predict the next message; the right panel asks aside and traces advisor reviews without polluting the model context.',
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
      'duration.seconds': '{s}s',
      'duration.minutes': '{m}m {s}s',
      'duration.minuteOnly': '{m}m',
      'duration.hours': '{h}h {m}m',
      'duration.hoursOnly': '{h}h',
      'settings.defaultTab.title': 'Default tab',
      'settings.defaultTab.description': 'Which tab the WDX Relief panel shows first; Aside by default',
      'settings.defaultTab.btw': 'Aside',
      'settings.defaultTab.trace': 'Log',
      'panel.title': 'WDX Relief',
      'panel.guide': 'Ask aside, or check advisor reviews in the log',
      'panel.open': 'Open WDX Relief: aside / log',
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
      'trace.hint': 'What advisor reviews actually did, in time order',
      'trace.empty': 'Nothing yet; entries appear once the advisor reviews',
      'trace.offHint': 'The advisor is idle; turn it on to collect entries',
      'trace.loading': 'Reading…',
      'trace.routeMissing': 'The log route is not loaded yet: the Host plugin lacks this code; save any setting to reload the plugin — no restart needed.',
      'trace.noConcernsSummary': '{count} reviews in a row found no concerns (not written to the session)',
      'trace.statsCalls': '{count} calls',
      'trace.statsErrors': '{count} failed',
      'trace.statsMain': 'Main model',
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

    function eventTurn(event) {
      var data = objectOf(event && event.data)
      return typeof data.turn === 'number' ? data.turn : 0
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

    // --------------------------------------------------------------- relief

    /**
     * WDX Relief 的右侧栏页面。
     *
     * 两个 Tab：旁问和日志。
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
        // 真正的建议或失败才打断连续；开始不打断。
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
     * 右侧面板里的「日志」区：顾问审阅每次「触发 / 跳过 / 失败」都按时间列出来。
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
      // 用量占比：三种模型共用一个堆叠条，一眼看出顾问的占用是不是只有很小一截。
      var shareParts = []
      if (stats) {
        var shareCandidates = [
          { key: 'main', label: tr(t, 'trace.statsMain', '主力模型'), tokens: usageTotalOf(stats.main) },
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
      var statsBlock = (mainStats || advisorStats)
        ? h('div', { key: 'stats', className: 'wdxl-stats' }, [
            shareBlock,
            mainStats ? statCard(tr(t, 'trace.statsMain', '主力模型'), mainStats, 'main') : null,
            advisorStats ? statCard(tr(t, 'trace.statsAdvisor', '顾问模型'), advisorStats, 'advisor') : null,
          ])
        : null
      var input = stats && stats.input ? stats.input : null
      var hasStructure = Boolean(input && (input.main || input.advisor))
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
            input.advisor ? structureSection(tr(t, 'trace.statsAdvisor', '顾问模型'), input.advisor, 'advisor') : null,
          ])
        : null

      var items = state.items
      var kindLabel = function () {
        return tr(t, 'trace.kind.advisor', '顾问')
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
          ? tr(t, 'trace.empty', '还没有记录：顾问审阅过之后会出现在这里')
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

    /**
     * WDX Relief 的右侧栏页面：旁问 + 日志。
     *
     * 会话回顾（摘要、待跟进）已移除：时间线插件的任务树进度与区间报告接手了
     * 「现在到哪」，这里不再保存摘要历史。
     */
    function ReliefPanel(props) {
      var sessionId = props.sessionId
      var modelDirectories = props.modelDirectories
      var t = props.t
      var requestedTab = props.requestedTab
      var requestedRevision = props.requestedRevision
      var configuredTab = props.defaultTab
      var initialTab = configuredTab === 'trace' ? 'trace' : 'btw'
      var [tab, setTab] = useState(initialTab)

      // 通过宿主参数打开时落到指定 Tab；旧配置里的 'recaps' 落到旁问。
      useEffect(function () {
        if (requestedTab === 'btw' || requestedTab === 'trace') setTab(requestedTab)
      }, [requestedTab, requestedRevision])

      function tabClass(id) {
        return 'wdxp-tab' + (tab === id ? ' wdxp-tabActive' : '')
      }

      return h('div', { className: 'wdxp-page' }, [
        h(PluginStyles, { key: 'style', scope: 'relief' }),
        h('div', { key: 'tabs', className: 'wdxp-tabs', role: 'tablist' }, [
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
        { field: 'advisor', format: booleanText, parse: parseBoolean },
        choiceField('advisorMode', ADVISOR_MODE_VALUES, 'periodic'),
        numberField('advisorInterval', 10, 1, 100, 1),
        choiceField('defaultTab', DEFAULT_TAB_VALUES, 'btw'),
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
      if (props.view === 'summary') return tr(t, 'settings.summary', '预测下一句；右侧面板可以随手旁问，或在日志里排查顾问审阅，且不污染上下文。')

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
      var toolAdvancedState = useState(false)
      var state = useSettings ? useSettings(function (s) { return s }) : undefined
      if (!state) return null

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
      var defaultTabOptions = DEFAULT_TAB_VALUES.filter(function (id) { return id !== 'recaps' }).map(function (id) {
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
              description: tr(t, 'settings.defaultTab.description', '打开右侧 WDX Relief 面板时先显示哪个 Tab；默认「旁问」'),
              options: defaultTabOptions,
              value: defaultTab.text === 'recaps' ? 'btw' : (defaultTab.text || 'btw'),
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
            var defaultTab = value.defaultTab === 'trace' ? 'trace' : 'btw'
            var runningSource = null
            try {
              var binding = ctx.sessions && typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : null
              runningSource = binding && binding.session ? binding.session : null
            } catch (error) {
              runningSource = null
            }
            return { sessionId: sessionId, defaultTab: defaultTab }
          },
        }, function ReliefTabBody(props) {
          var tabInfo = props && typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
          var navigation = tabInfo && tabInfo.tab && tabInfo.tab.navigation ? tabInfo.tab.navigation : null
          var params = navigation && navigation.params && typeof navigation.params === 'object' ? navigation.params : null
          return h(ReliefPanel, {
            sessionId: props && props.sessionId,
            t: props && props.t,
            modelDirectories: ctx.modelDirectories,
            defaultTab: props && props.defaultTab,
            requestedTab: params ? params.wdxReliefTab : undefined,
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

      function readTurnFeed(sessionId) {
        try {
          var binding = ctx.sessions && typeof ctx.sessions.binding === 'function' ? ctx.sessions.binding(sessionId) : undefined
          return binding && binding.eventSource
        } catch (error) {
          return undefined
        }
      }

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
    exports.formatDuration = formatDuration
    exports.advisorChipView = advisorChipView
    exports.openAdvisorPicker = openAdvisorPicker
    exports.toggleAdvisorPicker = toggleAdvisorPicker
    exports.describeToolCall = describeToolCall
    exports.ReliefPanel = ReliefPanel
    exports.ReliefIcon = ReliefIcon
    exports.BtwSection = BtwSection
    exports.TraceSection = TraceSection
    exports.foldNoConcerns = foldNoConcerns
    exports.RELIEF_TAB = RELIEF_TAB
    exports.BundleSettingsPage = BundleSettingsPage
    exports.trf = trf
    exports.readRouteJson = readRouteJson
    return module.exports
  },
})