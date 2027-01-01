// ============================================================================
// BlockCanvas · CSS 域索引（v0.4.6 / R6-3）
// ----------------------------------------------------------------------------
// 问题：样式分片是按「哪一批加的」命名的（13-polish-v040 / 23-v044d-ui / 27-v045-ui…），
// 不是按「管什么」命名的。后果 v0.4.5 真实发生过：同一条「中键搜索」样式散在
// 23 / 24 / 27 / 28 四个文件里，改完 28 忘了 27 还留着旧的蓝色竖线。
//
// 本版的做法（务实版，不做一次性大搬迁）：
//   1. **给每个分片declare一个主域**（下面的 DOMAIN_OF）—— 从此"这个文件归谁管"是明确答案，
//      新加规则时先看它该进哪个域，而不是"随手追加到最新的那一片"。
//   2. **按域定义「选择器前缀白名单」**（DOMAIN_PREFIXES）—— 让 probe-css-domains 能自动检查
//      "某个域的选择器跑到了别的域的文件里"。
//   3. **同一选择器出现在多个文件 = 冲突** —— 探针直接报出来，不用人眼翻 1.5 万行。
//
// 为什么不在这一版做大搬迁：34 个文件 1.5 万行，一次搬完无法保证"视觉零变化"，
// 而本轮的验收底线是"52 个探针全绿"。搬迁留到有足够验收预算时做（见文档 R6-3 后续）。
// ============================================================================

/**
 * 每个分片的主域。
 *
 * 域的划分标准是「**谁在用它**」，不是"它长什么样"：
 *   theme       设计 token（颜色/间距/圆角/动效曲线），全程序共用
 *   shell       外壳骨架（app 布局、页签栏、面板框架、分隔条）
 *   canvas      画布本身（工作区、画布、选择框、Alt 覆盖层）
 *   inspector   属性面板（含各类输入控件、快捷助手）
 *   element     元素面板 / 模板 / 类名管理
 *   table       表格编辑器与表格相关 UI
 *   overlay     浮层与提示（toast、菜单、Portal 面板、帮助气泡）
 *   empty-home  空首页
 *   projects    项目中心
 *   settings    设置页
 *   help        帮助中心
 */
export const DOMAIN_OF = {
  '00-theme-tokens.css': 'theme',
  '01-foundation.css': 'shell',
  '02-tabbar.css': 'shell',
  '03-toolbar.css': 'shell',
  '04-workspace-canvas.css': 'canvas',
  '05-inspector-core.css': 'inspector',
  '06-element-panel.css': 'element',
  '07-panels-bottom.css': 'inspector',
  '08-inspector-props.css': 'inspector',
  '09-class-template-ext.css': 'element',
  '10-settings-projects.css': 'settings',
  '11-editors.css': 'inspector',
  '12-toolbar-v041.css': 'shell',
  '13-polish-v040.css': 'shell',
  '14-v04x-append.css': 'canvas',
  '15-v042-ui.css': 'shell',
  '16-v042b-ui.css': 'shell',
  '17-v043-table.css': 'table',
  '18-v044-table-ui.css': 'table',
  '19-v043-ui.css': 'inspector',
  '20-v044-ui.css': 'canvas',
  '21-v044b-ui.css': 'inspector',
  '22-v044c-ui.css': 'inspector',
  '23-v044d-ui.css': 'canvas',
  '24-v044h-ui.css': 'canvas',
  '25-v044-storage-ui.css': 'settings',
  '26-empty-home.css': 'empty-home',
  '27-v045-ui.css': 'inspector',
  '28-v045-zindex.css': 'overlay',
  '29-v045-perf.css': 'shell',
  '30-v046-viewport.css': 'canvas',
  '31-v046-sticky.css': 'canvas',
  '32-v046-codec.css': 'canvas',
  '33-v046-shell.css': 'shell',
  // v0.4.6：全程序级视觉基线（连续曲率圆角 / 圆角尺度 / 自绘标题栏 / 窗口描边）
  '34-v046-visual.css': 'theme',
  // v0.4.6：画布元素进退场动画 + 属性卡片统一（不生效/临时只靠颜色区分）+ 设置页三块分区横幅
  '35-v046-cards.css': 'inspector',
  '36-v046-portrait.css': 'shell',
  // v0.4.6 第 43 批：竖屏操作栏重构 —— 情境栏（第三层）+ 底部栏体外观
  '37-v046-ctx.css': 'shell',
  // v0.4.6 第 43 批：竖屏第二条操作栏的九个按钮与二级菜单
  '38-v046-ptoolbar.css': 'shell',
  // v0.4.6 第 43 批：竖屏双指缩放（禁掉浏览器自带捏合手势）
  '39-v046-pinch.css': 'canvas',
  // v0.4.6 第 46 批：竖屏 Alt 模式的触摸手柄层（中间移动柄 / 4 角 / 4 边）
  '40-v046-alttouch.css': 'canvas',
  // v0.4.6 第 47 批：竖屏设置页的塌陷修复（存储 / 扩展卡片）+ 页内切换动画
  '41-v046-settings-fix.css': 'settings',
  // v0.4.6 第 47 批：属性卡片统一样式（淡蓝 / 淡紫 / 淡琥珀）+ 进退场动画
  '42-v046-propcards.css': 'inspector',
  // v0.4.6 第 47 批：画布选中框（≤5 个橙框 + 呼吸闪烁，>5 个只描边防卡顿）
  '43-v046-selbox.css': 'canvas',
  // v0.4.7 第 4 批：页面栏（多页工程：切页 / 改名 / 增删）
  '44-v047-pages.css': 'shell',
  // v0.4.7 第 5 批：设置页（左侧导航等宽 + Windows 式"内容从右侧划上来"入场）
  '45-v047-settings.css': 'settings',
  // v0.4.7 第 5 批：自绘下拉选择框（全程序统一，替换原生 select）
  '46-v047-select.css': 'overlay',
  // v0.4.7 第 5 批：网页版外壳（顶部菜单条 / 网页版数据面板）
  '47-v047-web.css': 'shell',
  // v0.4.7 第 7 批：整站备份面板（.bcbak，桌面端与网页端共用同一个组件）
  '48-v047-backup.css': 'settings',
  // v0.4.7 第 8 批：素材库改版（两段折叠 / 无限滚动 / 右键菜单 / 全屏预览）
  '50-v047-assets.css': 'element',
  // v0.4.7 第 8 批：多页项目 UI（标签单/多页标识 + 单→多转换弹层）
  '51-v047-multipage.css': 'shell',
  // v0.4.7 第 9 批：统一进出场（遮罩/对话框/锚点面板/全屏媒体）+ 素材网格增删动画
  '52-v047-motion.css': 'overlay',
  // v0.4.7 第 9 批：页面卡片栏（标签条整条换成页卡片）+ 会话页多页分组 + 放大进入
  '53-v047-pagecards.css': 'shell',
  // v0.4.7 第 9 批：素材库第二轮（多选 / 嵌入蓝卡 / 视频首帧 / 音频波形）
  '54-v047-assets2.css': 'element',
  // v0.4.7 第 10 批：标签栏动效（浮入/向下退出/分裂/焦点过渡）+ 标签条左侧按钮
  '55-v047-tabanim.css': 'shell',
  // v0.4.7 第 16 批⑧：统一字体三 token（界面/文档/代码数值）+ 小字放大 + 画布回落系统字体
  // （主域记 theme：它是全局设计 token，跟 00-theme-tokens 同类，不属于任何单个面板）
  '58-v047-fonts.css': 'theme',
  // v0.4.7 第 17 批：手机端适配（页栏设置项 / 三板块按钮横排到面板下方 / 素材三列 / 模板单列）
  // + 两个真机反馈（口袋按钮白字白底、会话页多页卡片的当前页焦点与新建页动画）
  '59-v047-pt17.css': 'shell',
  // v0.4.7 第 18 批：网站结构面板（页面/素材 → 导出文件夹结构 + 导出到文件夹入口）
  '60-v047-sitemap.css': 'shell',
  // v0.4.7 第 20 批：属性面板「页面 → 页面信息」卡片（标题 / 描述 / 文件名 / favicon）
  '61-v047-pageinfo.css': 'inspector',
  // v0.4.7 第 20 批：全屏网站结构页（文件管理器式的表 + 右预览 + 代办菜单）
  '62-v047-sitex.css': 'shell',
  // v0.4.7 第 6 轮：HTML 逆向导入（运行时画布 / 导入弹窗 / 素材栏 HTML 标记）
  '63-v047-import.css': 'shell'
} as const;

export type CssDomain = typeof DOMAIN_OF[keyof typeof DOMAIN_OF];

/**
 * 各域的「选择器前缀白名单」。
 *
 * 用法：探针扫描每个分片里的顶层选择器，若某个选择器命中了**别的域**的前缀，
 * 就报"这个规则可能放错文件了"。前缀用 `startsWith` 匹配，空的字符串表示"该域不设限"。
 *
 * ⚠ 这份表是**渐进式**的：随着搬迁逐步收紧。现在先只登记"最有辨识度的前缀"，
 * 避免一上来就红一片没人看。
 */
export const DOMAIN_PREFIXES: Record<string, string[]> = {
  /**
   * 空首页：类名一律 eh- 开头（EmptyHome.tsx 里全部如此）。
   *
   * ⚠ 例外：**性能类规则**（will-change / transition / animation）会把多域选择器
   * 写进同一个逗号组（29-v045-perf.css 里 .pc-card, .token-row, .eh-saved-item { … }），
   * 那是刻意的分组优化，不是「放错域」。所以前缀检查跳过「同组里混着别的域」的规则 ——
   * 探针里的判定条件是 every(sel => startsWith(prefix)) 的规则才报。
   */
  'empty-home': ['.eh-'],
  // 表格：tbl- / table- 前缀（表格编辑器与 per-cell 样式）
  table: ['.tbl-', '.table-', '[data-cell'],
  // 帮助中心
  help: ['.help-'],
  // 项目中心
  projects: ['.projects-', '.pc-'],
  // 设置页（Fluent 风格）
  settings: ['.fluent-']
};

/** 给出每个域包含哪些分片（给工具与探针用） */
export function shardsOfDomain(domain: string): string[] {
  return Object.entries(DOMAIN_OF).filter(([, d]) => d === domain).map(([f]) => f);
}
