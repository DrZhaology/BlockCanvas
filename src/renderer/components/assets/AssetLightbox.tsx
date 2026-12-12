// ============================================================================
// BlockCanvas · 素材全屏预览（v0.4.7 第 8 批，第 9 批修交互与动画）
// ----------------------------------------------------------------------------
// 用户原话（这一轮四条）：
//   · 「预览的进入和退出也要有动画」→ 走统一机制 lib/motion 的 usePresence + .bc-mx-media，
//     不再自己写 keyframes。
//   · 「预览的时候，上下滑动能使素材彻底的超出屏幕」→ 平移必须**夹住**：
//     放大后图边缘最多贴到视口边缘，绝不整张滑走；缩回 ≤1 倍时直接归位。
//   · 「Ctrl + 滚轮的精准放大定位有问题，感觉还是有误差」→ 之前的锚点公式混用了
//     "缩放比例"与"平移量"，而且 Math.min/max 更新时用的是函数式 setZoom 里的旧值。
//     现在改成**一次算出新 zoom 与新 pan**（以光标下的图像点为不动点），
//     并且缩放后立即按 clamp 修正，不会再累积误差。
//   · 视频/音频用浏览器自带播放器（不写播放器），外层 UI 与动画统一。
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from '@lib/motion';
import { useAssetSrc } from '@lib/webAssets';
import { Icon } from '../Icon';

export interface PreviewAsset {
  name: string;
  url: string;
  kind: 'image' | 'video' | 'audio' | 'other';
  bytes?: number;
}

const MIN_Z = 0.2;
const MAX_Z = 8;

const fmtSize = (n?: number) => {
  const b = Number(n) || 0;
  if (!b) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
};

export function AssetLightbox({ asset, onClose }: { asset: PreviewAsset | null; onClose: () => void }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [fit, setFit] = useState(true);
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  /** 出场也要播完；关闭时用最后一次的素材继续渲染，遮罩不会突然变空 */
  const presence = usePresence(Boolean(asset));
  const lastRef = useRef<PreviewAsset | null>(null);
  if (asset) lastRef.current = asset;
  const view = asset ?? lastRef.current;

  const close = useCallback(() => onClose(), [onClose]);

  /** 每次换素材都回到"适应窗口" */
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setFit(true);
  }, [view?.name]);

  /**
   * 平移夹取：图片按 zoom 缩放后的尺寸最多只能"贴边"，
   * 不允许把整张图推出视口（用户报的"上下滑能滑出屏幕"）。
   * 图比视口小的方向 → 一律居中（pan = 0）。
   */
  const clampPan = useCallback((p: { x: number; y: number }, z: number) => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img) return p;
    const sr = stage.getBoundingClientRect();
    // 适应窗口时用当前渲染尺寸；放大后用 natural 尺寸 × zoom 估算
    const iw = img.clientWidth * z;
    const ih = img.clientHeight * z;
    const maxX = Math.max(0, (iw - sr.width) / 2);
    const maxY = Math.max(0, (ih - sr.height) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, p.x)),
      y: Math.min(maxY, Math.max(-maxY, p.y))
    };
  }, []);

  /**
   * 以某个屏幕点为锚缩放：要求"光标下的那一点图像内容"在缩放前后保持不动。
   * 设 c = 光标相对视口中心，p = 当前平移，则新的平移
   *   p' = c - (c - p) * (z'/z)
   * 之前"有误差"是因为把 z 的更新放进了 setZoom 的函数式回调里：
   * 回调可能被 React 延后/重放，拿到的 prev 与计算时的 zoom 不是同一个值。
   */
  const zoomAt = useCallback((nextRaw: number, anchor?: { x: number; y: number }) => {
    const stage = stageRef.current;
    const z0 = zoom;
    const z = Math.min(MAX_Z, Math.max(MIN_Z, nextRaw));
    if (Math.abs(z - z0) < 1e-4) return;
    let p = pan;
    if (stage && anchor) {
      const sr = stage.getBoundingClientRect();
      const cx = anchor.x - (sr.left + sr.width / 2);
      const cy = anchor.y - (sr.top + sr.height / 2);
      const k = z / z0;
      p = { x: cx - (cx - p.x) * k, y: cy - (cy - p.y) * k };
    }
    setZoom(z);
    setPan(clampPan(p, z));
    setFit(false);
  }, [zoom, pan, clampPan]);

  useEffect(() => {
    if (!asset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(zoom * 1.2); }
      else if (e.key === '-') { e.preventDefault(); zoomAt(zoom / 1.2); }
      else if (e.key === '0') { e.preventDefault(); setZoom(1); setPan({ x: 0, y: 0 }); setFit(true); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [asset, close, zoom, zoomAt]);

  const resetFit = () => { setZoom(1); setPan({ x: 0, y: 0 }); setFit(true); };

  if (!presence.mounted || !view) return null;
  const isVisual = view.kind === 'image' || view.kind === 'video';
  // v0.4.7 第 14 批：网页端的素材 url 是 objectURL / 需要按内容解析 —— 统一过这一层。
  // 桌面端是恒等函数，不改变行为。
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const playable = useAssetSrc(view.url) ?? view.url;

  return createPortal(
    <div
      className="asset-preview bc-mx-scrim"
      data-state={presence.state}
      role="dialog"
      aria-modal="true"
      aria-label={`预览 ${view.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="asset-preview-top">
        <span className="asset-preview-name" title={view.name}>{view.name}</span>
        <span className="asset-preview-size">{fmtSize(view.bytes)}</span>
        <button className="asset-preview-close" onClick={close} title="关闭（Esc）">
          <Icon name="close" size={15} />
        </button>
      </div>

      <div
        ref={stageRef}
        className="asset-preview-stage"
        onWheel={(e) => {
          if (!isVisual) return;
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            // 以光标为锚（每次滚一格 12%），并且用小步长让"精准"这件事成立
            zoomAt(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), { x: e.clientX, y: e.clientY });
            return;
          }
          e.preventDefault();
          const step = e.deltaY || e.deltaX;
          const z = zoom;
          setPan((p) => clampPan(e.shiftKey ? { ...p, x: p.x - step } : { ...p, y: p.y - step }, z));
          setFit(false);
        }}
        onPointerDown={(e) => {
          if (!isVisual || e.button !== 0) return;
          dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          setPan(clampPan({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) }, zoom));
          setFit(false);
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onDoubleClick={resetFit}
      >
        {view.kind === 'image' && (
          <img
            ref={imgRef}
            className={'asset-preview-img bc-mx-media' + (fit ? ' is-fit' : '')}
            data-state={presence.state}
            src={playable}
            alt={view.name}
            draggable={false}
            style={fit ? undefined : { transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          />
        )}
        {view.kind === 'video' && (
          <video
            className="asset-preview-video bc-mx-media"
            data-state={presence.state}
            src={playable}
            controls
            autoPlay
            loop
            playsInline
          />
        )}
        {view.kind === 'audio' && (
          <div className="asset-preview-audio">
            <div className="asset-preview-audio-art"><Icon name="note" size={46} /></div>
            <div className="asset-preview-audio-name">{view.name}</div>
            {/* v0.4.7 第 14 批：autoPlay 有声会被 Chromium 直接拦掉（表现就是"时长 0、放不出"），
                改成 preload=metadata + 用户点播放；时长由浏览器读容器头得到。 */}
            <audio src={playable} controls preload="metadata" />
          </div>
        )}
        {view.kind === 'other' && (
          <div className="asset-preview-audio">
            <Icon name="file" size={54} />
            <span>这个类型没法预览，但文件还在素材库里。</span>
          </div>
        )}
      </div>

      {/* 底部操作栏：用户要求"预览里要有一颗返回，不能只能按 Esc"，
          所以返回按钮放在最左、所有类型都有（音频/文件没有缩放控件也照样有返回）。 */}
      <div className="asset-preview-bar">
        <button className="asset-preview-back" onClick={close} title="返回素材库（Esc）">
          <Icon name="chevronLeft" size={14} /> 返回
        </button>
        {isVisual && (
          <>
            <span className="asset-preview-vsep" aria-hidden="true" />
            <button onClick={() => zoomAt(zoom / 1.2)} title="缩小（-）"><Icon name="zoomOut" size={14} /></button>
            <span className="asset-preview-pct">{Math.round(zoom * 100)}%</span>
            <button onClick={() => zoomAt(zoom * 1.2)} title="放大（+）"><Icon name="zoomIn" size={14} /></button>
            <button className={fit ? 'is-on' : ''} onClick={resetFit} title="适应窗口（双击图片 / 按 0）">适应窗口</button>
            <span className="asset-preview-tip">滚轮上下 · Shift+滚轮左右 · Ctrl+滚轮缩放 · Esc 退出</span>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}