import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTabStore, isEmptyProject, type ProjectTab } from '@store/tabStore';
import { useScene } from '@store/sceneStore';
import { pageCount } from '@shared/scenePages';
import { showToast } from '@lib/toast';
import { TipsTicker } from './TipsTicker';
import { Icon } from './Icon';
import { TabPagesBadge } from './TabPagesBadge';
import { PageCardsStrip } from './PageCardsStrip';
import { MultiPageModal, type MultiPageModalMode } from './MultiPageModal';
import { appConfirm } from '@lib/appConfirm';
import { requestTabClose } from './TabCloseGuard';

// BlockCanvas · Windows 11 记事本风格项目多标签栏 (ProjectTabBar)
// 遵循《设计语言规范》与 VS Code 标准交互：
// - 【铅笔图标前置】：放在项目名称左侧，清晰直观，点击或双击即可就地重命名
// - 【VS Code 一模一样的圆点与叉逻辑】：
//     * 未保存 (isDirty)：默认展示圆点 ●，鼠标悬停 (hover) 时圆点变为关闭叉 ×（点击关闭前提示保存）；
//     * 已保存 (!isDirty)：始终直接展示关闭叉 ×，随时可点击关闭，无需等待 hover。
// - v0.4.3：标签宽度自适应（少→平分变宽，多→压缩+滚动）；「＋新建」移出滚动区；
//   右侧常驻「小技巧」轮播条（只留 × 关闭，双击换一条）。

export function ProjectTabBar() {
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const switchTab = useTabStore((s) => s.switchTab);
  /**
   * v0.4.6：关闭标签改走**关闭闸门**（有未保存修改会弹「保存 / 不保存 / 取消」）。
   * 以前直接 closeTab，脏标签被关掉等于默默丢一整段编辑（用户反馈）。
   * 干净标签由闸门内部直接关，行为与以前一致。
   * View Transition 在无 GPU / 软件渲染环境里会让 GPU 进程崩，所以这里仍然不做过渡。
   */
  const closeTabAnimated = (id: string) => requestTabClose(id);
  /** 关闭动画：先让标签往下飞 150ms 再真的关（用户要求"删除标签页也要向下的退出动画"） */
  const closeWithAnim = (id: string) => {
    setClosingId(id);
    window.setTimeout(() => { setClosingId(null); closeTabAnimated(id); }, 150);
  };
  const newTab = useTabStore((s) => s.newTab);

  /**
   * v0.4.7 第 8 批：标签上的「单页 / 多页」标识。
   *
   * 页数只从**当前激活标签的实时场景**取（选一个数字，不会因为场景对象变化而重渲染）；
   * 非激活标签用它自己存档里的 scene（tabStore 的标签自带 scene 副本）。
   */
  const livePages = useScene((s) => pageCount(s.scene));
  const [pageModal, setPageModal] = useState<{ tabId: string; mode: MultiPageModalMode; name: string } | null>(null);
  /** 正在播"向下退出"动画的标签（关闭前先让它飞走） */
  const [closingId, setClosingId] = useState<string | null>(null);
  /** 进入/退出页面卡片时的"分裂/收拢"动画窗口（此时两侧标签要飞出/飞回） */
  const [split, setSplit] = useState<'in' | 'out' | null>(null);
  const [converting, setConverting] = useState(false);

  /**
   * v0.4.7 第 12 批：长按拖动排序（模仿 Edge）。
   *   pressTimer：按住 180ms 才进入拖动（避免和"点击切标签"打架）；
   *   drag：记录起始 X、被拖标签、它开始时的下标、宽度、以及"将要落到的下标"。
   * 拖动过程中**不改 DOM 顺序**，只用 translateX 让被拖的跟着手走、其余按落点让位；
   * 松手时才真的 reorderTab —— 这样不会因为高频重排把点击/滚动搞乱。
   */
  const [drag, setDrag] = useState<{ id: string; startX: number; from: number; to: number; step: number } | null>(null);
  const dragRef = useRef<typeof drag>(null);
  dragRef.current = drag;
  const pressTimer = useRef(0);
  const suppressedClick = useRef(false);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const actionsRect = useRef<DOMRect | null>(null);

  /**
   * v0.4.7 第 9 批：**页面卡片模式**（用户："进入多页面的标签的时候，整个上方的标签栏
   * 瞬间变化，变成这个多页面项目的各个页面…最左侧放一个返回按钮"）。
   *
   * 状态只有一个「用户点了返回的是哪个标签」：
   *   · 当前标签是多页 且 没为它按过返回 → 整条标签栏换成页面卡片（PageCardsStrip）；
   *   · 按过返回 → 回到项目标签条，**页面不动**（返回只改显示，不碰 scene）；
   *   · 再点一次这个多页项目的标签 → `tabsBarFor` 清掉 → 又进入卡片。
   *
   * ⚠ 别的项目标签在卡片模式下不渲染（用户明确："切换项目必须先返回"），
   *   所以"当前项目是谁"只剩返回按钮代表 —— 它带着 `tab-item active` 类与单/多页标识。
   */
  const activeTabObj = tabs.find((t) => t.id === activeTabId) ?? null;
  const multiPages = livePages > 1 && activeTabObj?.kind !== 'snapshot';
  const [tabsBarFor, setTabsBarFor] = useState<string | null>(null);
  const cardsMode = Boolean(activeTabObj) && multiPages && tabsBarFor !== activeTabId;

  // 切到别的标签后"刚才为谁按过返回"就作废（否则从 A 返回、切到 B、再切回 A 会莫名其妙停在标签条）
  const prevActiveId = useRef(activeTabId);
  useEffect(() => {
    if (prevActiveId.current === activeTabId) return;
    prevActiveId.current = activeTabId;
    setTabsBarFor(null);
  }, [activeTabId]);

  /**
   * 动作按钮（新建 / 返回首页）的"让位"动画：
   * 标签数量一变，按钮的位置会整体平移（它是 flex 里跟在最后一张卡后面的）。
   * 浏览器不会给布局位移做过渡，所以用 FLIP：先记旧位置，渲染后量新位置，反向位移再归零。
   */
  useLayoutEffect(() => {
    const el = actionsRef.current;
    if (!el) { actionsRect.current = null; return; }
    const now = el.getBoundingClientRect();
    const prev = actionsRect.current;
    actionsRect.current = now;
    if (!prev) return;
    const dx = prev.left - now.left;
    if (Math.abs(dx) < 1) return;
    el.style.transition = "none";
    el.style.transform = `translateX(${dx}px)`;
    requestAnimationFrame(() => {
      el.style.transition = "transform 200ms cubic-bezier(.2,0,0,1)";
      el.style.transform = "";
    });
  }, [tabs.length]);

  /** 开始拖动前先确认是"按住不动"（长按）：移动超过 6px 就取消长按，算普通点击/滚动 */
  const beginPress = (e: React.PointerEvent, tab: ProjectTab, idx: number) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const rects = Array.from(el.parentElement?.querySelectorAll<HTMLElement>(".tab-item") ?? []);
    const startX = e.clientX;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => {
      const own = el.getBoundingClientRect();
      // 步长 = 自己宽度 + gap（用相邻两张的差值算，宽度不一致时也稳妥）
      const nextEl = rects[idx + 1] ?? rects[idx - 1];
      const step = nextEl ? Math.abs(nextEl.getBoundingClientRect().left - own.left) : own.width + 2;
      suppressedClick.current = true;
      setDrag({ id: tab.id, startX, from: idx, to: idx, step: Math.max(24, step) });
    }, 180);
  };

  const endPress = () => {
    window.clearTimeout(pressTimer.current);
  };

  // 拖动期间监听 window：算出落点下标（松手才提交）
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const delta = e.clientX - d.startX;
      const shift = Math.round(delta / d.step);
      const last = useTabStore.getState().tabs.length - 1;
      const to = Math.max(0, Math.min(last, d.from + shift));
      if (to !== d.to) setDrag({ ...d, to });
    };
    const onUp = () => {
      const d = dragRef.current;
      window.clearTimeout(pressTimer.current);
      if (d && d.to !== d.from) useTabStore.getState().reorderTab(d.id, d.to);
      setDrag(null);
      // 松手后短时间内不要触发"点击切标签"
      window.setTimeout(() => { suppressedClick.current = false; }, 60);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setDrag(null); suppressedClick.current = false; } };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [drag]);

  /** 拖动时每张标签的位移：被拖的跟手，其余按落点让位（Edge 的手感） */
  const dragOffsetOf = (idx: number, id: string): string | undefined => {
    if (!drag) return undefined;
    if (id === drag.id) {
      const delta = drag.to === drag.from ? 0 : (drag.to - drag.from) * drag.step;
      return `translateX(${delta}px) scale(1.02)`;
    }
    if (drag.to > drag.from && idx > drag.from && idx <= drag.to) return `translateX(${-drag.step}px)`;
    if (drag.to < drag.from && idx >= drag.to && idx < drag.from) return `translateX(${drag.step}px)`;
    return undefined;
  };

  const goTab = (tab: ProjectTab) => {
    if (suppressedClick.current) return;
    if (tab.id === useTabStore.getState().activeTabId) {
      // 点自己：多页项目 = 再次进入页面卡片（单页项目点了没别的意思）
      setTabsBarFor((cur) => (cur === tab.id ? null : cur));
      return;
    }
    setTabsBarFor(null);
    switchTab(tab.id);
  };

  const openPagesModal = (tab: ProjectTab) => {
    // 非激活标签先切过去：转换要改"当前文档"，在别的标签上偷偷改会让人莫名其妙
    if (tab.id !== useTabStore.getState().activeTabId) useTabStore.getState().switchTab(tab.id);
    const n = tab.kind === 'snapshot' ? 0 : pageCount(tab.scene);
    setPageModal({ tabId: tab.id, mode: n > 1 ? 'already' : 'convert', name: tab.name });
  };

  /** 单页 → 多页：加一页并切过去（这一步本身就在撤销栈里，能 Ctrl+Z 回来） */
  /**
   * 进入/退出多页卡片时的动画窗口（用户要求：两侧标签非线性飞出，然后卡片展开）。
   * 只在"同一标签从单条切到卡片/切回"时播；首次进入多页标签也播。
   */
  useEffect(() => {
    if (cardsMode) {
      setSplit('in');
      const t = window.setTimeout(() => setSplit(null), 340);
      return () => window.clearTimeout(t);
    }
    setSplit('out');
    const t = window.setTimeout(() => setSplit(null), 300);
    return () => window.clearTimeout(t);
  }, [cardsMode]);

  /** 返回首页：会话都保留，只是把视图切到会话页 */
  const goHome = () => window.dispatchEvent(new CustomEvent('bc:go-home'));

  const doConvert = () => {
    setConverting(true);
    try {
      useScene.getState().addPage('第 2 页');
      setPageModal(null);
      showToast('已转为多页项目：上方换成页面卡片，点卡片切换、末尾 ＋ 加页');
    } finally {
      setConverting(false);
    }
  };

  // 双击/点击铅笔重命名状态
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  // 标签条是否已经放不下（出现横向滚动）——放不下时标签不再强行平分宽度
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = stripRef.current;
    if (!el) { setOverflow(false); return; }
    const update = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tabs, cardsMode]);

  const startRename = (e: React.MouseEvent, tab: ProjectTab) => {
    e.stopPropagation();
    setEditingId(tab.id);
    setEditName(tab.name);
  };

  const finishRename = (tab: ProjectTab) => {
    setEditingId(null);
    const n = editName.trim();
    if (n && n !== tab.name) {
      useTabStore.getState().setTabSaved(tab.id, tab.filePath || '', n);
    }
  };

  const handleClose = async (e: React.MouseEvent, tab: ProjectTab) => {
    e.stopPropagation();

    // —— v0.4.1 修复：未保存标签关闭保护（模仿记事本）——
    // 过去的 BUG：新建标签页写了内容、从未 Ctrl+S 时，点 × 会被【无提示直接关闭】，
    // 且该标签同时从会话恢复（data/session.json）里移除 —— 项目就这么丢了。
    //
    // 现在的策略：
    //  · 干净标签（无任何修改）→ 直接关，无感；
    //  · 改过 + 已有文件 → 提示"保存后关闭"（确定=保存并关；取消=保持打开）；
    //  · 改过 + 从未保存过 → 明确警告"关闭后无法找回"（确定=放弃；取消=留着）。
    // 关闭整个软件时的会话恢复特性不受影响：没被 × 关掉的标签（含未保存草稿）仍走
    // data/session.json 原地恢复，下次打开还是一样的界面。
    // —— v0.4.3：完全空的项目直接关 ——
    // 只读快照标签：本来就没有"保存"这回事，直接关（v0.4.5）
    if (tab.kind === 'snapshot') {
      closeWithAnim(tab.id);
      return;
    }

    // 新建标签默认 isDirty=true（否则连"要不要保存"都不会问），但"不小心点出来、
    // 什么都没放"的空壳再拦一道就很烦。根容器没有子元素 + 页面 CSS / 设计变量仍是
    // 出厂状态 = 完全空且没有撤销历史，直接关闭；只要动过任何东西，仍走下面的二次确认。
    const isActiveTab = tab.id === useTabStore.getState().activeTabId;
    const liveScene = isActiveTab ? useScene.getState().scene : tab.scene;
    // —— v0.4.4：空壳直接关，但有过撤销历史（画过又删掉 / 撤销回去）就拦一道 ——
    // "看着空"不等于"没动过"：撤销栈非空说明这块画布真的被编辑过，静默关掉容易误删项目。
    // 撤销栈属于当前文档，只有激活标签读得到它；非激活标签拿不到历史，按"无历史"处理
    //（保持原来的静默关闭行为，不因此弹窗）。
    const hasUndoHistory = isActiveTab && useScene.getState().history.past.length > 0;
    if (isEmptyProject(liveScene) && !hasUndoHistory) {
      closeWithAnim(tab.id);
      return;
    }

    if (tab.isDirty) {
      if (tab.filePath) {
        const saveFirst = await appConfirm({
          title: '关闭前保存',
          body: `项目「${tab.name}」有未保存的修改。\n\n确定 = 保存并关闭\n取消 = 保持打开（不关闭）`,
          okText: '保存并关闭',
          cancelText: '保持打开'
        });
        if (!saveFirst) return;
        const curScene = useScene.getState().scene;
        const hist = useScene.getState().history;
        window.bc.saveProject({ name: tab.name, scene: curScene, history: { past: hist.past, future: hist.future } }, false, tab.filePath).then(() => {
          useTabStore.getState().setTabSaved(tab.id, tab.filePath!, tab.name);
          closeWithAnim(tab.id);
        });
        return;
      }
      const abandon = await appConfirm({
        title: '未保存的项目',
        body: `「${tab.name}」还没有保存过（Ctrl+S 可保存为 .bcproj 工程文件）。\n\n` +
          `直接关闭后，这个项目将从标签列表移除且无法找回。\n` +
          `（提示：不点关闭按钮、直接退出软件的话，未保存草稿仍会在下次打开时恢复）\n\n` +
          `确定要直接关闭吗？`,
        okText: '直接关闭',
        cancelText: '留着',
        danger: true
      });
      if (!abandon) return;
      closeWithAnim(tab.id);
      return;
    }

    closeWithAnim(tab.id);
  };

  return (
    <div
      className={"project-tab-bar" + (overflow && !cardsMode ? " tabs-overflow" : "") + (cardsMode ? " is-page-cards" : "") + (split ? " is-splitting split-" + split : "")}
      data-bc-avoid="tabbar"
      data-bar={cardsMode ? 'pages' : 'tabs'}
    >
      {(cardsMode || split === 'out') && activeTabObj && (
        <>
          <PageCardsStrip
            projectName={activeTabObj.name}
            onBack={() => setTabsBarFor(activeTabId)}
            onOpenInfo={() => openPagesModal(activeTabObj)}
            leaving={!cardsMode}
          />
          {/*
            分裂动画窗口（用户要求：两侧标签飞出 → 卡片展开）。
            cardsMode 一变真，下面那条真实标签条同一次渲染就被卸载了 —— 没有元素可飞，
            "飞出"只剩类名。所以这里在 340ms 内渲染一层**只读的标签影子**，
            真正负责飞出；窗口结束自动消失（不拦点击）。
          */}
          {split === 'in' && (
            <div className="tab-strip-ghost" aria-hidden="true">
              {tabs.map((tab, idx) => {
                const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
                const dir = idx < activeIdx ? -1 : 1;
                return (
                  <div
                    key={tab.id}
                    className={'tab-item is-ghost is-flying' + (tab.id === activeTabId ? ' active' : '')}
                    style={{ ['--fly']: `${dir * 130}%` } as React.CSSProperties}
                  >
                    <span className="tab-title">{tab.name}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
      {/* 退出卡片时：卡片留一帧演"收起"，标签同时从两侧飞回来（同帧同屏，所以不会闪） */}
      {!cardsMode && (
        <div className={"tab-strip bc-hscroll" + (overflow ? " has-overflow" : "")} ref={stripRef}>
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingId === tab.id;
            const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
            // 分裂动画时：在当前标签左边的往左飞、右边的往右飞
            const flyDir = idx < activeIdx ? -1 : 1;

            return (
              <div
                key={tab.id}
                className={"tab-item" + (isActive ? " active" : "") + (tab.isDirty ? " is-dirty" : "") + (tab.kind === 'snapshot' ? " is-snapshot" : "") + (closingId === tab.id ? " is-closing" : "") + (split ? " is-flying" : "") + (drag?.id === tab.id ? " is-dragging" : "") + (drag && drag.id !== tab.id ? " is-shifting" : "")}
                style={{
                  ...(split ? { ['--fly']: String(flyDir * 130) + '%' } as React.CSSProperties : {}),
                  ...(dragOffsetOf(idx, tab.id) ? { transform: dragOffsetOf(idx, tab.id) } : {})
                }}
                onClick={() => goTab(tab)}
                onPointerDown={(e) => beginPress(e, tab, idx)}
                onPointerUp={endPress}
                onPointerLeave={endPress}
                onDoubleClick={(e) => { if (tab.kind !== 'snapshot') startRename(e, tab); }}
                title={tab.kind === 'snapshot'
                  ? `${tab.name}\n只读快照预览（不可保存，关闭时不会提示保存）`
                  : (tab.filePath ? `${tab.name}\n路径: ${tab.filePath}\n(点击铅笔按钮或双击重命名)` : `${tab.name} (未保存，点击铅笔按钮或双击重命名)`)}
              >
                {/* 铅笔图标放到前面（快照标签换成相机，且不可重命名） */}
                {tab.kind === 'snapshot' ? (
                  <span className="tab-snap-ico" title="只读快照"><Icon name="camera" size={12} /></span>
                ) : (
                  <button
                    className="tab-rename-btn-front"
                    onClick={(e) => startRename(e, tab)}
                    title="重命名此项目"
                  >
                    <Icon name="pencil" size={12} />
                  </button>
                )}

                {isEditing ? (
                  <input
                    type="text"
                    className="tab-rename-input"
                    value={editName}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setEditName(e.target.value)}
                    onBlur={() => finishRename(tab)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') finishRename(tab);
                      else if (e.key === 'Escape') setEditingId(null);
                    }}
                  />
                ) : (
                  <span className="tab-title">{tab.name}</span>
                )}

                {/* 单页 / 多页 标识：点它才知道这个工程是"一页"还是"一个小网站" */}
                <TabPagesBadge
                  pages={tab.id === activeTabId ? livePages : pageCount(tab.scene)}
                  hidden={tab.kind === 'snapshot'}
                  onClick={() => openPagesModal(tab)}
                />

                {/* VS Code 标准指示槽：未保存显示圆点(hover变叉)；已保存直接显示叉 */}
                <div className="tab-indicator-slot">
                  <span className="tab-dirty-dot" title="有未保存的修改 (Ctrl+S 保存)" />
                  <button
                    className="tab-close-btn"
                    onClick={(e) => handleClose(e, tab)}
                    title="关闭标签"
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              </div>
            );
          })}

          {/* v0.4.7 第 10 批（用户要求）：新建 + 返回首页都搬进标签条里、紧跟最后一张卡片；
              卡片往右长的时候它们跟着走（不再钉死在最右边）。顺序按用户选的：新建 · 返回首页。 */}
          <div className="tab-strip-actions" ref={actionsRef}>
            <button
              className="tab-add-inline"
              onClick={() => newTab()}
              title="新建空白项目工程 (Ctrl+N)"
            >
              <Icon name="plus" size={15} />
            </button>
            <button
              className="tab-home-inline"
              onClick={goHome}
              title="返回首页（所有会话都保留）"
            >
              <Icon name="home" size={15} />
            </button>
          </div>
        </div>
      )}

      {/* 帮助入口统一收进菜单「帮助 → 使用手册」(F1)，标签栏不再重复放一个「?」 */}
      {/* 小技巧轮播条：标签再多也常驻右端（自身允许收窄省略，绝不把标签挤没） */}
      <TipsTicker variant="tabbar" />

      <MultiPageModal
        open={Boolean(pageModal)}
        mode={pageModal?.mode ?? 'convert'}
        pages={livePages}
        projectName={pageModal?.name}
        busy={converting}
        onClose={() => setPageModal(null)}
        onConfirm={doConvert}
      />
    </div>
  );
}
