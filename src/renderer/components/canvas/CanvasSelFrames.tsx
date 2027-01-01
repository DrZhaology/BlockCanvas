// 画布选中框浮层（v0.4.7 第 23 批收尾）
//
// 原来的选中框有两层：元素自身的 2px 静框（outline + box-shadow）+ 父层的「光圈」div，
// 两层位置/粗细对不齐，用户看到「两个橙色边框」。现在统一成**一层父层浮层**：
//   · 非行内元素：按 getBoundingClientRect 量出的精确矩形画 .bc-sel-overlay（固定定位）；
//   · 行内元素：仍用 useInlineSel 的并集框；
//   · 量到真实矩形后，在元素上打 data-bc-framed，让 43 号分片的静态 outline 让位（只留这一层橙框）；
//   · 呼吸只动 opacity（合成器属性），1..5 个选中会闪，>5 个不闪；
//   · 鼠标进入选中元素 → 该框隐藏；直到离开「元素矩形外扩 50px」才恢复；边缘箭头可点击滚回元素。
//
// 注意：这些框是 position:fixed + client 坐标；Canvas.tsx 把它渲染在 .canvas-wrap 下、
// 不在 transform 过的 .canvas 里面，所以坐标天然正确。
import { Fragment, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useInlineSel } from './useInlineSel';
import { useSelGlow } from './useSelGlow';
import { SelArrowIcon } from './SelArrowIcon';

const AUTO_HIDE_KEY = 'bc-import-sel-autohide';
const HIDE_MARGIN = 50;
/** 越界大箭头边长（与 63 号分片的 .bc-sel-arrow 一致） */
const ARROW_SIZE = 64;
const ARROW_HALF = ARROW_SIZE / 2;

interface Frame { key: string; x: number; y: number; w: number; h: number }
interface Clip { left: number; top: number; right: number; bottom: number }
interface Arrow { key: string; dir: string; x: number; y: number }

export function CanvasSelFrames({ selectedIds, root, zoom, canvasWidth }: {
  selectedIds: string[];
  root: unknown;
  zoom: number;
  canvasWidth: string;
}) {
  const inlineSel = useInlineSel(selectedIds, { root, zoom, canvasWidth });
  const selGlow = useSelGlow(selectedIds, { root, zoom, canvasWidth });
  const [autoHide, setAutoHide] = useState<boolean>(() => {
    try { return localStorage.getItem(AUTO_HIDE_KEY) !== '0'; } catch { return true; }
  });
  const autoHideRef = useRef(autoHide);
  autoHideRef.current = autoHide;
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  /** 选中后的「待命」状态：必须先离开元素一次（鼠标第二次进来才隐藏）。
   *  解决「刚选中元素、鼠标还在上面时橙框立刻消失」。 */
  const armedRef = useRef<Set<string>>(new Set());
  const [clip, setClip] = useState<Clip | null>(null);
  const lastPtr = useRef<{ x: number; y: number } | null>(null);
  const framedEls = useRef<Set<HTMLElement>>(new Set());

  const frames: Frame[] = [
    ...inlineSel.map((r) => ({ key: r.key, x: r.x, y: r.y, w: r.w, h: r.h })),
    ...selGlow.map((r) => ({ key: r.key, x: r.x, y: r.y, w: r.w, h: r.h }))
  ];
  const framesRef = useRef(frames);
  framesRef.current = frames;

  // 量到真实矩形后，把元素自身的静态 outline 藏掉（避免两层框错位）
  useEffect(() => {
    const next = new Set<HTMLElement>();
    for (const r of selGlow) {
      const el = document.querySelector<HTMLElement>(`.canvas [data-bc-id="${CSS.escape(r.key)}"]`);
      if (el) {
        el.setAttribute('data-bc-framed', '1');
        next.add(el);
      }
    }
    for (const el of framedEls.current) if (!next.has(el)) el.removeAttribute('data-bc-framed');
    framedEls.current = next;
  }, [selGlow]);
  useEffect(() => () => {
    for (const el of framedEls.current) el.removeAttribute('data-bc-framed');
    framedEls.current = new Set();
  }, []);

  // 自动隐藏：进入元素才隐藏；隐藏后只在离开外扩 50px 才恢复；从边缘靠近不隐藏
  const evaluateHidden = (x: number, y: number) => {
    const next = new Set<string>();
    for (const f of framesRef.current) {
      const was = hiddenRef.current.has(f.key);
      const inside = (pad: number) =>
        x >= f.x - pad && x <= f.x + f.w + pad && y >= f.y - pad && y <= f.y + f.h + pad;
      if (!was) {
        if (!armedRef.current.has(f.key)) {
          // 刚选中 / 第一次靠近：鼠标还在元素上 → 不隐藏；离开元素后才进入待命
          if (!inside(0)) armedRef.current.add(f.key);
        } else if (autoHideRef.current && inside(0)) {
          next.add(f.key);
        }
      } else if (inside(HIDE_MARGIN)) {
        next.add(f.key);
      }
    }
    const same = next.size === hiddenRef.current.size && [...next].every((k) => hiddenRef.current.has(k));
    if (!same) { hiddenRef.current = next; setHidden(next); }
  };

  useEffect(() => {
    // 换选中对象：重置隐藏与待命状态，新选中的框一定先显示出来
    armedRef.current = new Set();
    if (hiddenRef.current.size > 0) { hiddenRef.current = new Set(); setHidden(new Set()); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds]);

  useEffect(() => {
    if (!autoHide) {
      if (hiddenRef.current.size > 0) { hiddenRef.current = new Set(); setHidden(new Set()); }
      return;
    }
    if (lastPtr.current) evaluateHidden(lastPtr.current.x, lastPtr.current.y);
    // frames 变化（改属性 / 滚动 / 缩放）后按当前矩形重新判断
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, autoHide]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      lastPtr.current = { x: e.clientX, y: e.clientY };
      if (autoHideRef.current) evaluateHidden(e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', onMove, true);
    const onLeave = () => {
      if (hiddenRef.current.size === 0) return;
      hiddenRef.current = new Set();
      setHidden(new Set());
    };
    document.documentElement.addEventListener('mouseleave', onLeave);
    const sync = () => { try { setAutoHide(localStorage.getItem(AUTO_HIDE_KEY) !== '0'); } catch { /* ignore */ } };
    window.addEventListener('storage', sync);
    window.addEventListener('bc:import-sel-autohide-changed', sync);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('storage', sync);
      window.removeEventListener('bc:import-sel-autohide-changed', sync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 可视区（画布滚动容器）—— 用于越界箭头；随尺寸/滚动重新量
  useEffect(() => {
    const measure = () => {
      const el = document.querySelector<HTMLElement>('.canvas-wrap');
      if (!el) { setClip(null); return; }
      const r = el.getBoundingClientRect();
      const next = { left: r.left + 8, top: r.top + 8, right: r.right - 8, bottom: r.bottom - 8 };
      setClip((prev) => (prev && prev.left === next.left && prev.top === next.top && prev.right === next.right && prev.bottom === next.bottom ? prev : next));
    };
    measure();
    const el = document.querySelector<HTMLElement>('.canvas-wrap');
    let ro: ResizeObserver | null = null;
    try { ro = new ResizeObserver(measure); if (el) ro.observe(el); } catch { /* ignore */ }
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [selectedIds, root, zoom, canvasWidth]);

  const arrows: Arrow[] = [];
  if (clip) {
    for (const f of frames) {
      if (hiddenRef.current.has(f.key)) continue;
      // 用户反馈（v0.4.7）：一个比视口还长的元素，上下两边都会越界 → 以前上下各画一个箭头。
      // 现在改看元素「中心点」落在视口哪一侧：同一轴最多一个箭头；元素中心已在视口内
      // （长元素横跨整个视口）就不画箭头，避免上下同时出现两个做同一件事的箭头。
      const midX = f.x + f.w / 2;
      const midY = f.y + f.h / 2;
      const cx = Math.max(clip.left + ARROW_HALF, Math.min(clip.right - ARROW_HALF, midX));
      const cy = Math.max(clip.top + ARROW_HALF, Math.min(clip.bottom - ARROW_HALF, midY));
      if (midY < clip.top) arrows.push({ key: f.key + ':up', dir: 'up', x: cx - ARROW_HALF, y: clip.top });
      else if (midY > clip.bottom) arrows.push({ key: f.key + ':down', dir: 'down', x: cx - ARROW_HALF, y: clip.bottom - ARROW_SIZE });
      if (midX < clip.left) arrows.push({ key: f.key + ':left', dir: 'left', x: clip.left, y: cy - ARROW_HALF });
      else if (midX > clip.right) arrows.push({ key: f.key + ':right', dir: 'right', x: clip.right - ARROW_SIZE, y: cy - ARROW_HALF });
    }
  }

  const scrollToSelected = (id: string) => {
    const el = document.querySelector<HTMLElement>(`.canvas [data-bc-id="${CSS.escape(id)}"]`);
    if (el) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  };

  const seln = selectedIds.length <= 5 ? '1' : '0';
  const edgeDirs = [...new Set(arrows.map((a) => a.dir))];
  const wrap = clip ? { left: clip.left - 8, top: clip.top - 8, right: clip.right + 8, bottom: clip.bottom + 8 } : null;
  return (
    <>
      {wrap && edgeDirs.map((dir) => {
        const style: CSSProperties =
          dir === 'up' ? { left: wrap.left, top: wrap.top, width: wrap.right - wrap.left, height: 6 }
            : dir === 'down' ? { left: wrap.left, top: wrap.bottom - 6, width: wrap.right - wrap.left, height: 6 }
              : dir === 'left' ? { left: wrap.left, top: wrap.top, width: 6, height: wrap.bottom - wrap.top }
                : { left: wrap.right - 6, top: wrap.top, width: 6, height: wrap.bottom - wrap.top };
        return <div key={'bcsel-edge:' + dir} className="bc-sel-edge is-fixed" data-bc-sel-edge={dir} style={style} />;
      })}
      {frames.map((r) => {
        const hiddenNow = hiddenRef.current.has(r.key);
        return (
        <Fragment key={'bcsel:' + r.key}>
          <div className={'bc-sel-fade is-fixed' + (hiddenNow ? ' is-hidden' : '')}>
            {seln === '1' && (
              <div
                className={'bc-sel-halo is-fixed' + (hiddenNow ? ' is-hidden' : '')}
                style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
              />
            )}
            <div
              className={'bc-sel-overlay is-fixed' + (hiddenNow ? ' is-hidden' : '')}
              data-bc-normal-sel={r.key}
              data-bc-seln={seln}
              style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
            />
          </div>
        </Fragment>
        );
      })}
      {arrows.map((a) => (
        <button
          key={'bcsel-arrow:' + a.key}
          type="button"
          className="bc-sel-arrow is-fixed"
          data-bc-sel-arrow={a.dir}
          style={{ left: a.x, top: a.y }}
          title="选中元素在可视区外，点击滚动回它"
          aria-label="选中元素在可视区外，点击滚动回它"
          onClick={() => scrollToSelected(a.key.slice(0, a.key.lastIndexOf(':')))}
        ><SelArrowIcon /></button>
      ))}
    </>
  );
}
