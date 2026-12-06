// BlockCanvas · 菜单条目的唯一数据源（桌面端原生菜单 / 网页版 DOM 菜单共用）
//
// 为什么单独一个文件：桌面端菜单由主进程 `main/menu.ts` 建（原生），
// 网页版没有原生菜单，只能在页面里画一份 —— 但**两边的条目与事件通道必须完全一样**，
// 否则用户会看到"网页版少了某项""点同一个菜单两边行为不同"。
// 这里只放"条目 + 通道 + 快捷键提示"，真正干活的分发逻辑在两边各自的宿主里。
//
// v0.4.7 第 13 批（用户原话：「网页版顶栏菜单需与桌面端一致，含快捷键提示
// （现有「编辑」菜单缺快捷键）」）：这里的条目**按主进程 menuTemplate() 逐条对齐**，
// 包括分隔线位置、桌面端有而网页版原先漏掉的项（放大/缩小/重置缩放/全屏/开发者工具/
// 重新加载/检测更新/打开数据目录…），并把每条的真实 accelerator 抄进 `keys`。
//
// 两条纪律（改这个文件前先看）：
//   1. `keys` 必须与 `src/main/menu.ts` 的 accelerator 一字不差（CmdOrCtrl → Ctrl）。
//      写错的提示比没有提示更糟 —— 用户会照着按，然后以为程序坏了。
//   2. 网页版**做不到**的条目不要删掉冒充"两边一致"，也不要静默无反应：置 `disabled`
//      并用 `hint` 说清原因（鼠标悬停可见）。用户明确要求「做不到的要如实说明」。
import { appConfirm } from '@lib/appConfirm';
// 网页版内置模板/插件（v0.4.7 第 13 批）：拦截器必须在 installHost() **之前**挂好，
// 而本模块是 main.tsx → App → TitleBar 这条静态链上最早被求值的网页端胶水模块之一
// （模块副作用 import，必须在 installHost 之前执行，所以放在这里而不是组件里）。
// 桌面端里它只会走一行"检测到 window.bc 就退出"，一行行为都不改。
import './webBuiltins';

export interface MenuItem {
  label: string;
  /** 推送的事件名（与 Electron 主进程 webContents.send 的通道完全一致） */
  channel?: string;
  /** 网页版里直接执行的动作（没有对应通道的） */
  run?: () => void;
  sep?: boolean;
  /**
   * 快捷键提示文本（纯展示）。取值来自桌面端菜单的 accelerator：
   * 'CmdOrCtrl+Z' → 'Ctrl+Z'（Windows 为主的交付口径，见任务约定）。
   */
  keys?: string;
  /** 网页版做不了时：鼠标悬停显示的说明（中文，不用 Markdown 语法） */
  hint?: string;
  /** 网页版做不了时置灰（点了不动，但仍然可悬停看 hint，所以不用 <button disabled>） */
  disabled?: boolean;
}

export interface MenuGroup {
  id: string;
  label: string;
  items: MenuItem[];
}

/** 网页版全屏：浏览器允许页面自己进/出全屏，和桌面端 role 的 togglefullscreen 等价 */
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
 * 网页版重新加载：桌面端是菜单 role: reload（直接重载 webContents）。
 * 网页版这边**必须先问一句** —— 浏览器里没有主进程替我们保存会话，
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

export const WEB_MENU_GROUPS: MenuGroup[] = [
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
      { label: '在浏览器中预览', channel: 'menu:preview', keys: 'Ctrl+P', hint: '网页版请点这一项打开预览；Ctrl+P 在浏览器里是打印，这次改不了' },
      { sep: true, label: '' },
      { label: '浏览本地项目库 (data/projects/)', disabled: true, hint: HINT_NO_LOCAL_DIR },
      { sep: true, label: '' },
      { label: '退出', keys: 'Ctrl+Q', disabled: true, hint: '网页版直接关掉这个浏览器标签页即可' }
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
      // 缩放三条：桌面端是 role: zoomIn/zoomOut/resetZoom（主进程改 webContents 的缩放），
      // 网页里页面无权改浏览器缩放比例 —— 如实置灰，并告诉用户去按浏览器自己的键。
      { label: '放大', keys: 'Ctrl+=', disabled: true, hint: '网页版改不了浏览器的缩放比例，请用浏览器自带的 Ctrl+=' },
      { label: '缩小', keys: 'Ctrl+-', disabled: true, hint: '网页版改不了浏览器的缩放比例，请用浏览器自带的 Ctrl+-' },
      { label: '重置缩放', keys: 'Ctrl+0', disabled: true, hint: '网页版改不了浏览器的缩放比例，请用浏览器自带的 Ctrl+0' },
      { sep: true, label: '' },
      { label: '全屏', keys: 'F11', run: toggleFullscreen },
      { label: '开发者工具', keys: 'F12', disabled: true, hint: '网页版请用浏览器自带的开发者工具（F12）' },
      { sep: true, label: '' },
      { label: '重新加载界面', keys: 'Ctrl+R', run: reloadInterface },
      { sep: true, label: '' },
      // 这一条桌面端菜单里没有：桌面端的工程列表在工具栏里，网页版没有本地项目库，
      // 只能靠这一页看「这个浏览器里的全部工程」——保留它对网页版是刚需，不是冗余。
      { label: '全部项目（会话管理）', channel: 'menu:web-manager' }
    ]
  },
  {
    id: 'help',
    label: '帮助',
    items: [
      { label: '使用手册（帮助中心）', channel: 'menu:help', keys: 'F1' },
      { sep: true, label: '' },
      { label: '键盘快捷键速查表', channel: 'menu:shortcuts', keys: 'Shift+/' },
      { label: '检测更新…', disabled: true, hint: '网页版没有自动更新：你现在打开的就是最新版，刷新页面即可' },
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
      { label: '插件与资源包…', channel: 'menu:ext', hint: '网页版内置自研模板与插件，暂不支持导入第三方扩展' },
      { label: '打开便携数据文件夹 (data/)…', disabled: true, hint: '网页版没有本地数据文件夹：工程与素材都在浏览器里，用「设置 → 网页版数据」管理' },
      { label: '打开扩展文件夹 (extensions/)…', disabled: true, hint: '网页版不能打开本地文件夹：内置模板与插件已经随这个 HTML 一起打包' },
      { sep: true, label: '' },
      { label: '检测更新…', disabled: true, hint: '网页版没有自动更新：你现在打开的就是最新版，刷新页面即可' },
      { sep: true, label: '' },
      { label: '类名 / ID 总览…', channel: 'menu:class-manager' }
    ]
  }
];

/** 网页版：把一个菜单条目变成"真的会发生的事" */
export function fireWebMenu(item: MenuItem): void {
  // 置灰项一律不动（它们只是"告诉你桌面端有这一项、网页版为什么没有"）
  if (item.disabled) return;
  if (item.run) { item.run(); return; }
  if (!item.channel) return;
  const bc = window.bc as unknown as { __emit?: (ch: string, ...a: unknown[]) => void };
  if (typeof bc.__emit === 'function') bc.__emit(item.channel);
  else window.dispatchEvent(new CustomEvent(item.channel));
}

