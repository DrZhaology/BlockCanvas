// BlockCanvas · 菜单条目的唯一数据源（桌面端 / 网页版共用）
//
// v0.4.7 第 14 批（用户原话：「最上方的菜单栏：文件、编辑、视图等，要求鼠标浮在上面就会显示
// 菜单，不要点击了。同时菜单的关闭动画没有，做一下。」）——
// 这一步把桌面端也从"系统原生菜单"换成**自绘 DOM 菜单**：
//   · 原生菜单没有"悬停展开"的接口，也没有关闭动画，样式还不能跟主题走；
//   · 换成 DOM 后桌面端与网页版共用同一套条目、同一套外观、同一套进出场（lib/motion.ts）。
//
// 三条纪律（改这个文件前先看）：
//   1. `keys` 必须与 `src/main/menu.ts` 的 accelerator 一字不差（CmdOrCtrl → Ctrl）。
//      写错的提示比没有提示更糟 —— 用户会照着按，然后以为程序坏了。
//   2. 网页版**做不到**的条目不要删掉冒充"两边一致"，也不要静默无反应：置灰并用
//      `webHint` 说清原因（鼠标悬停可见）。用户明确要求「做不到的要如实说明」。
//   3. 桌面端独有动作走 `act`（主进程白名单，见 main/ipc/system.ts 的 menu:command），
//      不要在渲染层假装能做（比如浏览器缩放就改不了）。
import { appConfirm } from '@lib/appConfirm';
// 网页版内置模板/插件（v0.4.7 第 13 批）：拦截器必须在 installHost() **之前**挂好，
// 而本模块是 main.tsx → App → TitleBar 这条静态链上最早被求值的网页端胶水模块之一
// （模块副作用 import，必须在 installHost 之前执行，所以放在这里而不是组件里）。
// 桌面端里它只会走一行"检测到 window.bc 就退出"，一行行为都不改。
import './webBuiltins';

export type MenuHost = 'desktop' | 'web';

/** 菜单条目的原始定义（两边共用；平台差异用 only / web* 字段表达） */
interface MenuItemDef {
  label: string;
  /** 推送的渲染层事件名（与 App.tsx 里 window.addEventListener 的通道完全一致） */
  channel?: string;
  /** 网页版里直接执行的动作（没有对应通道的） */
  run?: () => void;
  /** 桌面端主进程动作 id（白名单见 main/ipc/system.ts） */
  act?: string;
  sep?: boolean;
  /** 快捷键提示文本（纯展示） */
  keys?: string;
  /** 两个平台都显示的悬停说明 */
  hint?: string;
  /** 只在网页版显示的悬停说明（覆盖 hint） */
  webHint?: string;
  /** 只在网页版置灰（桌面端照常可用） */
  webDisabled?: boolean;
  /** 只在桌面端置灰 */
  desktopDisabled?: boolean;
  /** 只在某个平台出现；另一边按"做不到"置灰并给 webHint */
  only?: MenuHost;
}

export interface MenuGroup {
  id: string;
  label: string;
  items: MenuItemDef[];
}

/** 渲染层真正拿到的一条（已经按平台归一化） */
export interface MenuAction {
  label: string;
  keys?: string;
  hint?: string;
  disabled: boolean;
  sep?: boolean;
  /** v0.4.8：「功能」菜单的小节标题（页面功能 / 高级功能）—— 不可点击、不进键盘选项 */
  heading?: boolean;
  /** v0.4.8：灰字提示（例如"当前没有可进入的功能页面"）—— 不可点击 */
  note?: boolean;
  fire: () => void;
}

export interface MenuGroupView {
  id: string;
  label: string;
  actions: MenuAction[];
}

/** 网页版全屏：浏览器允许页面自己进/出全屏 */
function toggleFullscreen(): void {
  try {
    const p = document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.();
    // 非用户手势 / 浏览器策略拒绝时会 reject —— 丢掉即可，不弹框打断
    void p?.catch(() => { /* 浏览器不让就不动 */ });
  } catch { /* 老浏览器没有这套 API */ }
}

/**
 * 网页版重新加载：浏览器里没有主进程替我们保存会话，
 * 重载会丢掉还没保存的改动，静默重载等同于"无声毁掉用户的工作"。
 */
function reloadInterface(): void {
  void appConfirm({
    title: '重新加载界面',
    body: '会丢掉当前会话里还没保存的改动（已保存的工程不受影响）。确定重新加载吗？',
    okText: '重新加载',
    cancelText: '取消',
    danger: true
  }).then((ok) => {
    if (ok) window.location.reload();
  });
}

const HINT_NO_LOCAL_DIR = '网页版没有本地磁盘目录：工程存在当前浏览器的 IndexedDB 里，用「文件 → 导出 HTML 网页」或整站备份下载到本地';

export const MENU_GROUPS: MenuGroup[] = [
  {
    id: 'file',
    label: '文件',
    items: [
      { label: '新建项目标签 (New Tab)', channel: 'menu:new-tab', keys: 'Ctrl+N' },
      { label: '打开项目 (.bcproj)…', channel: 'menu:open-project', keys: 'Ctrl+O' },
      { label: '保存项目 (.bcproj)', channel: 'menu:save-project', keys: 'Ctrl+S' },
      { label: '项目另存为…', channel: 'menu:save-project-as', keys: 'Ctrl+Shift+S' },
      { sep: true, label: '' },
      { label: '导出 HTML 网页…', channel: 'menu:export-html', keys: 'Ctrl+E' },
      { label: '在浏览器中预览', channel: 'menu:preview', keys: 'Ctrl+P', webHint: '网页版请点这一项打开预览；Ctrl+P 在浏览器里是打印，这次改不了' },
      { sep: true, label: '' },
      { label: '浏览本地项目库 (data/projects/)', act: 'open-projects-dir', only: 'desktop', webHint: HINT_NO_LOCAL_DIR },
      { sep: true, label: '' },
      { label: '退出', keys: 'Ctrl+Q', act: 'quit', only: 'desktop', webHint: '网页版直接关掉这个浏览器标签页即可' }
    ]
  },
  {
    id: 'edit',
    label: '编辑',
    items: [
      { label: '撤销', channel: 'menu:undo', keys: 'Ctrl+Z' },
      { label: '重做', channel: 'menu:redo', keys: 'Ctrl+Shift+Z' },
      { sep: true, label: '' },
      { label: '复制元素', channel: 'menu:copy', keys: 'Ctrl+C' },
      { label: '剪切元素', channel: 'menu:cut', keys: 'Ctrl+X' },
      { label: '粘贴元素', channel: 'menu:paste', keys: 'Ctrl+V' },
      { label: '原地副本', channel: 'menu:duplicate', keys: 'Ctrl+D' },
      { label: '删除元素', channel: 'menu:delete', keys: 'Delete' }
    ]
  },
  {
    id: 'view',
    label: '视图',
    items: [
      // 缩放三条：桌面端改 webContents 的缩放级别；网页里页面无权改浏览器缩放比例 —— 如实置灰
      { label: '放大', keys: 'Ctrl+=', act: 'zoom-in', webHint: '网页版改不了浏览器的缩放比例，请用浏览器自带的 Ctrl+=' },
      { label: '缩小', keys: 'Ctrl+-', act: 'zoom-out', webHint: '网页版改不了浏览器的缩放比例，请用浏览器自带的 Ctrl+-' },
      { label: '重置缩放', keys: 'Ctrl+0', act: 'zoom-reset', webHint: '网页版改不了浏览器的缩放比例，请用浏览器自带的 Ctrl+0' },
      { sep: true, label: '' },
      { label: '全屏', keys: 'F11', act: 'fullscreen', run: toggleFullscreen },
      { label: '开发者工具', keys: 'F12', act: 'devtools', webHint: '网页版请用浏览器自带的开发者工具（F12）' },
      { sep: true, label: '' },
      { label: '重新加载界面', keys: 'Ctrl+R', act: 'reload', run: reloadInterface },
      { sep: true, label: '' },
      // 这一条桌面端菜单里没有：桌面端的工程列表在工具栏里，网页版没有本地项目库
      { label: '全部项目（会话管理）', channel: 'menu:web-manager', only: 'web' }
    ]
  },
  {
    id: 'help',
    label: '帮助',
    items: [
      { label: '使用手册（帮助中心）', channel: 'menu:help', keys: 'F1' },
      { sep: true, label: '' },
      { label: '键盘快捷键速查表', channel: 'menu:shortcuts', keys: 'Shift+/' },
      { label: '检测更新…', channel: 'menu:check-update', webHint: '网页版没有自动更新：你现在打开的就是最新版，刷新页面即可' },
      { sep: true, label: '' },
      { label: '关于 BlockCanvas', channel: 'menu:about' }
    ]
  },
  {
    id: 'settings',
    label: '设置',
    items: [
      { label: '偏好设置…', channel: 'menu:settings', keys: 'Ctrl+,' },
      { sep: true, label: '' },
      { label: '左侧布局（元素面板在左）', channel: 'menu:layout-left' },
      { label: '底部布局（元素面板在下方）', channel: 'menu:layout-bottom' },
      { sep: true, label: '' },
      // 网页版只内置自研模板与插件（用户明确「暂不打算支持第三方插件」）
      { label: '插件与资源包…', channel: 'menu:ext', webHint: '网页版内置自研模板与插件，暂不支持导入第三方扩展' },
      { label: '打开便携数据文件夹 (data/)…', act: 'open-data-dir', webHint: '网页版没有本地数据文件夹：工程与素材都在浏览器里，用「设置 → 网页版数据」管理' },
      { label: '打开扩展文件夹 (extensions/)…', act: 'open-ext-dir', webHint: '网页版不能打开本地文件夹：内置模板与插件已经随这个 HTML 一起打包' },
      { sep: true, label: '' },
      { label: '检测更新…', channel: 'menu:check-update', webHint: '网页版没有自动更新：你现在打开的就是最新版，刷新页面即可' },
      { sep: true, label: '' },
      { label: '类名 / ID 总览…', channel: 'menu:class-manager' }
    ]
  }
];

/** 调起一条菜单动作：桌面端优先走主进程白名单，其余走渲染层事件总线 */
function fireAction(item: MenuItemDef, host: MenuHost): void {
  if (host === 'desktop' && item.act) {
    void window.bc?.menuCommand?.(item.act);
    return;
  }
  if (item.run) { item.run(); return; }
  if (!item.channel) return;
  const bc = window.bc as unknown as { __emit?: (ch: string, ...a: unknown[]) => void };
  if (typeof bc.__emit === 'function') bc.__emit(item.channel);
  else window.dispatchEvent(new CustomEvent(item.channel));
}

/**
 * 按平台归一化：桌面端能做的（有 channel / act）才可点；网页版看 webDisabled / only。
 * 这样"同一条数据源"在两个宿主里都只说真话，不会出现"网页版点了没反应"。
 */
export function menuGroupsFor(host: MenuHost): MenuGroupView[] {
  return MENU_GROUPS.map((g) => ({
    id: g.id,
    label: g.label,
    actions: g.items.map((it) => {
      if (it.sep) return { label: '', sep: true, disabled: true, fire: () => {} };
      let disabled: boolean;
      if (host === 'web') {
        disabled = Boolean(it.webDisabled) || it.only === 'desktop' || (!it.channel && !it.run);
      } else {
        disabled = Boolean(it.desktopDisabled) || it.only === 'web' || (!it.channel && !it.act);
      }
      const hint = host === 'web' ? (it.webHint ?? it.hint) : it.hint;
      return {
        label: it.label,
        keys: it.keys,
        hint,
        disabled,
        fire: () => fireAction(it, host)
      };
    })
  }));
}

/** 兼容旧名字（网页版历史上直接 import 这个） */
export const WEB_MENU_GROUPS = MENU_GROUPS;
