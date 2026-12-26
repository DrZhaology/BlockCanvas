// 画布选中框的两种覆盖层（v0.4.7 打磨批从 Canvas.tsx 抽出，守住「组装层 ≤400 行」红线）
//
//   · .canvas-inline-sel：行内元素跨行时画一个**并集大框**（useInlineSel 量）
//   · .canvas-sel-glow ：非行内元素的橙色**呼吸光圈**（useSelGlow 量，只动 opacity）
//
// 两者都用 fixed + client 坐标，缩放 / 滚动天然正确；元素自身的 2px 静框仍由 43 号分片的
// `[data-bc-sel]` 规则画，所以覆盖层量出来之前也不会出现"没有选中反馈"。
import { useInlineSel } from './useInlineSel';
import { useSelGlow } from './useSelGlow';

export function CanvasSelFrames({ selectedIds, root, zoom, canvasWidth }: {
  selectedIds: string[];
  root: unknown;
  zoom: number;
  canvasWidth: string;
}) {
  const inlineSel = useInlineSel(selectedIds, { root, zoom, canvasWidth });
  const selGlow = useSelGlow(selectedIds, { root, zoom, canvasWidth });
  const seln = selectedIds.length <= 5 ? '1' : '0';
  return (
    <>
      {inlineSel.map((r) => (
        <div
          key={r.key}
          className="canvas-inline-sel"
          /* 和普通选中框同一档位（v0.4.7）：≤5 个元素时一起呼吸，多了只描边 */
          data-bc-seln={seln}
          style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
        />
      ))}
      {selGlow.map((r) => (
        <div
          key={'glow:' + r.key}
          className="canvas-sel-glow"
          style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
        />
      ))}
    </>
  );
}
