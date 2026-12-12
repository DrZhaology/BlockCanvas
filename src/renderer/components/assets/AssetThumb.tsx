// ============================================================================
// BlockCanvas · 素材缩略图（v0.4.7 第 9 批：视频首帧 / 音频波形）
// ----------------------------------------------------------------------------
// 用户要求：
//   · 视频卡片要显示**第一帧**，并在合适位置放一个播放按钮（只做标识，不真播放）；
//   · 音频卡片要显示**可视化的平铺图**，显示前面一段。
//
// 两种都在**渲染层**做（桌面端与网页端同一套）：
//   · 视频：一个隐藏的 <video preload="metadata">，seek 到 0.1s 后 drawImage 到 canvas，
//     toDataURL 缓存起来（同一个素材只解一次）。这是浏览器里唯一通用、不需要 ffmpeg 的做法。
//   · 音频：fetch 出字节 → `AudioContext.decodeAudioData` → 取前 N 个桶的峰值 → 画成柱子。
//     decodeAudioData 不需要用户手势（只有播放需要），所以网格里直接算没问题。
//
// 三个必须守住的点：
//   1. **一定要缓存**（模块级 Map）：40 个视频各解一次会卡死；命中缓存直接画。
//   2. **失败要能退**：解码失败 / 格式不支持（HEVC 等）就显示图标，绝不让卡片空着。
//   3. **不要在主线程做重活**：波形只取前 ~12 秒、64 个桶，视频只取一帧。
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import type { GridAsset } from './AssetGrid';

const posterCache = new Map<string, string>();
const peakCache = new Map<string, number[]>();

/** 视频首帧 → dataURL（失败返回空串） */
async function grabPoster(url: string, name: string): Promise<string> {
  const hit = posterCache.get(name);
  if (hit !== undefined) return hit;
  try {
    const data = await new Promise<string>((resolve) => {
      const v = document.createElement('video');
      v.muted = true;
      // 抓帧必须 seek；`metadata` 模式下 loadeddata 不保证触发，直接给 auto
      v.preload = 'auto';
      v.crossOrigin = 'anonymous';
      v.src = url;
      const done = (out: string) => {
        v.removeAttribute('src');
        v.load();
        resolve(out);
      };
      const timer = window.setTimeout(() => done(''), 6000);
      v.onloadeddata = () => {
        try { v.currentTime = Math.min(0.1, (v.duration || 1) / 10); } catch { /* 忽略 */ }
      };
      v.onseeked = () => {
        try {
          const w = v.videoWidth || 320;
          const h = v.videoHeight || 180;
          const maxW = 320;
          const scale = Math.min(1, maxW / w);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * scale));
          c.height = Math.max(1, Math.round(h * scale));
          const ctx = c.getContext('2d');
          if (!ctx) { done(''); return; }
          ctx.drawImage(v, 0, 0, c.width, c.height);
          window.clearTimeout(timer);
          done(c.toDataURL('image/jpeg', 0.72));
        } catch { window.clearTimeout(timer); done(''); }
      };
      v.onerror = () => { window.clearTimeout(timer); done(''); };
    });
    posterCache.set(name, data);
    return data;
  } catch {
    posterCache.set(name, '');
    return '';
  }
}

/** 音频波形峰值（前 ~12 秒，64 个桶；失败返回空数组） */
async function computePeaks(url: string, name: string): Promise<number[]> {
  const hit = peakCache.get(name);
  if (hit) return hit;
  try {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new Ctor();
    const audio = await ac.decodeAudioData(buf.slice(0));
    const data = audio.getChannelData(0);
    const seconds = Math.min(audio.duration || 0, 12);
    const len = Math.max(1, Math.floor((seconds / (audio.duration || 1)) * data.length));
    const buckets = 64;
    const step = Math.max(1, Math.floor(len / buckets));
    const peaks: number[] = [];
    for (let i = 0; i < buckets; i += 1) {
      let max = 0;
      const from = i * step;
      const to = Math.min(data.length, from + step);
      for (let j = from; j < to; j += 1) {
        const v = Math.abs(data[j]);
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    const norm = Math.max(0.0001, ...peaks);
    const out = peaks.map((p) => Math.max(0.06, p / norm));
    await ac.close();
    peakCache.set(name, out);
    return out;
  } catch {
    return [];
  }
}

export function AssetThumb({ item, compact }: { item: GridAsset; compact?: boolean }) {
  const [poster, setPoster] = useState<string>(() => posterCache.get(item.name) ?? '');
  const [peaks, setPeaks] = useState<number[]>(() => peakCache.get(item.name) ?? []);
  const [loaded, setLoaded] = useState(item.kind !== 'video' && item.kind !== 'audio');
  const alive = useRef(true);

  useEffect(() => () => { alive.current = false; }, []);

  useEffect(() => {
    if (item.missing || !item.url) return;
    let cancelled = false;
    if (item.kind === 'video' && !posterCache.has(item.name)) {
      void grabPoster(item.url, item.name).then((d) => {
        if (cancelled || !alive.current) return;
        setPoster(d);
        setLoaded(true);
      });
    } else if (item.kind === 'audio' && !peakCache.has(item.name)) {
      void computePeaks(item.url, item.name).then((p) => {
        if (cancelled || !alive.current) return;
        setPeaks(p);
        setLoaded(true);
      });
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.name, item.url, item.kind]);

  if (item.kind === 'image' && !item.missing) {
    return (
      <img
        src={item.thumbUrl || item.url}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={(e) => {
          const img = e.currentTarget;
          if (item.thumbUrl && img.src !== item.url) img.src = item.url;
        }}
      />
    );
  }

  if (item.kind === 'video' && !item.missing) {
    return (
      <>
        {poster
          ? <img className="asset-poster" src={poster} alt="" draggable={false} />
          : <span className="asset-thumb-ico"><Icon name="video" size={20} /></span>}
        {/* 播放按钮只是"这是视频"的标识，不触播放（用户明确要求） */}
        <span className="asset-play-badge" aria-hidden="true"><Icon name="play" size={11} /></span>
      </>
    );
  }

  if (item.kind === 'audio' && !item.missing) {
    return (
      <>
        {peaks.length > 0
          ? (
            <span className="asset-wave" aria-hidden="true">
              {peaks.map((p, i) => (
                <i key={i} style={{ height: `${Math.round(p * 100)}%` }} />
              ))}
            </span>
          )
          : (
            <span className="asset-thumb-ico">
              <Icon name="note" size={20} />
              {!loaded && <span className="asset-wave-skel" />}
            </span>
          )}
        <span className="asset-play-badge is-audio" aria-hidden="true"><Icon name="play" size={10} /></span>
      </>
    );
  }

  return <span className="asset-thumb-ico"><Icon name={item.kind === 'video' ? 'video' : item.kind === 'audio' ? 'note' : 'file'} size={compact ? 18 : 20} /></span>;
}