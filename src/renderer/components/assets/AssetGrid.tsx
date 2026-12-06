// ============================================================================
// BlockCanvas · 素材网格（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 一个网格组件，三处复用：底部面板的「项目素材」「全局素材」两段、设置里的「全局素材管理」。
//
// 三条交互是用户点名要的：
//   ① **无限滚动**：以前是「显示更多（还有 N 个）」按钮，滚到底还得再点一次。
//      现在滚到底部的哨兵进入视口就自动追加一批（IntersectionObserver），
//      加载中先用等尺寸骨架占位，避免"先塌一下再撑开"的跳动。
//   ② **右键菜单**：预览 / 插入到画布 / 删除。左键仍然是"插入"（保持老手感）。
//   ③ 缩略图继续走磁盘缩略图 + loading="lazy"（50 张 4K 图会吃掉 1.5GB 内存，这坑踩过）。
//
// 为什么分页仍按"一批一批追加"而不是真·虚拟滚动：素材数量级是几十到几百，
// 虚拟滚动要接管滚动容器、和面板自身的滚动/拖拽打架，收益不抵复杂度。
// 真正省内存的是"没滚到的不解码"（lazy + content-visibility），这条已经满足。
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import type { PreviewAsset } from './AssetLightbox';

export interface GridAsset extends PreviewAsset {
  thumbUrl?: string | null;
  mtime?: string;
  /** 被当前工程引用的次数（项目素材段用；全局素材段不显示） */
  refs?: number;
  /** 引用存在但素材库里没有这个文件（工程从别处拷来时会出现） */
  missing?: boolean;
}

const PAGE = 36;

const fmtSize = (n?: number) => {
  const b = Number(n) || 0;
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
};

const KIND_LABEL: Record<string, string> = { image: '图片', video: '视频', audio: '音频', other: '文件' };
const KIND_ICON: Record<string, 'image' | 'video' | 'note' | 'file'> = {
  image: 'image', video: 'video', audio: 'note', other: 'file'
};

export function AssetGrid(props: {
  items: GridAsset[];
  /** 左键点击 / 右键菜单里的「插入」；不传就是不支持插入（设置页的管理器） */
  onInsert?: (a: GridAsset) => void;
  onPreview: (a: GridAsset) => void;
  onDelete?: (a: GridAsset) => void;
  /** 首屏还在读盘（显示骨架） */
  loading?: boolean;
  emptyText?: string;
  emptyHint?: string;
  /** 每个 section 独立记忆"已展开多少个"，切回来不会回到顶部 */
  resetKey?: string;
}) {
  const { items, onInsert, onPreview, onDelete, loading, emptyText, emptyHint } = props;
  const [shown, setShown] = useState(PAGE);
  const [menu, setMenu] = useState<{ x: number; y: number; asset: GridAsset } | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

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

  // 菜单：点别处 / 滚动 / Esc 都关
  useEffect(() => {
    if (!menu) return;
    /**
     * ⚠ 这里必须是 capture + **判断点的是不是菜单自己**：
     * capture 阶段比 React 的 onClick 早，如果无条件关掉菜单，
     * 菜单项会在 click 派发前从 DOM 里消失 —— 表现就是"右键菜单点了没反应"（实测踩过）。
     *
     * ⚠ 曾经还有一条「滚动就关菜单」，已经删掉：菜单一挂上，外层 .asset-gallery
     * 会因为滚动锚定抛一次 scroll，把自己立刻关掉（现象：右键菜单闪一下就没有）。
     * 菜单是 fixed 定位的，列表在它下面滚动不影响点击目标，不关反而是对的。
     */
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
      <div className="asset-grid-wrap" ref={scrollRef}>
        <div className="asset-gallery-grid">
          {Array.from({ length: 8 }).map((_, i) => <span key={i} className="asset-skel" />)}
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="asset-gallery-empty">
        <div className="asset-gallery-empty-ico"><Icon name="image" size={26} /></div>
        <p>{emptyText ?? '这里还没有素材。'}</p>
        {emptyHint && <p className="hint">{emptyHint}</p>}
      </div>
    );
  }

  return (
    <div className="asset-grid-wrap" ref={scrollRef}>
      <div className="asset-gallery-grid">
        {items.slice(0, shown).map((a) => (
          <button
            key={a.name}
            className={'asset-item' + (a.missing ? ' is-missing' : '')}
            onClick={() => (onInsert ? onInsert(a) : onPreview(a))}
            onContextMenu={(e) => {
              e.preventDefault();
              // 贴边的菜单要翻到反方向，别跑出视口
              const w = 168;
              const h = 132;
              setMenu({
                x: Math.min(e.clientX, window.innerWidth - w - 8),
                y: Math.min(e.clientY, window.innerHeight - h - 8),
                asset: a
              });
            }}
            title={`${a.name}${a.bytes ? '\n' + fmtSize(a.bytes) : ''}${a.refs ? `\n当前工程引用 ${a.refs} 处` : ''}\n左键插入 · 右键更多`}
          >
            <span className="asset-thumb">
              {a.kind === 'image' && !a.missing
                ? (
                  <img
                    src={a.thumbUrl || a.url}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (a.thumbUrl && img.src !== a.url) img.src = a.url;
                    }}
                  />
                )
                : <span className="asset-thumb-ico"><Icon name={KIND_ICON[a.kind] ?? 'file'} size={20} /></span>}
              {a.refs ? <span className="asset-refs" title="当前工程引用次数">{a.refs}</span> : null}
              {a.missing ? <span className="asset-missing">缺失</span> : null}
            </span>
            <span className="asset-meta">
              <span className="asset-kind">{KIND_LABEL[a.kind] ?? '文件'}</span>
              <span className="asset-size">{fmtSize(a.bytes)}</span>
            </span>
          </button>
        ))}
      </div>

      {shown < items.length && (
        <>
          <div ref={sentinelRef} className="asset-sentinel" />
          {/* 兜底：老浏览器没有 IntersectionObserver 时仍可点 */}
          <button className="asset-loadmore" onClick={more}>继续加载（还有 {items.length - shown} 个）</button>
        </>
      )}

      {/*
        菜单必须 **Portal 到 body**。踩过的坑：菜单挂在 .asset-gallery 这个
        overflow:auto 的滚动容器里，插入一个 fixed 元素会触发浏览器的滚动锚定，
        容器立刻抛一次 scroll —— 而"滚动就关菜单"的监听正好把它自己关掉，
        表现是"项目素材这块右键点了没反应"（全局那块反而不受影响，因为容器当时没滚动空间）。
      */}
      {menu && createPortal(
        <div
          className="asset-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button className="asset-menu-item" onClick={() => { setMenu(null); onPreview(menu.asset); }}>
            <Icon name="eye" size={13} /> 预览
          </button>
          {onInsert && (
            <button className="asset-menu-item" onClick={() => { setMenu(null); onInsert(menu.asset); }}>
              <Icon name="plus" size={13} /> 插入到画布
            </button>
          )}
          {onDelete && (
            <button
              className="asset-menu-item is-danger"
              onClick={() => { const a = menu.asset; setMenu(null); onDelete(a); }}
            >
              <Icon name="trash" size={13} /> 删除素材
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}