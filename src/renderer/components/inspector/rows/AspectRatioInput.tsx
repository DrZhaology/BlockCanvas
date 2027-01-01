// ============================================================================
// BlockCanvas · 宽高比专用输入（v0.4.7 第 5 轮）
// ----------------------------------------------------------------------------
// 用户：「宽高比这个设置不要直接填数值，做成两个输入框分别填写横竖，同时鼠标滚轮可以改数值。」
// CSS 的 aspect-ratio 值仍然写成 "16 / 9"，这里只是把它拆成两个数字框来编辑：
//   · 横向框 = 比的前项，竖向框 = 后项；
//   · 鼠标滚轮在任一框上滚动 = 该框 ±1（向上加、向下减，最小 1，最大 999）；
//   · 失焦 / 回车时提交成 `${w} / ${h}`。
// ============================================================================
import { useEffect, useRef, useState } from 'react';
import { useScene } from '@store/sceneStore';

function parseRatio(v: string): { w: number; h: number } {
  const parts = String(v || '').split('/').map((s) => s.trim());
  const w = parseFloat(parts[0]);
  const h = parseFloat(parts[1]);
  return { w: Number.isFinite(w) && w > 0 ? w : 16, h: Number.isFinite(h) && h > 0 ? h : 9 };
}

const clamp = (n: number) => Math.min(999, Math.max(1, Math.round(n)));

export function AspectRatioInput({ elementId, value }: { elementId: string; value: string }) {
  const updateStyle = useScene((s) => s.updateStyle);
  const beginStyleEdit = useScene((s) => s.beginStyleEdit);
  const endStyleEdit = useScene((s) => s.endStyleEdit);

  const init = parseRatio(value);
  const [w, setW] = useState(String(init.w));
  const [h, setH] = useState(String(init.h));

  useEffect(() => {
    const p = parseRatio(value);
    setW(String(p.w));
    setH(String(p.h));
  }, [value]);

  const commit = (nw: string, nh: string) => {
    const pw = clamp(Number(nw) || 16);
    const ph = clamp(Number(nh) || 9);
    updateStyle(elementId, { aspectRatio: `${pw} / ${ph}` } as never);
  };

  // 滚轮：用原生监听（passive:false）才能 preventDefault，避免面板跟着滚
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLInputElement;
      if (!t || t.tagName !== 'INPUT') return;
      e.preventDefault();
      const isW = t.dataset.axis === 'w';
      const cur = clamp(Number(isW ? w : h) || (isW ? 16 : 9));
      const next = clamp(cur + (e.deltaY < 0 ? 1 : -1));
      if (isW) { setW(String(next)); commit(String(next), h); }
      else { setH(String(next)); commit(w, String(next)); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [w, h]); // eslint-disable-line react-hooks/exhaustive-deps

  const onType = (v: string) => v.replace(/[^\d.]/g, '');

  return (
    <div className="ar-input" ref={wrapRef}>
      <input
        inputMode="numeric"
        data-axis="w"
        aria-label="横向比例（宽）"
        value={w}
        onFocus={() => beginStyleEdit()}
        onChange={(e) => setW(onType(e.target.value))}
        onBlur={() => { commit(w, h); endStyleEdit(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
      <span className="ar-colon" aria-hidden="true">:</span>
      <input
        inputMode="numeric"
        data-axis="h"
        aria-label="竖向比例（高）"
        value={h}
        onFocus={() => beginStyleEdit()}
        onChange={(e) => setH(onType(e.target.value))}
        onBlur={() => { commit(w, h); endStyleEdit(); }}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      />
    </div>
  );
}
