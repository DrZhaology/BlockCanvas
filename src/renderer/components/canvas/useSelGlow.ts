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
    let followRaf = 0;
    let mo: MutationObserver | null = null;
    const isAnimating = (): boolean => {
      for (const id of selectedIds) {
        const el = pick(id);
        if (!el) continue;
        if (el.getAttribute('data-bc-new') === '1') return true;
        try {
          const anims = el.getAnimations?.() || [];
          for (const a of anims) {
            if (a.playState !== 'running') continue;
            const end = Number((a.effect as KeyframeEffect | null)?.getComputedTiming?.().endTime);
            if (Number.isFinite(end) && end < 5000) return true;
          }
        } catch { /* ignore */ }
      }
      return false;
    };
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
    // v0.4.7 第 23 批（用户："刚插入元素橙框偏移"）：
    // 新元素有 translate/scale 入场动画（200ms，WAAPI），getBoundingClientRect 会随 transform 变化，
    // 但 ResizeObserver 不会因此触发 → 浮层停在动画起始位置。这里在动画期间逐帧跟量，动画结束立即停。
    const follow = () => {
      followRaf = 0;
      if (!alive) return;
      measure();
      if (isAnimating()) followRaf = requestAnimationFrame(follow);
    };
    const startFollow = () => { if (!alive || followRaf) return; followRaf = requestAnimationFrame(follow); };
    followRaf = requestAnimationFrame(follow);
    // 新元素标记由 useEnterAnim 在下一帧才写上（子组件 effect 先于父组件 effect 执行）→
    // 用 MutationObserver 等 data-bc-new 出现时再启动逐帧跟随。
    try {
      mo = new MutationObserver(startFollow);
      for (const id of selectedIds) {
        const el = pick(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ['data-bc-new'] });
      }
    } catch { /* ignore */ }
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
      cancelAnimationFrame(followRaf);
      mo?.disconnect();
      ro?.disconnect();
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [selectedIds, root, zoom, canvasWidth]);

  return rects;
}
