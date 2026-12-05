// ============================================================================
// BlockCanvas · 网页版的顶部菜单条（v0.4.7 第 5 批）
// ----------------------------------------------------------------------------
// 用户原话：「网页版保留 Electron 应用上方的 文件 编辑 视图 等按钮，
//            现在全部删除了，设置都进不去。」
//
// Electron 里这些菜单是**原生**的（main/menu.ts 建 Menu，点了由主进程推 'menu:xxx'）。
// 浏览器里没有原生菜单 → 这里照同一份结构画一条，点击时直接走同一条事件总线
// （`bc.__emit('menu:xxx')`，见 adapter/browser.ts 的 onMenu）。
//
// 所以：**App 里的菜单处理代码一行没改**，两个宿主走的是同一个分发路径。
// 只在浏览器宿主下渲染（Electron 有自己的原生菜单，多一条会"两个菜单"）。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

interface MenuItem {
  label: string;
  /** 推送的事件名（和 Electron 主进程菜单完全一致） */
  channel?: string;
  /** 浏览器里直接执行的动作（没有对应事件通道的） */
  run?: () => void;
  sep?: boolean;
}

interface MenuGroup {
  label: string;
  items: MenuItem[];
}

const GROUPS: MenuGroup[] = [
  {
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
    label: '视图',
    items: [
      { label: '左侧布局（元素面板在左）', channel: 'menu:layout-left' },
      { label: '底部布局（元素面板在下方）', channel: 'menu:layout-bottom' },
      { sep: true, label: '' },
      { label: '全部项目（会话管理）', channel: 'menu:web-manager' }
    ]
  },
  {
    label: '帮助',
    items: [
      { label: '使用手册（帮助中心）', channel: 'menu:help' },
      { label: '键盘快捷键速查表', channel: 'menu:shortcuts' },
      { sep: true, label: '' },
      { label: '关于 BlockCanvas', channel: 'menu:about' }
    ]
  },
  {
    label: '设置',
    items: [
      { label: '偏好设置…', channel: 'menu:settings' },
      { label: '插件与资源包…', channel: 'menu:ext' },
      { label: '类名 / ID 总览…', channel: 'menu:class-manager' },
      { sep: true, label: '' },
      // 网页版没有"自动更新"，这一条改成回 GitHub 看新版本
      { label: '查看最新版本（GitHub）', run: () => window.open('https://github.com/', '_blank', 'noopener') }
    ]
  }
];

/** 推送一个菜单事件（浏览器宿主里 __emit 由 adapter 挂上） */
function fire(item: MenuItem) {
  if (item.run) { item.run(); return; }
  if (!item.channel) return;
  const bc = window.bc as unknown as { __emit?: (ch: string, ...a: unknown[]) => void };
  if (typeof bc.__emit === 'function') bc.__emit(item.channel);
  else window.dispatchEvent(new CustomEvent(item.channel));
}

export function WebMenuBar({ version, stage }: { version: string; stage: string }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [rect, setRect] = useState<{ left: number; top: number } | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const close = () => setOpenIdx(null);

  useEffect(() => {
    if (openIdx === null) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || barRef.current?.contains(t)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [openIdx]);

  const openAt = (i: number, el: HTMLElement) => {
    if (openIdx === i) { close(); return; }
    const r = el.getBoundingClientRect();
    setRect({ left: Math.round(r.left), top: Math.round(r.bottom + 4) });
    setOpenIdx(i);
  };

  return (
    <>
      <div className="web-menubar" ref={barRef} role="menubar" aria-label="主菜单">
        <span className="web-menubar-brand">
          <Icon name="block" size={14} />
          <b>BlockCanvas</b>
          <span className="web-menubar-ver" title={`构建版本 ${version} · ${stage}`}>v{version} · 网页版</span>
        </span>
        {GROUPS.map((g, i) => (
          <button
            key={g.label}
            type="button"
            role="menuitem"
            className={'web-menubar-btn' + (openIdx === i ? ' is-open' : '')}
            aria-expanded={openIdx === i}
            onClick={(e) => openAt(i, e.currentTarget)}
            onMouseEnter={(e) => { if (openIdx !== null && openIdx !== i) openAt(i, e.currentTarget); }}
          >
            {g.label}
          </button>
        ))}
        <span className="web-menubar-spacer" />
        {/* 网页版没有窗口按钮，但用户要知道"这是浏览器里的应用，不是桌面版" */}
        <span className="web-menubar-hint" title="网页版：数据存在这个浏览器里，可在「设置 → 网页版数据」里备份或清空">
          数据存在本浏览器
        </span>
      </div>
      {openIdx !== null && rect && createPortal(
        <div className="web-menu-pop" ref={popRef} style={{ left: rect.left, top: rect.top }} role="menu">
          {GROUPS[openIdx].items.map((it, k) => (
            it.sep ? <div key={'sep' + k} className="web-menu-sep" /> : (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className="web-menu-item"
                onClick={() => { close(); fire(it); }}
              >
                {it.label}
              </button>
            )
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
