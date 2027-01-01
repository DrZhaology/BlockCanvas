import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import logoUrl from '@renderer/assets/logo.svg';
import { menuGroupsFor, type MenuGroupView, type MenuAction } from '@lib/webMenu';
import { usePresence } from '@lib/motion';
import { useMenuTrigger } from '@lib/menuPrefs';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { pageCount } from '@shared/scenePages';

// ============================================================================
// BlockCanvas · 自绘窗口标题栏（v0.4.6，v0.4.7 第 14 批重做菜单）
// ----------------------------------------------------------------------------
// 用户原话：
//   「窗口是整个上边都是我设置的主题色……把文件、编辑、视图哪些按钮都放到最上面自己写的窗口栏。」
//   v0.4.7 第 14 批：「要求鼠标浮在上面就会显示菜单，不要点击了。同时菜单的关闭动画没有，做一下。」
//
// 所以这一版：
//   · 菜单**全部自绘**（桌面端与网页版同一套）。以前桌面端弹的是 Windows 原生菜单 ——
//     它没有"悬停展开"接口，也没有关闭动画，样式还跟不上程序主题；这两条要求在原生菜单里
//     根本做不到，只能自己画。
//   · 悬停展开：鼠标停在某个菜单上约 80ms 就展开；已经在菜单里时移到隔壁**立刻切换**；
//     离开菜单条与弹层后约 180ms 收起（留出从按钮移到弹层的移动时间）。
//   · 关闭动画：复用 lib/motion.ts 的 usePresence + `.bc-mx-pop`（淡出+缩放），
//     **不是**"啪一下消失"。
//   · 键盘仍走得通：←/→ 横移、↓/Enter/空格 展开、Esc 收起、弹层内 ↑/↓ + Enter 选择。
//
// 四个容易踩的点（都写在这里免得下次重犯）：
//   1. `-webkit-app-region: drag` 的区域**会吞掉点击/悬停** —— 菜单与按钮必须显式 `no-drag`。
//   2. 弹层必须 `createPortal(..., document.body)`：标题栏是 `-webkit-app-region: drag` 的
//      层叠上下文，留在里面会被裁剪/错位（同样的坑在右键菜单上踩过）。
//   3. 网页版（`dist-web/index.html`）没有窗口概念：`bc.winControl` 不存在，
//      三个窗口按钮不渲染（浏览器自己有）。
//   4. 菜单"关闭"要等动画播完，但**再次展开必须取消出场** —— 这是 usePresence 的职责。
// ============================================================================

const MENU_VIEW_DESKTOP: MenuGroupView[] = menuGroupsFor('desktop');
const MENU_VIEW_WEB: MenuGroupView[] = menuGroupsFor('web');

/** 悬停多久才展开（太短会在菜单条上划一下就连开好几个，太长又显得迟钝） */
const HOVER_OPEN_MS = 80;
/** 离开菜单区后多久收起（要够鼠标从按钮挪到弹层上） */
const HOVER_CLOSE_MS = 180;

/** 窗口按钮的图形：用 1px 直线画，跟着 DPI 走，比字符稳 */
function GlyphMin() {
  return <svg width="18" height="18" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 5h6" stroke="currentColor" strokeWidth="1" /></svg>;
}
function GlyphMax() {
  return <svg width="18" height="18" viewBox="0 0 10 10" aria-hidden="true"><rect x="2.5" y="2.5" width="5" height="5" fill="none" stroke="currentColor" strokeWidth="1" /></svg>;
}
function GlyphRestore() {
  return (
    <svg width="18" height="18" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M3.2 3.2h4.3v4.3" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x="2.5" y="4.8" width="3.7" height="3.7" fill="none" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}
function GlyphClose() {
  return <svg width="18" height="18" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" strokeWidth="1" /></svg>;
}

export function TitleBar() {
  const host = typeof window !== 'undefined' ? window.bc : undefined;
  // 网页版没有窗口控件 → 不渲染窗口按钮（保留一个 0 高度的占位，布局代码不用分叉）
  const hasWin = Boolean(host?.winControl);
  const [maximized, setMaximized] = useState(false);
  /** 当前展开的菜单 id（null = 收起）。展开与收起都走这一个状态。 */
  const [openId, setOpenId] = useState<string | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  /** 弹层里键盘高亮到第几条（-1 = 没有高亮） */
  const [activeIdx, setActiveIdx] = useState(-1);
  /**
   * v0.4.7 第 15 批（用户："顶部菜单触发方式要能在设置里选，默认悬停，也可以改成点击"）。
   * click 模式下 `hoverMenu` 一律不展开、也不延迟切隔壁：只能靠点击 / 键盘。
   * 已经展开时把鼠标移到别的菜单上也不切（点击模式要的就是"我来决定什么时候换"）。
   */
  const trigger = useMenuTrigger();

  /**
   * v0.4.8：「功能」菜单（用户："最上方的按钮，也就是 5 个按钮那个大方，新增一个'功能'按钮，
   * 放置当前可以进入的入口，按钮始终显示，如果没有可以进入的功能页面，那么显示一段提示。
   * 现在给多页面项目加入一个'网站结构'的按钮。菜单分成两个部分，上方是页面功能，中间分割线，
   * 下方定义为高级功能，但是目前没有制作和规划，先留空。"）
   */
  const livePages = useScene((s) => pageCount(s.scene));
  const activeTabKind = useTabStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.kind ?? null);
  const hasActiveTab = useTabStore((s) => Boolean(s.tabs.find((t) => t.id === s.activeTabId)));
  const canOpenSite = livePages > 1 && activeTabKind !== 'snapshot';
  const canEmbed = hasActiveTab && activeTabKind !== 'snapshot';
  /**
   * v0.4.7 打磨批（用户："当功能菜单空的时候，也就是这个页面没有功能，那么菜单上的功能不显示。
   * 后续会有高级功能，如果后续加了，那么菜单选项始终显示。"）
   *   · 当前没有任何页面功能、也没有任何高级功能 → **整个「功能」菜单不出现**；
   *   · 只要有一项可用（页面功能或高级功能），菜单常驻，空的那一节给灰字提示。
   * 以后往 ADVANCED_FEATURES 里加一项，菜单就会自己回来。
   */
  const ADVANCED_FEATURES: MenuAction[] = [];
  const featureGroup: MenuGroupView = useMemo(() => {
    const openSite: MenuAction = {
      label: '网站结构',
      hint: '管理多页项目的页面路径与素材目录，并预览每一页',
      disabled: false,
      fire: () => { window.dispatchEvent(new CustomEvent('bc:open-sitemap')); }
    };
    const noFeature: MenuAction = {
      label: '先打开或新建一个项目',
      hint: '「功能」里放的是跨页面的小工具；没有打开的项目时无处可插',
      disabled: true,
      note: true,
      fire: () => {}
    };
    const embed: MenuAction = {
      label: '嵌入第三方应用',
      hint: '把 GeoGebra、视频、地图、CodePen 等外部页面 / 代码嵌进当前页',
      disabled: !canEmbed,
      note: !canEmbed,
      fire: () => { window.dispatchEvent(new CustomEvent('bc:open-embed')); }
    };
    const importHtml: MenuAction = {
      label: '导入 HTML',
      hint: '选择一个单页 HTML 文件，逆向导入成一个新项目（外部 CSS / JS / 图片自动读取，保留 SVG / 3D）',
      disabled: false,
      fire: () => { window.dispatchEvent(new CustomEvent('bc:open-import-html')); }
    };
    return {
      id: 'features',
      label: '功能',
      actions: [
        { label: '页面功能', disabled: true, heading: true, fire: () => {} },
        importHtml,
        ...(canOpenSite ? [openSite] : []),
        ...(canEmbed ? [embed] : [embed, noFeature]),
        ...(ADVANCED_FEATURES.length
          ? [{ label: '', sep: true, disabled: true, fire: () => {} } as MenuAction, ...ADVANCED_FEATURES]
          : [])
      ]
    };
  }, [canOpenSite, canEmbed]);
  const view = useMemo(
    /**
     * v0.4.7：用户指出「功能按钮在画布上一直显示，别的页面不显示（主页面、全部项目）」——
     * 「功能」现在升级为**跨页面工具的统一入口**（网站结构 / 嵌入第三方应用 / 以后的高级功能），
     * 所以它和文件/编辑一样**常驻**，不可用的项在菜单里灰掉并说明原因。
     */
    () => [...(hasWin ? MENU_VIEW_DESKTOP : MENU_VIEW_WEB), featureGroup],
    [hasWin, featureGroup]
  );
  const menus = useMemo(() => view.map((g) => ({ id: g.id, label: g.label })), [view]);
  const group = openId ? view.find((g) => g.id === openId) ?? null : null;
  const presence = usePresence(Boolean(group));
  /**
   * 出场动画期间的"最后一份内容"。
   * 为什么要留一份：`openId` 一清空 `group` 就是 null，若渲染条件写成 `group && …`，
   * 弹层会在关闭那一刻**立刻消失**，`presence` 保留下来的挂载期根本没有内容可播 ——
   * 这正是"关闭没有动画"的根因（第一版就踩了）。
   */
  const [shown, setShown] = useState<MenuGroupView | null>(null);
  useEffect(() => { if (group) setShown(group); }, [group]);

  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const popRef = useRef<HTMLDivElement | null>(null);
  const openTimer = useRef(0);
  const closeTimer = useRef(0);

  // 系统强调色 → 只给"描边"用
  useEffect(() => {
    if (!host?.accentColor) return;
    let alive = true;
    void host.accentColor().then((r) => {
      if (!alive) return;
      if (r?.ok && r.color) document.documentElement.style.setProperty('--bc-win-accent', r.color);
    }).catch(() => { /* 取不到就用 --accent */ });
    return () => { alive = false; };
  }, [host]);

  // 最大化状态：初次拉一次，之后靠主进程推
  useEffect(() => {
    if (!hasWin) return;
    let alive = true;
    void host!.winState?.().then((r) => { if (alive && r?.ok) setMaximized(r.maximized); }).catch(() => {});
    const off = host!.onWinState?.((s) => setMaximized(s.maximized));
    return () => { alive = false; off?.(); };
  }, [hasWin, host]);

  const clearTimers = useCallback(() => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
  }, []);

  /** 真正展开某个菜单（用按钮的实测矩形定位，弹层贴左、必要时向左夹取） */
  const openMenu = useCallback((id: string) => {
    clearTimers();
    const idx = menus.findIndex((m) => m.id === id);
    const btn = idx >= 0 ? btnRefs.current[idx] : null;
    const r = btn?.getBoundingClientRect();
    setPos({ left: r ? Math.round(r.left) : 8, top: r ? Math.round(r.bottom + 2) : 40 });
    setActiveIdx(-1);
    setOpenId(id);
  }, [clearTimers, menus]);

  const closeMenu = useCallback(() => {
    clearTimers();
    setActiveIdx(-1);
    setOpenId(null);
  }, [clearTimers]);

  /** 悬停到某个菜单：没展开时延迟一点；已经开着**立刻**切到隔壁（仅 hover 模式） */
  const hoverMenu = (id: string) => {
    // 点击模式：悬停什么都不做（连"取消关闭计时"也不做 —— 否则鼠标划过会拖住弹层）
    if (trigger !== 'hover') return;
    window.clearTimeout(closeTimer.current);
    if (openId === id) return;
    if (openId) { openMenu(id); return; }
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => openMenu(id), HOVER_OPEN_MS);
  };

  /** 鼠标离开菜单条 / 弹层：留一个延迟再收，给"挪到弹层上"留时间（点击模式不自动收） */
  const scheduleClose = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    if (trigger !== 'hover') return;
    closeTimer.current = window.setTimeout(() => closeMenu(), HOVER_CLOSE_MS);
  };

  /** 点外面 / Esc 关掉（捕获阶段，避免被别的 mousedown 处理者先 stopPropagation） */
  useEffect(() => {
    if (!group) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('.bc-titlebar-menu-btn') || t?.closest('.web-menu-pop')) return;
      closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeMenu(); }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [group, closeMenu]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  /**
   * 弹层定位的第二道保险：菜单宽度随条目文字变化，光按最小值估会溢出右侧。
   * 挂载后量一次真实宽度，超了就向左推（layoutEffect 在绘制前跑，不会闪一下）。
   */
  useLayoutEffect(() => {
    if (!group) return;
    const el = popRef.current;
    if (!el) return;
    const w = el.getBoundingClientRect().width;
    const maxLeft = Math.max(8, window.innerWidth - w - 8);
    if (pos.left > maxLeft) setPos((p) => ({ ...p, left: maxLeft }));
  }, [group, pos.left]);

  /** 弹层条目的可点集合（分隔线不算） */
  const selectable = (group?.actions ?? [])
    .map((a, i) => (a.sep || a.disabled ? -1 : i))
    .filter((i) => i >= 0);

  const fire = (idx: number) => {
    const a = group?.actions[idx];
    if (!a || a.disabled) return;
    closeMenu();
    // 先收菜单再执行：保存/导出这类动作会立刻弹窗，菜单压在下面会很难看
    a.fire();
  };

  const onPopKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!group) return;
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (selectable.length === 0) return;
      const cur = selectable.indexOf(activeIdx);
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      const next = cur < 0 ? (dir > 0 ? 0 : selectable.length - 1) : (cur + dir + selectable.length) % selectable.length;
      setActiveIdx(selectable[next]);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (activeIdx >= 0) fire(activeIdx);
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      // 在菜单之间横移（Windows 上真正习惯这个）
      e.preventDefault();
      const cur = menus.findIndex((m) => m.id === group.id);
      const next = (cur + (e.key === 'ArrowRight' ? 1 : menus.length - 1)) % menus.length;
      const id = menus[next].id;
      openMenu(id);
      btnRefs.current[next]?.focus();
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number, id: string) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = (idx + (e.key === 'ArrowRight' ? 1 : menus.length - 1)) % menus.length;
      btnRefs.current[next]?.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openMenu(id);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
    }
  };

  return (
    <div className="bc-titlebar" data-maximized={maximized ? '1' : '0'} data-web-only={!hasWin ? '1' : undefined}>
      <div className="bc-titlebar-lead">
        <img className="bc-titlebar-logo" src={logoUrl} alt="" draggable={false} />
        <span className="bc-titlebar-name">BlockCanvas</span>
      </div>

      {/* 菜单：桌面端与网页版同一套自绘弹层（悬停展开 / 关闭动画 / 快捷键提示一致） */}
      <nav className="bc-titlebar-menu" role="menubar" aria-label="主菜单" onMouseLeave={scheduleClose}>
        {menus.map((m, i) => (
          <button
            key={m.id}
            ref={(el) => { btnRefs.current[i] = el; }}
            className={'bc-titlebar-menu-btn' + (openId === m.id ? ' is-open' : '')}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={openId === m.id}
            onClick={() => { if (openId === m.id) closeMenu(); else openMenu(m.id); }}
            onKeyDown={(e) => onMenuKeyDown(e, i, m.id)}
            onMouseEnter={() => hoverMenu(m.id)}
            onFocus={() => { if (openId) openMenu(m.id); }}
          >{m.label}</button>
        ))}
      </nav>

      {shown && presence.mounted && createPortal(
        <div
          ref={popRef}
          className="web-menu-pop bc-mx-pop"
          data-state={presence.state}
          style={{ left: pos.left, top: pos.top }}
          role="menu"
          aria-label={shown.label}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseEnter={() => { window.clearTimeout(closeTimer.current); }}
          onMouseLeave={scheduleClose}
          onKeyDown={onPopKeyDown}
          tabIndex={-1}
        >
          {shown.actions.map((it, k) => (
            it.sep ? <div key={'sep' + k} className="web-menu-sep" /> : (
              it.heading ? <div key={'hd' + k} className="web-menu-heading">{it.label}</div> : (
                it.note ? <div key={'nt' + k} className="web-menu-note" title={it.hint || undefined}>{it.label}</div> : (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={'web-menu-item'
                  + (it.disabled ? ' is-disabled' : '')
                  + (activeIdx === k ? ' is-active' : '')}
                aria-disabled={it.disabled ? 'true' : undefined}
                title={it.hint || undefined}
                onMouseEnter={() => setActiveIdx(it.disabled ? -1 : k)}
                onClick={() => fire(k)}
              >
                <span className="web-menu-label">{it.label}</span>
                {it.keys && <span className="web-menu-keys">{it.keys}</span>}
              </button>
                )
              )
            )
          ))}
        </div>,
        document.body
      )}

      {/* 拖动区：把剩余空白全吃掉，双击由系统负责最大化/还原（网页版没有窗口，不放） */}
      {hasWin && (
        <div className="bc-titlebar-drag" onDoubleClick={() => void host!.winControl?.('maximize-toggle')} />
      )}
      {!hasWin && <div className="bc-titlebar-spacer" />}

      {hasWin && (
        <div className="bc-titlebar-win">
        <button className="bc-win-btn" title="最小化" aria-label="最小化" onClick={() => void host!.winControl?.('minimize')}>
          <GlyphMin />
        </button>
        <button
          className="bc-win-btn"
          title={maximized ? '还原' : '最大化'}
          aria-label={maximized ? '还原' : '最大化'}
          onClick={() => void host!.winControl?.('maximize-toggle')}
        >
          {maximized ? <GlyphRestore /> : <GlyphMax />}
        </button>
        <button className="bc-win-btn is-close" title="关闭" aria-label="关闭" onClick={() => void host!.winControl?.('close')}>
          <GlyphClose />
        </button>
        </div>
      )}
    </div>
  );
}

export default TitleBar;
