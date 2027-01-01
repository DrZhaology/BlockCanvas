// ============================================================================
// BlockCanvas · v0.4.6 竖屏「会话管理」页
// ----------------------------------------------------------------------------
// 用户原话：
//   「点击这个按钮后，进入一个新的页面，这个页面显示所有标签页的一个卡片，
//     卡片上方是缩略图，上方显示项目名称和×，这个×的按钮稍微大一点不要太小。
//     然后每行显示两个缩略图，可以上下滑动，就非常类似 Edge 手机版。
//     长按每个会话项目的卡片打开右键菜单，可以重命名，关闭等。」
//
// 第五轮反馈（本文件这一版就是照它改的）：
//   ① 进入要有高级动画：当前的画布缩小到多标签页的缩略图；
//   ② 卡片下边框明显偏粗 → 缩略图那条 border-bottom 叠在卡片边框上，去了；
//   ③ 缩略图只有文字没样式 → 走 exporter 出**和导出一模一样**的 HTML 再缩放；
//   ④ 页面底部要有「新建页面」按钮；
//   ⑤ 关闭动画以前只有第一张有 → 因为其余页是"脏"的，走的是确认浮层、根本没进动画。
//      现在确认面板就画在**卡片内部**，确认完照样播退场动画；
//   ⑥ 关闭保存提示放到卡片下面，进入 / 关闭都给动画。
//
// v0.4.7 第 9 批（多页工程 + 两个真机反馈）：
//   ⑦ 多页工程**一个大的框包住它所有页面**（用户："各个页面同时显示在会话页面，
//      只不过一个大的框包一起了。注意阴影和边框的应用，不要让显示变丑"）——
//      外层会话卡是唯一一层边框/投影，里面每页一张小卡只描边；
//   ⑧ 长按菜单：单页工程多一项「转为多页项目」（复用电脑端那个全屏说明；多页不显示，多不可变单）；
//   ⑨ 新建项目：卡片先播"出现"，再放大进入编辑器；进入已有项目也走放大进场（App 的 data-vtzoom）。
// ============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTabStore } from '@store/tabStore';
import { useScene } from '@store/sceneStore';
import { isTabDirty, saveTabThenClose } from '../TabCloseGuard';
import { exportHTML } from '@lib/exporter';
import { collectPages, activePageIdOf, pageCount } from '@shared/scenePages';
import { showToast } from '@lib/toast';
import { MultiPageModal } from '../MultiPageModal';
import type { SceneGraph } from '@lib/types';

/** 关闭动画时长（与 CSS 的 sessOut 保持一致） */
const CLOSE_MS = 190;
/** 缩略图高度（与 .sess-thumb 的 CSS 高度一致） */
const THUMB_H = 132;
/** 多页工程里那一格格小缩略图的高度（与 53 分片的 .sess-fold-card .sess-thumb 一致） */
const THUMB_H_COMPACT = 78;
/** 没有显式宽度时按这个宽度当基准（与导出的桌面画布量级一致） */
const FALLBACK_W = 1100;

const parseIntPx = (v?: string) => {
  const n = v ? parseInt(String(v), 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
};
void parseIntPx; // 保留工具函数（导出宽度兜底时曾用过，避免 tree-shake 争议）

// ── 缩略图：exporter 出的真 HTML + 缩放到卡片宽 ──────────────────────────────
// `compact`：多页工程的大框里那一格小缩略图 —— 高度更矮，量宽/取中间那块的比例要跟着改
//（写死 132 而 CSS 只有 78，展开的 iframe 会矮一截、卡片里露出的是页面顶部而不是中间）。
function SessThumb({ scene, compact }: { scene?: SceneGraph; compact?: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  const [contentW, setContentW] = useState(0);
  const thumbH = compact ? THUMB_H_COMPACT : THUMB_H;

  // 真实 HTML（和「导出 HTML」「预览」**完全相同的一份**），按 scene 引用记忆
  //
  // ⚠ 不要把 scene 拆成 `{root: 包一层的壳}` 再导出（v0.4.6 踩过）：
  //   exportHTML 不只看 root —— 它还要 `scene.tokens`（设计变量）、`scene.globalCss`、
  //   `scene.quickCss`、`scene.bodyExtra`。只传 root 的结果是：**元素的颜色/尺寸只要用了
  //   变量就全丢**，div 没有底色也没有宽高（塌成 0），最后缩略图里只剩文字。
  //   用户反馈"缩略图只有文字、没有 div"就是这个原因。
  const srcdoc = useMemo(() => {
    if (!scene?.root) return '';
    try {
      const html = exportHTML({ ...scene, selectedId: null, selectedIds: [] }).html || '';
      return html.includes('<body') ? html : '';
    } catch {
      return '';
    }
  }, [scene]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const onLoad = () => {
    const doc = boxRef.current?.querySelector('iframe')?.contentDocument;
    if (!doc) return;
    const st = doc.createElement('style');
    // 缩略图里不要滚动条、不要留白（量宽度时也靠这条把 body margin 清掉）
    st.textContent = 'html,body{margin:0;padding:0;overflow:hidden;}';
    doc.head.appendChild(st);
    const w = Math.max(doc.documentElement.scrollWidth, FALLBACK_W);
    if (w > 100) setContentW(w);
  };

  // 缩放：铺满卡片宽再放大 1.6 倍，取**页面中间**那一块（用户："缩略图只有文字没样式"）
  //
  // 为什么不是 1:1 整页缩放：桌面画布 1100~1920 宽缩到 188px 的卡片里只有 0.17 倍，
  // 纯文字页面看上去就是"一片小字"，色块、标题全糊掉。放大到 0.27 倍左右、只取中间
  // 那一段，卡片里能看清版式与配色（和浏览器标签页缩略图相比更"像预览"）。
  const ZOOM = 1.6;
  // ⚠ 量不到宽度也要有个默认值：以前量不到就渲染一个 visibility:hidden 的测量用 iframe，
  //   结果卡片里是**一片空白**（用户看到的就是"缩略图没有"）。现在永远渲染看得见的那一个。
  const cw = contentW > 0 ? contentW : FALLBACK_W;
  const scale = boxW > 0 ? (boxW / cw) * ZOOM : 0;
  const frameH = scale > 0 ? Math.ceil(thumbH / scale) : 0;

  return (
    <div className={'sess-thumb' + (compact ? ' is-compact' : '')} ref={boxRef} style={compact ? { height: thumbH } : undefined}>
      {srcdoc && scale > 0 ? (
        <iframe
          className="sess-thumb-frame"
          title="会话缩略图"
          srcDoc={srcdoc}
          scrolling="no"
          tabIndex={-1}
          onLoad={onLoad}
          style={{ width: cw, height: frameH, transform: `translateX(-50%) scale(${scale})` }}
        />
      ) : (
        <div className="sess-thumb-fallback">{srcdoc ? '正在生成预览…' : '这个页面的预览生成失败'}</div>
      )}
    </div>
  );
}

export function SessionsView({ onEnter }: { onEnter: () => void }) {
  const tabs = useTabStore((s) => s.tabs);
  const activeTabId = useTabStore((s) => s.activeTabId);
  const switchTab = useTabStore((s) => s.switchTab);

  /** 长按卡片 = 右键菜单（Windows 上长按等价于右键，用户就是这么叫的） */
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** 正在播关闭动画的卡片：动画放完才真的删 */
  const [leaving, setLeaving] = useState<string | null>(null);
  /** 「有未保存的修改」确认面板：画在**这张卡片内部**（用户要求下沉） */
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [confirmClosing, setConfirmClosing] = useState<string | null>(null);
  /**
   * 确认面板的位置（v0.4.7）：**贴住那颗 × 的下边缘**（用户明确要求）。
   * 卡片布局是"缩略图在上、名字 + × 在下"，所以面板要挂在卡片外面往下长，
   * 不能再排在卡片内部（那样会盖住缩略图，而且离 × 很远）。
   */
  const [confirmAt, setConfirmAt] = useState<{ left: number; top: number } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  /** 进场动画：播完就摘标记（只播一次） */
  const [entering, setEntering] = useState(true);
  /**
   * 刚新建出来的那张卡片：单独再播一次「出现」动画。
   * 用户原话：「移动端新建项目：会话页面会先没动画出现卡片然后直接进入，
   *   应该是新建卡片（出现动画），然后放大进入」—— 进场那一套只在页面挂载时播一次，
   * 新建的卡片是**后来才长出来的**，没有它上面那段就是"啪一下出现"。
   */
  const [arrived, setArrived] = useState<string | null>(null);
  /**
   * 点卡片进会话：先让**这张卡片放大淡出**（= 进会话页时"画布缩小成缩略图"的逆过程），
   * 200ms 后再切标签。用户原话：「会话页面点击会话进入的时候进入动画和退出动画同理，反过来。」
   */
  const [opening, setOpening] = useState<string | null>(null);
  /** 单 → 多页 转换弹层（复用电脑端那一个，全屏说明 + 明确确认） */
  const [convFor, setConvFor] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  /**
   * 多页工程里刚新建出来的那一页（v0.4.7 第 17 批）。
   *
   * 用户：「多页面项目新增页面也要有新增项目那个一样的动画，不然交互不明显」。
   * 新建项目走的是「卡片先弹出（is-arrived）→ 放大进入编辑器」，这里照抄前半段：
   * 新页那张小卡先弹一下，再（不自动进编辑器，用户还得先给它看看）。
   */
  const [pageArrived, setPageArrived] = useState<string | null>(null);
  /** 「新建页面」按钮的引用（关闭卡片后给它补一段 FLIP 位移动画） */
  const addRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // 进场要等整段动画播完才摘标记（560ms + 最多几张卡片的错峰延迟）
    const t = window.setTimeout(() => setEntering(false), 900);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menuFor]);

  /**
   * 点旁边关掉"关闭确认"（用户：「可以点击旁边关闭的」）。
   * 面板 Portal 到 body 之后就不在 `.sess-page` 的捕获范围里了，
   * 所以这里挂 window 捕获阶段：点面板自己、点 × 都不算"旁边"，
   * 其余任何地方一律收起（含第一条栏 / 第二条栏 / 页面空白）。
   */
  useEffect(() => {
    if (!confirmFor) return;
    const id = confirmFor;
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('.sess-confirm') || t?.closest?.('.sess-close')) return;
      closeConfirm(id);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
    // closeConfirm 是每次渲染新建的普通函数，行为只依赖 setState，不放进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmFor]);

  /** 干净标签（或已确认）：播 190ms 退场动画再删 */
  const animateOut = (id: string) => {
    if (leaving === id) return;
    /**
     * FLIP：先记下「新建页面」按钮**现在**的位置，等卡片真删掉（布局变了）再量一次，
     * 把差量用一次 Web Animation 补回来 —— 视觉上就是按钮被丝滑地顶上来。
     * 用户原话：「新建页面的时候，这个新建页面的按钮会直接瞬移，不会丝滑上下移动。」
     *
     * 为什么走 el.animate 而不是 React state + CSS transition：
     *   state 方案要连着两帧 setState（先放到旧位置、再放回 0），中间还得强制 reflow，
     *   一旦这两帧被 React 合并就完全不播。animate 是一次性命令，不依赖渲染时机。
     * ⚠ 用 getBoundingClientRect 而不是 offsetTop：前者相对视口，页面滚动量也算进去了。
     */
    const beforeTop = addRef.current?.getBoundingClientRect().top ?? null;
    setLeaving(id);
    window.setTimeout(() => {
      useTabStore.getState().closeTab(id);
      setLeaving((cur) => (cur === id ? null : cur));
      requestAnimationFrame(() => {
        const el = addRef.current;
        if (!el || beforeTop === null) return;
        const d = beforeTop - el.getBoundingClientRect().top;
        if (Math.abs(d) < 1) return;
        el.animate(
          [{ transform: `translateY(${d}px)` }, { transform: 'translateY(0)' }],
          { duration: 260, easing: 'cubic-bezier(0.2, 0, 0, 1)' }
        );
      });
    }, CLOSE_MS);
  };

  /** 关掉卡片里的确认面板（带退场动画） */
  const closeConfirm = (id: string) => {
    setConfirmClosing(id);
    window.setTimeout(() => {
      setConfirmFor((cur) => (cur === id ? null : cur));
      setConfirmAt(null);
      setConfirmClosing((cur) => (cur === id ? null : cur));
    }, 150);
  };

  /**
   * 打开确认面板。位置**永远按这张卡片自己的 ×** 算（不是按触发它的按钮）：
   * 用户要求「紧贴 × 按钮的下边缘」—— 从长按菜单点「关闭」进来时，
   * 触发点是菜单项而不是 ×，按菜单项定位就会飘到别处。
   */
  const askOrClose = (id: string, anchorRect?: DOMRect) => {
    if (!isTabDirty(id)) { animateOut(id); return; }
    setConfirmClosing(null);
    setConfirmFor(id);
    const closeRect = document
      .querySelector(`.sess-card[data-tab="${CSS.escape(id)}"] .sess-close`)
      ?.getBoundingClientRect();
    const r = closeRect || anchorRect;
    if (r) {
      const w = 224;
      const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
      const top = Math.min(r.bottom + 6, window.innerHeight - 190);
      setConfirmAt({ left, top });
    }
  };

  const doSaveAndClose = async (id: string) => {
    if (saving) return;
    setSaving(id);
    const ok = await saveTabThenClose(id);
    setSaving(null);
    if (ok) { setConfirmFor(null); setConfirmClosing(null); }
  };

  const doDiscardAndClose = (id: string) => {
    setConfirmFor(null);
    setConfirmClosing(null);
    animateOut(id);
  };

  /** 每张卡片：长按 450ms 出菜单；短按=切到该会话 */
  const holdRef = useRef<{ t: number | null; fired: boolean }>({ t: null, fired: false });
  const startHold = (id: string) => {
    holdRef.current.fired = false;
    if (holdRef.current.t !== null) window.clearTimeout(holdRef.current.t);
    holdRef.current.t = window.setTimeout(() => {
      holdRef.current.fired = true;
      setMenuFor(id);
    }, 450);
  };
  const endHold = () => {
    if (holdRef.current.t !== null) { window.clearTimeout(holdRef.current.t); holdRef.current.t = null; }
  };
  const onCardClick = (id: string) => {
    if (holdRef.current.fired) { holdRef.current.fired = false; return; }
    if (confirmFor === id) return; // 确认面板开着时点卡片不要切走
    if (opening) return;
    setOpening(id);
    window.setTimeout(() => {
      switchTab(id);
      // 交给 App 用「放大进入」把编辑器接上来（见 App.enterEditorZoom 与 data-vtzoom）
      onEnter();
    }, 200);
  };

  /**
   * 新建项目（用户："会先没动画出现卡片然后直接进入，应该是新建卡片（出现动画），然后放大进入"）。
   *
   * 三段，缺一段就是用户抱怨的观感：
   *   ① 立刻建出标签 → `arrived` 让这张卡片播"出现"（320ms）；
   *   ② 出现播完再让它放大淡出（is-opening，200ms）—— 和点已有卡片进入是同一套；
   *   ③ 最后才切视图（App 那边挂 `data-vtzoom` 做编辑器的放大进场）。
   * 以前是 App 里 requestNewPage() 先建标签、马上 switchView → 卡片根本没机会出现。
   */
  const addNewProject = () => {
    if (opening) return;
    const id = useTabStore.getState().newTab();
    setArrived(id);
    window.setTimeout(() => {
      setOpening(id);
      window.setTimeout(() => {
        onEnter();
        setOpening(null);
        window.setTimeout(() => setArrived((cur) => (cur === id ? null : cur)), 300);
      }, 200);
    }, 340);
  };

  /**
   * 单页 → 多页：先切到那个会话（转换改的是"当前文档"，偷偷改别的会话会让人莫名其妙），
   * 再弹和电脑端一模一样的全屏说明。多页工程**不显示**这一项（多不可变单，提示也不写）。
   */
  const askConvert = (id: string) => {
    switchTab(id);
    setConvFor(id);
  };

  const doConvert = () => {
    setConverting(true);
    try {
      useScene.getState().addPage('第 2 页');
      setConvFor(null);
      showToast('已转为多页项目：这个会话里现在能看到它的每一页');
    } finally {
      setConverting(false);
    }
  };

  /**
   * 在多页工程里新建一页（v0.4.7 第 17 批）。
   *
   * ⚠ 只能加到**当前会话**：`sceneStore.addPage()` 改的是"当前文档"的页表，
   * 偷偷改别的会话会让人莫名其妙（和 askConvert 的处理一致：先切过去再加）。
   * 新页出来先弹一下（pageArrived），一眼能看出"刚多了一页、而且已经切到它了"。
   */
  const addPageTo = (tabId: string) => {
    if (tabId !== activeTabId) switchTab(tabId);
    const id = useScene.getState().addPage();
    if (!id) return;
    setPageArrived(id);
    window.setTimeout(() => setPageArrived((cur) => (cur === id ? null : cur)), 420);
  };

  /**
   * 点某页的小卡片 = 直接进入那一页（v0.4.7 第 17 批）。
   *
   * 没开顶部横条时，多页工程的切页入口就在这儿 —— 不点它的话，进入多页项目永远
   * 只回到"上次停在哪页"。切页走 `loadSceneSilently`（与 PageBar 同一条路：不算修改、清撤销栈），
   * 然后交给 App 的放大进场。
   */
  const openPage = (tabId: string, pageId: string) => {
    if (opening) return;
    setOpening(tabId);
    if (tabId !== activeTabId) switchTab(tabId);
    if (pageId !== activePageIdOf(useScene.getState().scene)) {
      const next = useScene.getState().sceneAtPage(pageId);
      if (next) useTabStore.getState().loadSceneSilently(next as SceneGraph);
    }
    window.setTimeout(() => {
      onEnter();
      setOpening(null);
    }, 200);
  };

  /** 多页工程的每一页各自出一张缩略图（scene 换成那一页的 root；导出器会忽略 pages 字段） */
  const pageScenes = useMemo(() => {
    const out: Record<string, { id: string; name: string; path: string; scene: SceneGraph }[]> = {};
    for (const t of tabs) {
      if (pageCount(t.scene) <= 1) continue;
      out[t.id] = collectPages(t.scene).map((p) => ({
        id: p.id,
        name: p.name,
        path: p.path,
        scene: { ...t.scene, root: p.root }
      }));
    }
    return out;
  }, [tabs]);

  let order = -1;
  /** 正在问"要不要保存"的那个会话（面板 Portal 到 body，所以要单独找出来） */
  const confirmTab = confirmFor ? tabs.find((x) => x.id === confirmFor) : undefined;

  return (
    <div
      className={'sess-page' + (entering ? ' is-entering' : '') + (opening ? ' is-opening' : '')}
      role="region"
      aria-label="会话管理"
      /**
       * 点旁边关掉长按菜单（确认面板的"点旁边关闭"挂在 window 捕获阶段，
       * 因为它 Portal 到 body 了，见上面的 effect）。
       */
      onPointerDown={(e) => {
        const t = e.target as HTMLElement;
        if (menuFor && !t.closest('.sess-menu')) setMenuFor(null);
      }}
    >
      <div className="sess-head">
        <span className="sess-title">会话</span>
        <span className="sess-sub">{tabs.length} 个</span>
      </div>

      <div className="sess-grid">
        {tabs.map((t) => {
          order += 1;
          const idx = order;
          const isActive = t.id === activeTabId;
          const pagesOfTab = pageScenes[t.id];
          const isMulti = Boolean(pagesOfTab && pagesOfTab.length > 1);
          const curPageId = isMulti ? activePageIdOf(t.scene) : '';
          return (
            <div
              key={t.id}
              data-tab={t.id}
              data-pages={isMulti ? pagesOfTab!.length : 1}
              className={
                'sess-card'
                + (isActive ? ' is-active' : '')
                + (isMulti ? ' is-multi' : '')
                + (leaving === t.id ? ' is-leaving' : '')
                + (arrived === t.id ? ' is-arrived' : '')
                + (entering ? (isActive ? ' enter-active' : ' enter') : '')
                + (opening === t.id ? ' is-opening' : '')
              }
              /* ⚠ animationDelay **只在进场那一趟**给：它是内联样式，会作用到这张卡片上的
                 **所有** animation。以前它一直挂着（60 + idx×55 ms），于是第 2 张卡片的关闭
                 动画要等 115ms、第 3 张 170ms 才开始 —— 而 CLOSE_MS 只有 190ms，
                 时间到就把节点删了，用户看到的就是"只有第一张有关闭动画，别的没有"。
                 （用户原话：「除了第一个卡片，别的关闭动画都没有。」） */
              style={entering ? { animationDelay: `${isActive ? 0 : 60 + idx * 55}ms` } : undefined}
              onPointerDown={() => startHold(t.id)}
              onPointerUp={endHold}
              onPointerCancel={endHold}
              onClick={() => onCardClick(t.id)}
            >
              {/* 多页工程：**一个大框包住所有页面**（用户原话：「多页面的项目显示很简单，
                  一个多页面项目的各个页面同时显示在会话页面，只不过一个大的框包一起了。
                  注意阴影和边框的应用，不要让显示变丑」）。
                  所以外层还是这一张会话卡（唯一的边框 + 投影在这里），
                  里面每页一张小卡：只给 1px 描边、**不再叠投影**，避免"一层套一层"。 */}
              {isMulti ? (
                <div className="sess-group" data-pages={pagesOfTab!.length}>
                  <div className="sess-group-head">
                    <span className="sess-group-label">多页项目</span>
                    <span className="sess-group-num">{pagesOfTab!.length} 页</span>
                  </div>
                  <div className="sess-group-pages">
                    {pagesOfTab!.map((p) => {
                      const isCur = p.id === curPageId;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={'sess-fold-card'
                            + (isCur ? ' is-current' : '')
                            + (pageArrived === p.id ? ' is-arrived' : '')}
                          title={`${p.name} → 导出为 ${p.path}（点它进这一页）`}
                          /* 点小卡 = 进这一页。必须 stopPropagation：外层那张会话卡自己也是
                             "点一下进项目"，不拦住就会连点两次（先进页又进项目，还会双切标签）。 */
                          onClick={(e) => { e.stopPropagation(); openPage(t.id, p.id); }}
                        >
                          <SessThumb compact scene={p.scene} />
                          <span className="sess-fold-name">
                            {/* v0.4.7 第 17 批（用户："看不到刚刚所在的页面是多页项目里的哪一页"）
                                —— 只改边框颜色太弱，加一枚「当前」角标，一眼能认出来。 */}
                            {isCur && <span className="sess-fold-cur">当前</span>}
                            {p.name}
                          </span>
                        </button>
                      );
                    })}
                    {/* 新建页：只在**当前会话**里给（addPage 改的是当前文档的页表）。
                        新页出来先弹一下，和新建项目卡片同一段动画。 */}
                    {isActive && (
                      <button
                        type="button"
                        className="sess-fold-add"
                        title="新建一页"
                        onClick={(e) => { e.stopPropagation(); addPageTo(t.id); }}
                      >
                        <span className="sess-fold-add-mark">＋</span>
                        <span className="sess-fold-add-text">新建页</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <SessThumb scene={t.scene} />
              )}
              <div className="sess-meta">
                {renaming === t.id ? (
                  <input
                    className="sess-rename"
                    value={draft}
                    autoFocus
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => { setRenaming(null); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const next = draft.trim();
                        if (next) {
                          useTabStore.setState((st) => ({
                            tabs: st.tabs.map((x) => (x.id === t.id ? { ...x, name: next } : x))
                          }));
                        }
                        setRenaming(null);
                      }
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <span className="sess-name" title={t.name}>{t.name}</span>
                )}
                <button
                  className="sess-close"
                  type="button"
                  aria-label={`关闭 ${t.name}`}
                  title="关闭"
                  onClick={(e) => { e.stopPropagation(); askOrClose(t.id, e.currentTarget.getBoundingClientRect()); }}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                </button>
              </div>

              {/* 「有未保存的修改」确认面板不挂在这里：它是 fixed 浮层，
                  卡片一旦进入 :active（按下去会 scale）或进场动画（transform），
                  就会变成 fixed 的包含块，被 overflow:hidden 裁掉。
                  所以统一 Portal 到 body（见下面 grid 之后那一块）。 */}

              {menuFor === t.id && (
                <div className="sess-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    role="menuitem" type="button"
                    onClick={() => { setRenaming(t.id); setDraft(t.name); setMenuFor(null); }}
                  >重命名</button>
                  {/* 只给单页工程：多不可变单（用户："多不可变单，这个提示先不写" —— 多页干脆不出现这一项） */}
                  {!isMulti && (
                    <button
                      role="menuitem" type="button"
                      className="sess-menu-convert"
                      onClick={() => { setMenuFor(null); askConvert(t.id); }}
                    >转为多页项目</button>
                  )}
                  <button
                    role="menuitem" type="button"
                    onClick={(ev) => { setMenuFor(null); askOrClose(t.id, (ev.currentTarget as HTMLElement).getBoundingClientRect()); }}
                  >关闭</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 用户："多标签页下面加入新增页面的按钮"。
          新增一张卡片时它会整块被推下去，用 FLIP 补一段过渡（见 animateOut）。
          v0.4.7 第 9 批：新建流程也收进本组件 —— 先让新卡片"出现"，再放大进入编辑器。 */}
      <button
        ref={addRef}
        className="sess-addnew"
        type="button"
        onClick={addNewProject}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        新建页面
      </button>

      {confirmTab && createPortal(
        <div
          className={'sess-confirm' + (confirmClosing === confirmTab.id ? ' is-closing' : '')}
          style={confirmAt ? { left: confirmAt.left, top: confirmAt.top } : { right: 12, top: 96 }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sess-confirm-title">「{confirmTab.name}」有未保存的修改</div>
          <div className="sess-confirm-actions">
            <button
              className="sess-cbtn is-primary"
              disabled={Boolean(saving)}
              onClick={() => void doSaveAndClose(confirmTab.id)}
            >{saving === confirmTab.id ? '保存中…' : '保存并关闭'}</button>
            <button className="sess-cbtn is-danger" disabled={Boolean(saving)} onClick={() => doDiscardAndClose(confirmTab.id)}>不保存</button>
            <button className="sess-cbtn" disabled={Boolean(saving)} onClick={() => closeConfirm(confirmTab.id)}>取消</button>
          </div>
        </div>,
        document.body
      )}

      {/* 单 → 多页：和电脑端**同一个**全屏说明弹层（它自己 Portal 到 body，
          不会受会话卡片 transform / overflow 影响）。 */}
      <MultiPageModal
        open={Boolean(convFor)}
        mode="convert"
        pages={1}
        projectName={convFor ? tabs.find((x) => x.id === convFor)?.name : undefined}
        busy={converting}
        onClose={() => setConvFor(null)}
        onConfirm={doConvert}
      />
    </div>
  );
}

export default SessionsView;
