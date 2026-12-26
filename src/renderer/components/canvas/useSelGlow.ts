// 选中元素的「橙色呼吸框」测量（v0.4.7 打磨批）
//
// 为什么需要一层独立覆盖层，而不是给元素自己挂动画：
//   第 19/20 批实测过 —— 对**元素自身**逐帧改 outline / filter 都会让浏览器每帧
//   重铺整块元素（选中一屏大的图片时 GPU 直接 50~60%）。所以呼吸只能发生在
//   **我们自己的一层 div** 上，且只动 opacity（纯合成器属性）。
//
// 这层只是"一圈发光的描边"，元素自身的 2px 静框仍然保留（见 43-v046-selbox.css）：
//   · 元素静框 = 即时反馈（覆盖层量出来之前就已经有了）；
//   · 覆盖层发光 = 呼吸感（1..5 个选中时才渲染，多选直接不挂，保留防卡顿口径）。
//
// 行内元素不走这里（跨行合并框由 useInlineSel 的 .canvas-inline-sel 负责，它本来就在动 opacity）。
import { useEffect, useState } from 'react';

export interface SelGlowRect { key: string; x: number; y: number; w: number; h: number }

export function useSelGlow(
  selectedIds: string[],
  deps: { root: unknown; zoom: number; canvasWidth: string }
): SelGlowRect[] {
  const { root, zoom, canvasWidth } = deps;
  const [rects, setRects] = useState<SelGlowRect[]>([]);

  useEffect(() => {
    if (selectedIds.length === 0 || selectedIds.length > 5) { setRects([]); return; }
    let alive = true;
    const pick = (id: string) => document.querySelector<HTMLElement>(`.canvas [data-bc-id="${CSS.escape(id)}"]`);
    const measure = () => {
      if (!alive) return;
      const out: SelGlowRect[] = [];
      for (const id of selectedIds) {
        const el = pick(id);
        if (!el) continue;
        try {
          // 行内元素交给 .canvas-inline-sel（跨行要合并成一个并集框），这里跳过
          if (getComputedStyle(el).display === 'inline') continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          out.push({ key: id, x: r.left, y: r.top, w: r.width, h: r.height });
        } catch { /* ignore */ }
      }
      setRects(out);
    };
    measure();
    // 类名样式（尺寸可能来自自动类规则）落地后再量一次
    const raf = requestAnimationFrame(measure);
    // 元素尺寸变化（改宽度、换图、字体回流）也要跟 —— 否则发光框会停在旧位置
    let ro: ResizeObserver | null = null;
    try {
      ro = new ResizeObserver(measure);
      for (const id of selectedIds) { const el = pick(id); if (el) ro.observe(el); }
    } catch { /* 老内核没有 ResizeObserver 就只靠 scroll/resize */ }
    const onMove = () => measure();
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [selectedIds, root, zoom, canvasWidth]);

  return rects;
}
