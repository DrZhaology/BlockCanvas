// ============================================================================
// BlockCanvas · 素材网格（v0.4.7 第 8 批，第 9 批加多选 / 删除动画 / 嵌入菜单）
// ----------------------------------------------------------------------------
// 一个网格组件，三处复用：底部面板的「项目素材」「全局素材」、设置里的「全局素材管理」。
//
// 这轮用户点名要的：
//   · 多选 + 批量删除（Ctrl/⌘ 点击或「选择」模式下点击勾选）；
//   · 右键菜单要有样式（之前像一排裸按钮）；
//   · 删除要有动画：**空位先留着、后面的卡片补上来**（FLIP），不能硬跳；
//   · 视频/音频的卡片形态（首帧 + 播放角标 / 波形）；
//   · 「嵌入项目文件 / 取消嵌入」——嵌入过的卡片换一种颜色（蓝）。
//
// 三个实现要点：
//   1. 菜单/预览都 Portal 到 body：菜单在滚动容器里会触发滚动锚定（见第 8 批的坑）。
//   2. FLIP：每次布局后记下每张卡的 rect，items 变少时给"被顶上来"的卡片先写反向位移，
//      下一帧清掉 → 平滑补位。只对可见卡片做，几十张的量级不会有性能问题。
//   3. 选中态用 Set<string>（按名字），跨两个板块共用一份，删除时一次删完。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { usePresence } from '@lib/motion';
import { HOVER_OPEN_MS, HOVER_CLOSE_MS } from '@lib/hoverPop';
import type { PreviewAsset } from './AssetLightbox';
import { AssetThumb } from './AssetThumb';

export interface GridAsset extends PreviewAsset {
  thumbUrl?: string | null;
  mtime?: string;
  /** 被当前工程引用的次数（项目素材段用；全局素材段不显示） */
  refs?: number;
  /** 引用存在但素材库里没有这个文件 */
  missing?: boolean;
  /** 已经嵌进工程文件（卡片用蓝色区分） */
  embedded?: boolean;
  /** v0.4.7 第 6 轮：已进入项目素材栏（粘性：不随引用消失） */
  retained?: boolean;
  /** v0.4.7 第 6 轮：来自 HTML 导入（素材栏给「HTML」小标） */
  fromHtml?: boolean;
  /** v0.4.7 第 6 轮：来自 HTML 里的 base64 / data: URI（素材栏给「HTML 内嵌」样式） */
  fromDataUri?: boolean;
  /**
   * v0.4.7 第 15 批（用户："素材的名称完全没有按照文件名来显示，貌似是一串生成的 UUID"）：
   * 磁盘名必须是内容哈希（去重 + 引用稳定），所以另存一份**原始文件名**给人看。
   */
  originalName?: string;
  /** 显示名 = 原始文件名，同名不同内容用「名字 (2)」区分；旧素材回落成 name */
  displayName?: string;
  /** v0.4.7 第 23 批（方案 R）：项目素材的零复制来源信息（file / html-inline / url / global） */
  sourceKind?: string;
  originalPath?: string;
  inlineSourcePath?: string;
  sourceUrl?: string;
  mime?: string;
  /** v0.4.7 第 23 批收尾：显式冻结到工程（保存后字节写进 .bcproj） */
  frozen?: boolean;
  /** 全局素材的源路径 / 原文件类型 */
  sourcePath?: string;
  /** 源缺失后由自动搜索 / 上次导出副本找回 */
  recoveredFrom?: 'search' | 'export';
}

/** 卡片上给人看的名字（磁盘哈希名只用于内部 key） */
const nameOf = (a: GridAsset) => a.displayName || a.originalName || a.name;

const PAGE = 36;

const fmtSize = (n?: number) => {
  const b = Number(n) || 0;
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
};

const KIND_LABEL: Record<string, string> = { image: '图片', video: '视频', audio: '音频', other: '文件' };

export function AssetGrid(props: {
  items: GridAsset[];
  onInsert?: (a: GridAsset) => void;
  onPreview: (a: GridAsset) => void;
  onDelete?: (a: GridAsset) => void;
  /** 批量删除（右上角的"已选 N 个"条用） */
  onDeleteSelected?: (items: GridAsset[]) => void;
  /** 批量嵌入 / 取消嵌入（右键"对选中的 N 个"用） */
  onEmbedSelected?: (items: GridAsset[]) => void;
  onUnembedSelected?: (items: GridAsset[]) => void;
  /** 批量插入画布 */
  onInsertSelected?: (items: GridAsset[]) => void;
  loading?: boolean;
  emptyText?: string;
  emptyHint?: string;
  resetKey?: string;
  /** 多选 */
  /** 选中顺序 = 用户点选顺序（卡片角标显示序号，不是勾） */
  selected?: string[];
  onToggleSelect?: (name: string) => void;
  /** 删除中的卡片（先播 150ms 出场再真正移除） */
  leaving?: Set<string>;
  /** 嵌入/取消嵌入 */
  onEmbed?: (a: GridAsset) => void;
  onUnembed?: (a: GridAsset) => void;
  /** v0.4.7 第 23 批收尾：缺失源重新定位 / 显式冻结到工程 */
  onRelocate?: (a: GridAsset) => void;
  onFreeze?: (a: GridAsset) => void;
  onUnfreeze?: (a: GridAsset) => void;
  /**
   * v0.4.7 第 14 批：每行显示多少个素材（设置里可填，底部/左侧分开）。
   * 不传 = 保持原来的 auto-fill。
   */
  cols?: number;
  /** 末尾那个「＋」卡片（导入素材）；不传就不渲染 */
  onAdd?: () => void;
  addLabel?: string;
  /** v0.4.7 第 15 批：右键"删除"这一项的文案（项目素材段是"从工程里移除"，语义不同） */
  deleteLabel?: string;
  /** 挂到网格上的附加类（底部 / 左侧布局用） */
  className?: string;
}) {
  const {
    items, onInsert, onPreview, onDelete, loading, emptyText, emptyHint,
    selected, onToggleSelect, leaving, onEmbed, onUnembed, cols, onAdd, addLabel, deleteLabel,
    onRelocate, onFreeze, onUnfreeze
  } = props;
  const [shown, setShown] = useState(PAGE);
  const [menu, setMenu] = useState<{ x: number; y: number; asset: GridAsset } | null>(null);
  /**
   * 菜单的"修正位置"：右键先按光标放，挂载后量真实尺寸再夹进视口。
   * 以前用写死的 250px 高度去夹 —— 卡片在底栏时 250px 远远超过真实高度，
   * 菜单会被顶到一条固定的纵向坐标上（用户报的"不跟随鼠标"就是这个）。
   */
  const [menuFix, setMenuFix] = useState<{ x: number; y: number } | null>(null);
  const menuElRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const prevRects = useRef<Map<string, DOMRect>>(new Map());

  const menuPresence = usePresence(Boolean(menu));
  const menuLastRef = useRef<{ x: number; y: number; asset: GridAsset } | null>(null);
  if (menu) menuLastRef.current = menu;
  const menuView = menu ?? menuLastRef.current;

  // ── v0.4.7 第 14 批：悬停信息卡（和元素面板的 hover 讲解卡同一类外观/节奏）──
  // 第 15 批（用户：「悬停信息卡要有进出动画，延迟改成 0.5 秒；已经显示出来后移到另一张卡上
  // 切换内容不要重播进场动画；显示的时候右键要把信息卡收起来」）：
  // 节奏改成与全程序统一的 HOVER_OPEN_MS / HOVER_CLOSE_MS，不再自造 260/220 两个数。
  const [hover, setHover] = useState<{ a: GridAsset; x: number; y: number } | null>(null);
  const hoverPresence = usePresence(Boolean(hover));
  const hoverLastRef = useRef<{ a: GridAsset; x: number; y: number } | null>(null);
  if (hover) hoverLastRef.current = hover;
  const hoverView = hover ?? hoverLastRef.current;
  const hoverTimer = useRef(0);
  const hoverCloseTimer = useRef(0);
  /** 挂载后按真实尺寸夹进视口（信息卡宽度固定 264，高度随行数变，必须量一次） */
  const hoverCardRef = useRef<HTMLDivElement | null>(null);
  const [hoverFix, setHoverFix] = useState<{ x: number; y: number } | null>(null);

  /**
   * v0.4.7 第 16 批（用户：「信息卡片出现的位置一定要在缩略图的旁边，不要把缩略图给挡住了」）：
   * 以前是"卡片下方 6px / 上方 6px"，正好压在缩略图上。改成**左右两侧贴边**：
   * 右侧放得下就放右侧，否则放左侧，都不行（极窄窗口）才退回上下，并且夹在视口内。
   */
  const showInfo = useCallback((a: GridAsset, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const W = 264;
    const pad = 8;
    const right = r.right + pad;
    const left = r.left - pad - W;
    let x: number;
    if (right + W <= window.innerWidth - pad) x = right;
    else if (left >= pad) x = left;
    else x = Math.max(pad, Math.min(r.left, window.innerWidth - W - pad));
    // 纵向先对齐卡片顶部；真实高度等挂载后再夹（见下面的 layoutEffect）
    const y = Math.max(pad, Math.min(r.top, window.innerHeight - 160));
    setHoverFix(null);
    setHover({ a, x, y });
  }, []);

  useLayoutEffect(() => {
    if (!hoverPresence.mounted) { setHoverFix(null); return; }
    const el = hoverCardRef.current;
    const src = hoverLastRef.current;
    if (!el || !src) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    const x = Math.max(pad, Math.min(src.x, window.innerWidth - r.width - pad));
    const y = Math.max(pad, Math.min(src.y, window.innerHeight - r.height - pad));
    setHoverFix((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
  }, [hoverPresence.mounted]);

  const enterCard = (a: GridAsset, e: React.MouseEvent) => {
    window.clearTimeout(hoverCloseTimer.current);
    window.clearTimeout(hoverTimer.current);
    // 右键菜单开着时不要再冒出来（用户：右键要把信息卡收起来）
    if (menu) return;
    const el = e.currentTarget as HTMLElement;
    // 已经有一张信息卡在场：换卡立即跟着换（用户要求"移到别的卡片也要对应显示"），
    // 而且**不重播进场动画** —— presence 状态一直是 open，只换内容。
    // ⚠ 判据必须是 `hover`（当前真的开着），不能用 `hoverView`：那是"最后一份内容"，
    //   卡片收起后它仍然非空 —— 用它判断会让第二次以后的悬停全都跳过 0.5 秒延迟。
    if (hover) { showInfo(a, el); return; }
    hoverTimer.current = window.setTimeout(() => showInfo(a, el), HOVER_OPEN_MS);
  };
  /** 立即收起（右键 / 离开网格都走这里；离开留一点宽限，右键不留） */
  const closeInfoNow = () => {
    window.clearTimeout(hoverTimer.current);
    window.clearTimeout(hoverCloseTimer.current);
    setHover(null);
  };
  const leaveCard = () => {
    window.clearTimeout(hoverTimer.current);
    window.clearTimeout(hoverCloseTimer.current);
    hoverCloseTimer.current = window.setTimeout(() => setHover(null), HOVER_CLOSE_MS);
  };
  useEffect(() => () => {
    window.clearTimeout(hoverTimer.current);
    window.clearTimeout(hoverCloseTimer.current);
  }, []);

  /** 菜单挂载后量真实尺寸，把溢出视口的部分拉回来（只修一次，不跟着鼠标抖） */
  useLayoutEffect(() => {
    if (!menuPresence.mounted) { setMenuFix(null); return; }
    const el = menuElRef.current;
    const src = menuLastRef.current;
    if (!el || !src) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    const x = Math.max(pad, Math.min(src.x, window.innerWidth - r.width - pad));
    const y = Math.max(pad, Math.min(src.y, window.innerHeight - r.height - pad));
    setMenuFix((prev) => (prev && prev.x === x && prev.y === y ? prev : { x, y }));
  }, [menuPresence.mounted]);

  // 素材列表变了（导入/删除/切工程）→ 回到第一批
  useEffect(() => { setShown(PAGE); }, [props.resetKey, items.length === 0]);

  const more = useCallback(() => {
    setShown((n) => (n < items.length ? Math.min(items.length, n + PAGE) : n));
  }, [items.length]);

  // 无限滚动：哨兵进视口就再来一批
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || shown >= items.length) return;
    if (typeof IntersectionObserver === 'undefined') { more(); return; }
    const io = new IntersectionObserver((ents) => {
      if (ents.some((e) => e.isIntersecting)) more();
    }, { rootMargin: '240px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, shown, items.length]);

  /**
   * FLIP：删除后让后面的卡片"补位"而不是硬跳。
   * v0.4.7 第 14 批：**栅格宽度变了就不做反位移**。
   * 以前 items 每次渲染都是新数组（已在 useAssetLibrary 里修掉），再加上拖面板宽度时
   * 列宽连续变化 220ms，FLIP 会把每张卡按"旧位置−新位置"整段推开再滑回 ——
   * 用户看到的就是"素材全部消失 / 瞬间上下移动 / 抽搐"。
   */
  const gridW = useRef(0);
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const w = grid.getBoundingClientRect().width;
    const resized = Math.abs(w - gridW.current) > 1;
    gridW.current = w;
    const next = new Map<string, DOMRect>();
    for (const el of Array.from(grid.querySelectorAll<HTMLElement>('.asset-item[data-name]'))) {
      next.set(el.dataset.name || '', el.getBoundingClientRect());
    }
    if (resized || gridW.current === 0) { prevRects.current = next; return; }
    for (const [name, rect] of next) {
      const prev = prevRects.current.get(name);
      if (!prev) continue;
      const dx = prev.left - rect.left;
      const dy = prev.top - rect.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      const el = grid.querySelector<HTMLElement>(`.asset-item[data-name="${CSS.escape(name)}"]`);
      if (!el) continue;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      el.classList.remove('is-flip');
      requestAnimationFrame(() => {
        el.classList.add('is-flip');
        el.style.transform = '';
      });
    }
    prevRects.current = next;
  }, [items, shown]);

  // 菜单：点别处 / Esc / 窗口尺寸变化都关（**不监听 scroll**，见第 8 批的坑）
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && t.closest('.asset-menu')) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    const onResize = () => setMenu(null);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [menu]);

  if (loading) {
    return (
      <div className="asset-grid-wrap">
        <div className="asset-gallery-grid">
          {Array.from({ length: 8 }).map((_, i) => <span key={i} className="asset-skel" />)}
        </div>
      </div>
    );
  }

  /**
   * v0.4.7 第 15 批（用户："空的工程/全局素材段要有一个单独的加号卡片，点了就往这一段导入"）：
   * 空态以前**提前 return**，把末尾那张「＋」卡片一起跳过了 —— 于是空工程根本没有导入入口。
   *
   * v0.4.7 第 16 批（用户："导入素材的这个大卡片按钮和下方那个提示的边框重叠了，
   * 保留核心的一个就行；把插入按钮放在最左侧，右边写一下这个提示。
   * 插入了图片提示就消失，插入图片的那个按钮继续在"）：
   * 空态改成**一行**：[加号卡片][提示文字]，两者不再各自带边框上下叠着。
   * 一旦有素材，提示整行消失，加号卡片退回网格末尾（与卡片同格宽）。
   */
  if (items.length === 0) {
    return (
      <div className={'asset-grid-wrap' + (props.className ? ' ' + props.className : '')}>
        <div className="asset-empty-row">
          {onAdd && (
            <button
              type="button"
              className="asset-item asset-add-card is-empty-slot"
              onClick={onAdd}
              aria-label={addLabel ?? '导入素材'}
            >
              <span className="asset-thumb"><Icon name="plus" size={22} /></span>
              <span className="asset-meta"><span className="asset-kind">导入素材…</span></span>
            </button>
          )}
          <div className="asset-empty-copy">
            <span className="asset-empty-title">{emptyText ?? '这里还没有素材。'}</span>
            {emptyHint ? <span className="asset-empty-hint">{emptyHint}</span> : null}
          </div>
        </div>
      </div>
    );
  }

  const selectMode = Boolean(selected && onToggleSelect);
  const selSet = new Set(selected ?? []);
  const selItems = (selected ?? [])
    .map((n) => items.find((x) => x.name === n))
    .filter((x): x is GridAsset => Boolean(x));

  return (
    <div className={'asset-grid-wrap' + (props.className ? ' ' + props.className : '')}>
      {/*
         v0.4.7 第 16 批（用户："鼠标浮上去会先出现'左键插入 · 右键更多'那个原始提示，
         然后我们自己的信息卡才出来，信息卡还被挤上去 —— 把这个原始提示删掉"）：
         原生 `title` 是浏览器自己的浮层，位置与时机都不受控，且必然和我们画的 `.bc-info-card` 打对台。
         卡片上的信息全部交给信息卡，这里只留 `aria-label` 给读屏。
      */}
      <div
        className="asset-gallery-grid"
        ref={gridRef}
        style={cols ? ({ ['--asset-cols']: String(cols) } as React.CSSProperties) : undefined}
        data-cols={cols || undefined}
      >
        {items.slice(0, shown).map((a) => {
          const isSel = selSet.has(a.name);
          const selIndex = selected ? selected.indexOf(a.name) : -1;
          const isLeaving = Boolean(leaving?.has(a.name));
          return (
            <button
              key={a.name}
              data-name={a.name}
              data-kind={a.kind}
              className={
                'asset-item'
                + (a.missing ? ' is-missing' : '')
                + (a.embedded ? ' is-embedded' : '')
                + (a.fromHtml ? ' is-html' : '')
                + (a.fromDataUri ? ' is-html-inline' : '')
                + (a.kind === 'video' ? ' is-video' : '')
                + (a.kind === 'audio' ? ' is-audio' : '')
                + (isSel ? ' is-selected' : '')
                + (isLeaving ? ' is-leaving' : '')
              }
              onClick={(e) => {
                // 多选模式下：普通点击就是勾选（不必按修饰键）
                if (selectMode) {
                  onToggleSelect?.(a.name);
                  return;
                }
                if (e.ctrlKey || e.metaKey) {
                  // 没开多选时按着 Ctrl 点 = 快速勾选一个，并自动进入多选
                  onToggleSelect?.(a.name);
                  return;
                }
                if (onInsert) onInsert(a);
                else onPreview(a);
              }}
              onMouseEnter={(e) => enterCard(a, e)}
              onMouseLeave={leaveCard}
              onContextMenu={(e) => {
                e.preventDefault();
                // 第 15 批（用户："信息卡显示的时候右键，要把信息卡收起来"）：
                // 两者都是浮层，叠在一起会互相抢视线，右键即收。
                closeInfoNow();
                // 先按光标定位，尺寸等挂载后再量（不再写死 200×250）
                setMenuFix(null);
                setMenu({ x: e.clientX, y: e.clientY, asset: a });
              }}
              aria-label={`${nameOf(a)}：${KIND_LABEL[a.kind] ?? '文件'}${a.bytes ? ' · ' + fmtSize(a.bytes) : ''}`}
            >
              <span className="asset-thumb">
                <AssetThumb item={a} />
                {a.refs ? <span className="asset-refs" title="当前工程引用次数">{a.refs}</span> : null}
                {a.missing ? <span className="asset-missing">缺失</span> : null}
                {!a.missing && a.recoveredFrom ? (
                  <span className="asset-missing asset-recovered" title={a.recoveredFrom === 'export' ? '源文件不在了，已从上次导出的副本找回' : '源文件移动了，已按内容指纹自动找回'}>
                    {a.recoveredFrom === 'export' ? '已从导出找回' : '已自动找回'}
                  </span>
                ) : null}
                {a.frozen ? <span className="asset-frozen" title="已冻结到项目：保存工程后字节写进 .bcproj，不再依赖源文件">已冻结</span> : null}
                {isSel ? <span className="asset-sel-tick" title="第几个被选中">{selIndex + 1}</span> : null}
              </span>
              <span className="asset-meta">
                {/* v0.4.7 第 14 批（用户："左下角的图片/视频/音频改成显示文件名称"）：
                    类型已经由缩略图 / 主题色区分，这里显示文件名，放不下用省略号。
                    ⚠ 也不要再挂 title：鼠标停下来时它会再弹一次，和上面那条同一个问题。 */}
                <span className="asset-kind">{nameOf(a)}</span>
                <span className="asset-size">{fmtSize(a.bytes)}</span>
              </span>
            </button>
          );
        })}
        {onAdd && (
          <button
            type="button"
            className="asset-item asset-add-card"
            onClick={onAdd}
            title={addLabel ?? '导入素材到这里'}
            aria-label={addLabel ?? '导入素材'}
          >
            <span className="asset-thumb"><Icon name="plus" size={22} /></span>
            <span className="asset-meta"><span className="asset-kind">导入素材…</span></span>
          </button>
        )}
      </div>

      {shown < items.length && (
        <>
          <div ref={sentinelRef} className="asset-sentinel" />
          <button className="asset-loadmore" onClick={more}>继续加载（还有 {items.length - shown} 个）</button>
        </>
      )}

      {/* v0.4.7 第 14 批：悬停信息卡（统一的 .bc-info-card，与元素面板讲解卡同一类）。
          进/出场都走 .bc-mx-pop + usePresence；换卡时内容立即跟着换。 */}
      {hoverPresence.mounted && hoverView && createPortal(
        <div
          ref={hoverCardRef}
          className="bc-info-card bc-mx-pop"
          data-state={hoverPresence.state}
          style={{ left: (hoverFix ?? hoverView).x, top: (hoverFix ?? hoverView).y }}
          role="tooltip"
        >
          <div className="bc-info-card-title">{nameOf(hoverView.a)}</div>
          <div className="bc-info-card-row"><b>类型</b>{KIND_LABEL[hoverView.a.kind] ?? '文件'}</div>
          <div className="bc-info-card-row"><b>大小</b>{fmtSize(hoverView.a.bytes) || '未知'}</div>
          <div className="bc-info-card-row"><b>状态</b>
            {hoverView.a.missing
              ? '文件已不在素材库里'
              : (hoverView.a.fromDataUri
                ? '来自 HTML 导入（内嵌 base64 图片）'
                : hoverView.a.fromHtml
                  ? '来自 HTML 导入（普通外链 / 内嵌提取的图片或字体；卡片上的 H 就是「HTML 导入」标记）'
                  : hoverView.a.sourceKind === 'global' ? '来自全局素材库（项目里只是引用，没有复制一份）'
                    : hoverView.a.frozen ? '已冻结到项目（保存后写入工程文件，不再依赖源文件）'
                      : hoverView.a.recoveredFrom === 'export' ? '源文件已丢失：已从上次导出的副本找回引用'
                        : hoverView.a.recoveredFrom === 'search' ? '源文件移动了：已按内容指纹自动找回'
                          : hoverView.a.sourceKind === 'file' && hoverView.a.sourcePath ? '直接引用源文件（没有复制一份）'
                            : hoverView.a.embedded ? '已嵌入工程文件' : hoverView.a.retained ? '已进入项目素材（手动移除前保留）' : '仅在素材库里')}
          </div>
          {(hoverView.a.originalPath || hoverView.a.sourcePath) && (
            <div className="bc-info-card-row"><b>源文件</b><span style={{ wordBreak: 'break-all' }}>{hoverView.a.originalPath || hoverView.a.sourcePath}</span></div>
          )}
          {hoverView.a.sourceKind === 'html-inline' && hoverView.a.inlineSourcePath && (
            <div className="bc-info-card-row"><b>源文件</b><span style={{ wordBreak: 'break-all' }}>{hoverView.a.inlineSourcePath}（data URI 内嵌，不复制图片字节）</span></div>
          )}
          {hoverView.a.sourceKind === 'url' && hoverView.a.sourceUrl && (
            <div className="bc-info-card-row"><b>源地址</b><span style={{ wordBreak: 'break-all' }}>{hoverView.a.sourceUrl}</span></div>
          )}
          {hoverView.a.mime && <div className="bc-info-card-row"><b>格式</b>{hoverView.a.mime}</div>}
          {typeof hoverView.a.refs === 'number' && (
            <div className="bc-info-card-row"><b>引用</b>{hoverView.a.refs > 0 ? `当前工程 ${hoverView.a.refs} 处` : '还没插到页面'}</div>
          )}
          {hoverView.a.mtime && <div className="bc-info-card-row"><b>导入</b>{new Date(hoverView.a.mtime).toLocaleString()}</div>}
        </div>,
        document.body
      )}

      {menuPresence.mounted && menuView && createPortal(
        <div
          ref={menuElRef}
          className="asset-menu bc-mx-pop"
          data-state={menuPresence.state}
          style={{ left: (menuFix ?? menuView).x, top: (menuFix ?? menuView).y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/*
            右键点的是"多选集合里的一个"时，菜单顶部加一组批量操作（用户要求：多选要包含
            右键菜单的全部功能）。单张的操作仍然保留，避免"想删这一张却被迫全删"。
          */}
          {selItems.length > 0 && selSet.has(menuView.asset.name) && (
            <>
              <div className="asset-menu-title">
                {selItems.length > 1 ? `对选中的 ${selItems.length} 个` : '对当前的这一项'}
              </div>
              {selItems.length > 1 && props.onInsertSelected && (
                <button className="asset-menu-item" onClick={() => { setMenu(null); props.onInsertSelected?.(selItems); }}>
                  <Icon name="plus" size={13} /> 全部插入画布
                </button>
              )}
              {selItems.length > 1 && props.onEmbedSelected && (
                <button className="asset-menu-item is-embed" onClick={() => { setMenu(null); props.onEmbedSelected?.(selItems); }}>
                  <Icon name="download" size={13} /> 全部嵌入项目
                </button>
              )}
              {selItems.length > 1 && props.onUnembedSelected && (
                <button className="asset-menu-item is-embed" onClick={() => { setMenu(null); props.onUnembedSelected?.(selItems); }}>
                  <Icon name="lockOpen" size={13} /> 全部取消嵌入
                </button>
              )}
              {selItems.length > 1 && props.onDeleteSelected && (
                <button className="asset-menu-item is-danger" onClick={() => { setMenu(null); props.onDeleteSelected?.(selItems); }}>
                  <Icon name="trash" size={13} /> 删除这 {selItems.length} 个
                </button>
              )}
              <div className="asset-menu-sep" />
            </>
          )}

          <button className="asset-menu-item" onClick={() => { setMenu(null); onPreview(menuView.asset); }}>
            <Icon name="eye" size={13} /> 预览
          </button>
          {onInsert && (
            <button className="asset-menu-item" onClick={() => { setMenu(null); onInsert(menuView.asset); }}>
              <Icon name="plus" size={13} /> 插入到画布
            </button>
          )}
          {menuView.asset.embedded ? (
            onUnembed && (
              <button className="asset-menu-item is-embed" onClick={() => { const a = menuView.asset; setMenu(null); onUnembed(a); }}>
                <Icon name="lockOpen" size={13} /> 取消嵌入
              </button>
            )
          ) : (
            onEmbed && (
              <button className="asset-menu-item is-embed" onClick={() => { const a = menuView.asset; setMenu(null); onEmbed(a); }}>
                <Icon name="download" size={13} /> 嵌入项目文件
              </button>
            )
          )}
          {typeof (window.bc as unknown as { revealAssetSource?: unknown })?.revealAssetSource === 'function' && (
            <button className="asset-menu-item" onClick={() => {
              const a = menuView.asset; setMenu(null);
              void (window.bc as unknown as { revealAssetSource: (n: string) => Promise<{ ok: boolean; error?: string }> }).revealAssetSource(a.name).then((r) => {
                if (r && !r.ok) import('@lib/toast').then(({ showToast }) => showToast(r.error || '找不到源文件', 'err')).catch(() => {});
              });
            }}>
              <Icon name="folderOpen" size={13} /> 打开所在文件夹（追踪源地址）
            </button>
          )}
          {onRelocate && (
            <button className="asset-menu-item" onClick={() => { const a = menuView.asset; setMenu(null); onRelocate(a); }}>
              <Icon name="target" size={13} /> 重新定位源文件…
            </button>
          )}
          {onFreeze && !menuView.asset.frozen && (
            <button className="asset-menu-item" onClick={() => { const a = menuView.asset; setMenu(null); onFreeze(a); }}>
              <Icon name="download" size={13} /> 冻结到项目（保存后生效）
            </button>
          )}
          {onUnfreeze && menuView.asset.frozen && (
            <button className="asset-menu-item" onClick={() => { const a = menuView.asset; setMenu(null); onUnfreeze(a); }}>
              <Icon name="lockOpen" size={13} /> 取消冻结（恢复直接引用源文件）
            </button>
          )}
          {onDelete && (
            <button
              className="asset-menu-item is-danger"
              onClick={() => { const a = menuView.asset; setMenu(null); onDelete(a); }}
            >
              <Icon name="trash" size={13} /> {deleteLabel ?? '删除素材'}
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
