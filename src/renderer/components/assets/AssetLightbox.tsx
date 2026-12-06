// ============================================================================
// BlockCanvas · 素材全屏预览（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 用户原话：「素材右键预览（滚轮缩放 / Shift 横向 / Ctrl 缩放 / Esc 退出）」。
//
// 交互按"看图工具"的通用约定来，不做产品发明：
//   · 滚轮          → 上下平移（图比视口大时才滚得动）
//   · Shift + 滚轮  → 左右平移
//   · Ctrl  + 滚轮  → 以光标为中心缩放（0.2× ~ 8×）
//   · 拖动          → 平移；双击 → 回到"适应窗口"
//   · Esc / 点遮罩  → 关闭
//
// 为什么不复用现有弹窗：现有 .bc-confirm / 抽屉都是"内容自适应高度"的，
// 而预览要的是**全视口居中 + 自己的滚轮语义**，包在别的容器里两层滚动会打架。
// 所以这里自己画一个 fixed 层（z-index 与其它浮层同一档，见 28-v045-zindex.css 的分层约定）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

  /** 每次换素材都回到"适应窗口" */
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setFit(true);
  }, [asset?.name]);

  const close = useCallback(() => onClose(), [onClose]);

  /** 以光标为锚点缩放：先在光标处不动，再按比例补位移 —— 否则一缩放图就"跑掉" */
  const zoomAt = useCallback((next: number, anchor?: { x: number; y: number }) => {
    const stage = stageRef.current;
    setZoom((prev) => {
      const z = Math.min(MAX_Z, Math.max(MIN_Z, next));
      if (stage && anchor) {
        const r = stage.getBoundingClientRect();
        const cx = anchor.x - (r.left + r.width / 2);
        const cy = anchor.y - (r.top + r.height / 2);
        const k = z / prev;
        setPan((p) => ({ x: cx - (cx - p.x) * k, y: cy - (cy - p.y) * k }));
      }
      return z;
    });
    setFit(false);
  }, []);

  useEffect(() => {
    if (!asset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(zoom * 1.2); }
      else if (e.key === '-') { e.preventDefault(); zoomAt(zoom / 1.2); }
      else if (e.key === '0') { e.preventDefault(); setZoom(1); setPan({ x: 0, y: 0 }); setFit(true); }
    };
    /**
     * ⚠ 必须用 **window 的捕获阶段**：面板里有好几处自己的 Esc 处理（属性行编辑、
     * 右键菜单、中键属性搜索……），它们在冒泡阶段可能 stopPropagation，
     * 挂在冒泡上的监听就永远收不到 Esc —— 表现是"预览按 Esc 关不掉"（实测踩过）。
     */
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [asset, close, zoom, zoomAt]);

  const resetFit = () => { setZoom(1); setPan({ x: 0, y: 0 }); setFit(true); };

  if (!asset) return null;
  const isVisual = asset.kind === 'image' || asset.kind === 'video';

  /**
   * 用 Portal 挂到 body：预览是在**.asset-gallery 这种 overflow:auto 面板里**触发的，
   * fixed 定位在有 transform 的祖先下会退化成"相对祖先"，右下角工具栏会被面板裁掉。
   */
  return createPortal(
    <div
      className="asset-preview"
      role="dialog"
      aria-modal="true"
      aria-label={`预览 ${asset.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="asset-preview-top">
        <span className="asset-preview-name" title={asset.name}>{asset.name}</span>
        <span className="asset-preview-size">{fmtSize(asset.bytes)}</span>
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
            zoomAt(zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12), { x: e.clientX, y: e.clientY });
            return;
          }
          e.preventDefault();
          const step = e.deltaY || e.deltaX;
          if (e.shiftKey) setPan((p) => ({ ...p, x: p.x - step }));
          else setPan((p) => ({ ...p, y: p.y - step }));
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
          setPan({ x: d.px + (e.clientX - d.x), y: d.py + (e.clientY - d.y) });
          setFit(false);
        }}
        onPointerUp={() => { dragRef.current = null; }}
        onDoubleClick={resetFit}
      >
        {asset.kind === 'image' && (
          <img
            className={'asset-preview-img' + (fit ? ' is-fit' : '')}
            src={asset.url}
            alt={asset.name}
            draggable={false}
            style={fit ? undefined : { transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          />
        )}
        {asset.kind === 'video' && (
          <video className="asset-preview-video" src={asset.url} controls autoPlay loop />
        )}
        {asset.kind === 'audio' && (
          <div className="asset-preview-audio">
            <Icon name="note" size={54} />
            <audio src={asset.url} controls autoPlay />
          </div>
        )}
        {asset.kind === 'other' && (
          <div className="asset-preview-audio">
            <Icon name="file" size={54} />
            <span>这个类型没法预览，但文件还在素材库里。</span>
          </div>
        )}
      </div>

      {isVisual && (
        <div className="asset-preview-bar">
          <button onClick={() => zoomAt(zoom / 1.2)} title="缩小（-）"><Icon name="zoomOut" size={14} /></button>
          <span className="asset-preview-pct">{Math.round(zoom * 100)}%</span>
          <button onClick={() => zoomAt(zoom * 1.2)} title="放大（+）"><Icon name="zoomIn" size={14} /></button>
          <button className={fit ? 'is-on' : ''} onClick={resetFit} title="适应窗口（双击图片 / 按 0）">适应窗口</button>
          <span className="asset-preview-tip">滚轮上下 · Shift+滚轮左右 · Ctrl+滚轮缩放 · Esc 退出</span>
        </div>
      )}
    </div>,
    document.body
  );
}