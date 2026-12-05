// BlockCanvas · 菜单条目的唯一数据源（桌面端原生菜单 / 网页版 DOM 菜单共用）
//
// 为什么单独一个文件：桌面端菜单由主进程 `main/menu.ts` 建（原生），
// 网页版没有原生菜单，只能在页面里画一份 —— 但**两边的条目与事件通道必须完全一样**，
// 否则用户会看到"网页版少了某项""点同一个菜单两边行为不同"。
// 这里只放"条目 + 通道"，真正干活的分发逻辑在两边各自的宿主里。
export interface MenuItem {
  label: string;
  /** 推送的事件名（与 Electron 主进程 webContents.send 的通道完全一致） */
  channel?: string;
  /** 网页版里直接执行的动作（没有对应通道的） */
  run?: () => void;
  sep?: boolean;
}

export interface MenuGroup {
  id: string;
  label: string;
  items: MenuItem[];
}

export const WEB_MENU_GROUPS: MenuGroup[] = [
  {
    id: 'file',
    label: '文件',
    items: [
      { label: '新建项目标签', channel: 'menu:new-tab' },
      { label: '打开项目 (.bcproj)…', channel: 'menu:open-project' },
      { label: '保存项目', channel: 'menu:save-project' },
      { label: '项目另存为…', channel: 'menu:save-project-as' },
      { sep: true, label: '' },
      { label: '导出 HTML 网页…', channel: 'menu:export-html' },
      { label: '在新标签页预览', channel: 'menu:preview' }
    ]
  },
  {
    id: 'edit',
    label: '编辑',
    items: [
      { label: '撤销', channel: 'menu:undo' },
      { label: '重做', channel: 'menu:redo' },
      { sep: true, label: '' },
      { label: '复制元素', channel: 'menu:copy' },
      { label: '剪切元素', channel: 'menu:cut' },
      { label: '粘贴元素', channel: 'menu:paste' },
      { label: '原地副本', channel: 'menu:duplicate' },
      { label: '删除元素', channel: 'menu:delete' }
    ]
  },
  {
    id: 'view',
    label: '视图',
    items: [
      { label: '左侧布局（元素面板在左）', channel: 'menu:layout-left' },
      { label: '底部布局（元素面板在下方）', channel: 'menu:layout-bottom' },
      { sep: true, label: '' },
      { label: '全部项目（会话管理）', channel: 'menu:web-manager' }
    ]
  },
  {
    id: 'help',
    label: '帮助',
    items: [
      { label: '使用手册（帮助中心）', channel: 'menu:help' },
      { label: '键盘快捷键速查表', channel: 'menu:shortcuts' },
      { sep: true, label: '' },
      { label: '关于 BlockCanvas', channel: 'menu:about' }
    ]
  },
  {
    id: 'settings',
    label: '设置',
    items: [
      { label: '偏好设置…', channel: 'menu:settings' },
      { label: '插件与资源包…', channel: 'menu:ext' },
      { label: '类名 / ID 总览…', channel: 'menu:class-manager' }
    ]
  }
];

/** 网页版：把一个菜单条目变成"真的会发生的事" */
export function fireWebMenu(item: MenuItem): void {
  if (item.run) { item.run(); return; }
  if (!item.channel) return;
  const bc = window.bc as unknown as { __emit?: (ch: string, ...a: unknown[]) => void };
  if (typeof bc.__emit === 'function') bc.__emit(item.channel);
  else window.dispatchEvent(new CustomEvent(item.channel));
}
