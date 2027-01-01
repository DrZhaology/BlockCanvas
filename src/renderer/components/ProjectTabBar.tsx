import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTabStore, isEmptyProject, type ProjectTab } from '@store/tabStore';
import { useScene } from '@store/sceneStore';
import type { SceneGraph } from '@lib/types';
import { activePageOf, pageCount } from '@shared/scenePages';
import { siteOf } from '@shared/siteMap';
import { bcImgRef } from '@lib/bcImgRef';
import { showToast } from '@lib/toast';
import { TipsTicker } from './TipsTicker';
import { Icon } from './Icon';
import { TabPagesBadge } from './TabPagesBadge';
import { PageCardsStrip } from './PageCardsStrip';
import { MultiPageModal, type MultiPageModalMode } from './MultiPageModal';
import { appConfirm } from '@lib/appConfirm';
import { requestTabClose } from './TabCloseGuard';
import { useTabDrag } from '@lib/tabDrag';

// BlockCanvas · Windows 11 记事本风格项目多标签栏 (ProjectTabBar)
// 遵循《设计语言规范》与 VS Code 标准交互：
// - 【铅笔图标前置】：放在项目名称左侧，清晰直观，点击或双击即可就地重命名
// - 【VS Code 一模一样的圆点与叉逻辑】：
//     * 未保存 (isDirty)：默认展示圆点 ●，鼠标悬停 (hover) 时圆点变为关闭叉 ×（点击关闭前提示保存）；
//     * 已保存 (!isDirty)：始终直接展示关闭叉 ×，随时可点击关闭，无需等待 hover。
// - v0.4.3：标签宽度自适应（少→平分变宽，多→压缩+滚动）；「＋新建」移出滚动区；
//   右侧常驻「小技巧」轮播条（只留 × 关闭，双击换一条）。
//
// v0.4.7 第 13 批把「进入 / 退出多页」的动画顺序按用户口述重排（见下方 Phase 注释），
// 并把拖动排序抽到 lib/tabDrag.ts（项目标签与页面标签共用同一套手感）。

/**
 * 进入 / 退出多页卡片时的动画档位（用户第 13 批口述的顺序）：
 *
 *   进入：「当前多页面项目的标签页保持不变，直到第三步 / 其他标签页向下移动，消失在标签页栏 /
 *          多页面标签页分裂，分裂成不同页面的标签页 / 左侧的返回和 + 号按钮直接淡入淡出即可」
 *   退出：「左侧的返回和 + 号淡出 / 所有页面聚合，合成一个多页面的标签页，所在位置是进入
 *          这个多页面项目之前的位置 / 其他标签页往上出现」
 *
 * 于是拆成六个档：
 *   in-sink   其他标签向下退场（当前标签不动、卡片还没出现）
 *   in-burst  页面卡片从多页标签的位置横向"分裂"出来（返回 / ＋ 仍隐藏）
 *   in-ready  返回 / ＋ 淡入，动画收尾
 *   out-fade  返回 / ＋ 先淡出
 *   out-merge 所有页面标签向原来那张多页标签的位置聚合
 *   out-rise  其他标签从下面升回来
 */
type Phase = 'idle' | 'in-sink' | 'in-burst' | 'in-ready' | 'out-fade' | 'out-merge' | 'out-rise';

/**
 * 这个工程该拿什么当"项目图标"（v0.4.7 第 20 批）。
 *
 * 用户原话：「有 favicon 的网页项目，标题栏的前面本来修改项目名称的铅笔图标就变成设置的 favicon。」
 *
 * 优先级：**当前页自己的 favicon** > 全局 favicon（`site.globalIcon`）> 空（继续显示铅笔）。
 * 为什么当前页优先：标签栏此时代表的是"正在编辑的这一页"，
 * 而各页本来就可以各有各的图标（多页工程常见：首页用 A、后台页用 B）。
 */
function tabIconOf(scene: SceneGraph): string {
  const pageIcon = activePageOf(scene)?.icon ?? '';
  return String(pageIcon || siteOf(scene).globalIcon || '').trim();
}

export function ProjectTabBar() {
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const switchTab = useTabStore((s) => s.switchTab);
  const newTab = useTabStore((s) => s.newTab);

  /**
   * v0.4.6：关闭标签改走**关闭闸门**（有未保存修改会弹「保存 / 不保存 / 取消」）。
   * 干净标签由闸门内部直接关，行为与以前一致。
   */
  const closeTabAnimated = (id: string) => requestTabClose(id);
  /** 关闭动画：先让标签往下飞 150ms 再真的关 */
  const closeWithAnim = (id: string) => {
    setClosingId(id);
    window.setTimeout(() => { setClosingId(null); closeTabAnimated(id); }, 150);
  };

  /**
   * v0.4.7 第 8 批：标签上的「单页 / 多页」标识。
   * 页数只从**当前激活标签的实时场景**取（选一个数字，不会因为场景对象变化而重渲染）；
   * 非激活标签用它自己存档里的 scene（tabStore 的标签自带 scene 副本）。
   */
  const livePages = useScene((s) => pageCount(s.scene));
  /**
   * 当前标签的图标：从**实时场景**取（用户在「页面信息」里换了 favicon，
   * 标签栏要立刻跟着变；selector 返回字符串，不会因为场景对象变化而白重渲染）。
   * 非激活标签用它自己存档里的 scene（见下面 tabIconOf(tab.scene)）。
   */
  const liveTabIcon = useScene((s) => tabIconOf(s.scene));
  const [pageModal, setPageModal] = useState<{ tabId: string; mode: MultiPageModalMode; name: string } | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  /** 进入多页前那张标签的左边位置（相对标签条内容区左沿）—— 分裂 / 聚合都以它为原点 */
  const [aggX, setAggX] = useState(0);
  const [converting, setConverting] = useState(false);

  const barRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const actionsRect = useRef<DOMRect | null>(null);
  /** 最近一次"没进卡片模式"时量到的当前标签位置（卡片模式里量不到，所以随时缓存） */
  const lastActiveRect = useRef<{ left: number; width: number }>({ left: 8, width: 160 });

  /**
   * 页面卡片模式（用户："进入多页面的标签的时候，整个上方的标签栏瞬间变化，
   * 变成这个多页面项目的各个页面…最左侧放一个返回按钮"）。
   * 状态只有一个「用户点了返回的是哪个标签」。
   */
  const activeTabObj = tabs.find((t) => t.id === activeTabId) ?? null;
  const multiPages = livePages > 1 && activeTabObj?.kind !== 'snapshot';
  const [tabsBarFor, setTabsBarFor] = useState<string | null>(null);
  const cardsMode = Boolean(activeTabObj) && multiPages && tabsBarFor !== activeTabId;

  // 切到别的标签后"刚才为谁按过返回"就作废
  const prevActiveId = useRef(activeTabId);
  useEffect(() => {
    if (prevActiveId.current === activeTabId) return;
    prevActiveId.current = activeTabId;
    setTabsBarFor(null);
  }, [activeTabId]);

  // 卡片模式下量不到标签位置，所以在标签条存在时随时缓存当前标签的位置
  useLayoutEffect(() => {
    if (cardsMode) return;
    const bar = barRef.current;
    const el = stripRef.current?.querySelector<HTMLElement>('.tab-item.active');
    if (!bar || !el) return;
    const b = bar.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(bar).paddingLeft) || 0;
    lastActiveRect.current = { left: r.left - b.left - pad, width: r.width };
  });

  /**
   * 动画档位推进。cardsMode 一变就开跑：
   * 用 useLayoutEffect（而非 useEffect）是为了在**浏览器绘制之前**就切到第一档，
   * 否则会先闪一帧"卡片已经出现"再退回"标签下沉"。
   */
  const prevCards = useRef(cardsMode);
  const timers = useRef<number[]>([]);
  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useLayoutEffect(() => {
    if (prevCards.current === cardsMode) return;
    prevCards.current = cardsMode;
    clearTimers();
    if (cardsMode) {
      setAggX(lastActiveRect.current.left);
      setPhase('in-sink');
      timers.current.push(
        window.setTimeout(() => setPhase('in-burst'), 170),
        window.setTimeout(() => setPhase('in-ready'), 340),
        window.setTimeout(() => setPhase('idle'), 640)
      );
    } else {
      setPhase('out-fade');
      timers.current.push(
        window.setTimeout(() => setPhase('out-merge'), 130),
        window.setTimeout(() => setPhase('out-rise'), 370),
        window.setTimeout(() => setPhase('idle'), 720)
      );
    }
  }, [cardsMode]);
  useEffect(() => clearTimers, []);

  const inSink = phase === 'in-sink';
  const isExiting = phase === 'out-fade' || phase === 'out-merge' || phase === 'out-rise';
  /** 卡片栏什么时候渲染：正常卡片模式（下沉档除外）+ 退出前两档（留一帧演聚合，避免闪） */
  const showCards = (cardsMode && !inSink) || phase === 'out-fade' || phase === 'out-merge';
  /** 标签条什么时候渲染：非卡片模式 / 进入首档（还在下沉）/ 整段退出过程 */
  const showTabs = !cardsMode || inSink || isExiting;
  const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));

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
    el.style.transition = 'none';
    el.style.transform = `translateX(${dx}px)`;
    requestAnimationFrame(() => {
      el.style.transition = 'transform 200ms cubic-bezier(.2,0,0,1)';
      el.style.transform = '';
    });
  }, [tabs.length]);

  /**
   * 拖动排序（v0.4.7 第 13 批抽成公共 hook）：
   * 长按 180ms 才进拖动，拖动期间只写 transform（DOM 顺序不动），松手先滑到槽位再重排。
   */
  const { drag, beginPress, endPress, offsetOf, suppressedClick } = useTabDrag({
    onDrop: (id, to) => useTabStore.getState().reorderTab(id, to)
  });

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
    if (tab.id !== useTabStore.getState().activeTabId) useTabStore.getState().switchTab(tab.id);
    const n = tab.kind === 'snapshot' ? 0 : pageCount(tab.scene);
    setPageModal({ tabId: tab.id, mode: n > 1 ? 'already' : 'convert', name: tab.name });
  };

  /** 返回首页：会话都保留，只是把视图切到会话页 */
  const goHome = () => window.dispatchEvent(new CustomEvent('bc:go-home'));

  /** 单页 → 多页：加一页并切过去（这一步本身就在撤销栈里，能 Ctrl+Z 回来） */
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
  const [overflow, setOverflow] = useState(false);
  /**
   * v0.4.7 第 14 批：只有**真正新开**的标签播一次浮入。
   * 以前把 `animation: bcTabFloatIn` 直接挂在 `.tab-item` 公共类上，页面卡片也带着这个类，
   * 相位类一换动画属性就从一个名字回落到另一个名字 → 浏览器从 0 重播 →
   * 用户看到"进入多页后整条标签闪烁很多下，像刷新"。
   */
  const [enteringIds, setEnteringIds] = useState<Set<string>>(new Set());
  const prevIdsRef = useRef<string[]>(tabs.map((t) => t.id));
  useEffect(() => {
    const prev = new Set(prevIdsRef.current);
    const nextIds = tabs.map((t) => t.id);
    prevIdsRef.current = nextIds;
    const added = nextIds.filter((id) => !prev.has(id));
    if (added.length === 0) return;
    setEnteringIds(new Set(added));
    const timer = window.setTimeout(() => setEnteringIds(new Set()), 320);
    return () => window.clearTimeout(timer);
  }, [tabs]);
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
    // 干净标签（无任何修改）→ 直接关；改过 + 已有文件 → 提示保存后关闭；
    // 改过 + 从未保存过 → 明确警告"关闭后无法找回"。只读快照直接关。
    if (tab.kind === 'snapshot') {
      closeWithAnim(tab.id);
      return;
    }

    const isActiveTab = tab.id === useTabStore.getState().activeTabId;
    const liveScene = isActiveTab ? useScene.getState().scene : tab.scene;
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
      ref={barRef}
      className={'project-tab-bar'
        + (overflow && !cardsMode ? ' tabs-overflow' : '')
        + (showCards ? ' is-page-cards' : '')
        + (isExiting ? ' is-exiting' : '')
        + (phase !== 'idle' ? ' split-' + phase : '')}
      data-bc-avoid="tabbar"
      data-bar={showCards ? 'pages' : 'tabs'}
      data-phase={phase}
    >
      {showTabs && (
        <div className={'tab-strip bc-hscroll' + (overflow ? ' has-overflow' : '')} ref={stripRef}>
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingId === tab.id;
            const dist = Math.abs(idx - activeIdx);
            // 这一张标签要显示 favicon 吗（快照标签永远是相机，不参与）
            const tabIcon = tab.kind === 'snapshot' ? '' : (isActive ? liveTabIcon : tabIconOf(tab.scene));
            return (
              <div
                key={tab.id}
                className={'tab-item'
                  + (isActive ? ' active' : '')
                  + (tab.isDirty ? ' is-dirty' : '')
                  + (tab.kind === 'snapshot' ? ' is-snapshot' : '')
                  + (closingId === tab.id ? ' is-closing' : '')
                  + (enteringIds.has(tab.id) ? ' is-entering' : '')
                  + (drag?.id === tab.id && drag.armed ? ' is-dragging' : '')
                  + (drag?.settling && drag.id === tab.id ? ' is-settling' : '')
                  + (drag && drag.armed && drag.id !== tab.id ? ' is-shifting' : '')}
                style={{
                  ...(isExiting ? { ['--rise-i']: String(dist) } as React.CSSProperties : {}),
                  ...(offsetOf(idx, tab.id) ? { transform: offsetOf(idx, tab.id) } : {})
                }}
                data-tab-id={tab.id}
                onClick={() => goTab(tab)}
                onPointerDown={(e) => beginPress(e, tab.id)}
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
                    /* 第 20 批：设了 favicon 就把铅笔换成图标 —— 但**点击行为不变**（还是改项目名），
                       所以 title 写清"这颗图标同时也是改名入口"，否则用户会以为它是"换图标"按钮。 */
                    title={tabIcon ? '项目图标：点击修改项目名' : '重命名此项目'}
                  >
                    {tabIcon
                      /* 用行内尺寸而不是新写一条 .tab-* 样式：
                         我的新样式分片属于 inspector 域，写 tabbar 的选择器会越界
                         （probe-css-domains 的前缀归位检查会报）。 */
                      ? <img
                          className="tab-rename-ico"
                          src={bcImgRef(tabIcon)}
                          alt=""
                          style={{ width: 14, height: 14, borderRadius: 3, objectFit: 'contain', display: 'block' }}
                        />
                      : <Icon name="pencil" size={12} />}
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

          {/* 新建 + 返回首页都搬进标签条里、紧跟最后一张卡片；顺序：新建 · 返回首页 */}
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

      {showCards && activeTabObj && (
        <PageCardsStrip
          projectName={activeTabObj.name}
          dirty={Boolean(activeTabObj.isDirty)}
          aggX={aggX}
          phase={phase === 'in-burst' ? 'burst' : phase === 'in-ready' ? 'ready' : phase === 'out-fade' ? 'fade' : phase === 'out-merge' ? 'merge' : null}
          onBack={() => setTabsBarFor(activeTabId)}
          onOpenInfo={() => openPagesModal(activeTabObj)}
        />
      )}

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
