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
//
// v0.4.7 第 15 批（用户："画布上的视频吃满 GPU"查出来的第二处尖峰）：
//   素材库一滚动就有几十张视频卡同时进视口，几十条 `<video preload="auto">` 一起解码
//   = 第二处 GPU 尖峰。所以这里加了两道闸：
//   ① **只有真的进了视口才排队**（IntersectionObserver，留 200px 预取余量），
//      离屏/卸载立刻从队列里撤掉；
//   ② **模块级串行队列，同时最多 1 个解码** —— 滚过去的那一批总共只花一条的代价。
//   算过的照旧走缓存（不再解码），失败立刻落一个空结果（不留重试入口）。
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import type { GridAsset } from './AssetGrid';

const posterCache = new Map<string, string>();
const peakCache = new Map<string, number[]>();

/**
 * 解码队列：一次只跑一个。
 *
 * 为什么不是"每张卡限并发"而是"全局串行"：GPU/解码器是整机共享的资源，
 * 两个视频各占一半看起来均摊了，实际只是把尖峰拉长；串行之后第一批首帧出来的
 * 总时间反而更短（避免了互相抢解码器导致的整体降速）。
 */
type DecodeJob = { run: () => Promise<void>; cancelled: boolean };

const decodeQueue: DecodeJob[] = [];
let pumping = false;

async function pumpDecodeQueue(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    while (decodeQueue.length > 0) {
      const job = decodeQueue.shift() as DecodeJob;
      if (job.cancelled) continue;
      // 任务自己已经兜住所有异常；这里再包一层，免得一个坏的把整条队列卡死
      try { await job.run(); } catch { /* 忽略 */ }
    }
  } finally {
    pumping = false;
  }
}

/** 排进队列，返回"撤销句柄"（卡片离屏 / 卸载时用：还没轮到的任务直接丢掉） */
function enqueueDecode(run: () => Promise<void>): () => void {
  const job: DecodeJob = { run, cancelled: false };
  decodeQueue.push(job);
  void pumpDecodeQueue();
  return () => {
    job.cancelled = true;
    const i = decodeQueue.indexOf(job);
    if (i >= 0) decodeQueue.splice(i, 1);
  };
}

/** 视频首帧 → dataURL（失败返回空串；失败结果也进缓存，绝不重试） */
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
      // 3 秒还没吐出首帧就当它不行了：本地素材正常是几十毫秒，慢的就是解不了，
      // 拖下去只会占着队列让后面几十张卡排队（用户看到的是"素材库一片灰"）
      const timer = window.setTimeout(() => done(''), 3000);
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
    // 失败也落一个空结果：否则每次重新打开素材库都会再解一遍（"无限重试"就是卡顿的来源）
    peakCache.set(name, []);
    return [];
  }
}

export function AssetThumb({ item, compact }: { item: GridAsset; compact?: boolean }) {
  const [poster, setPoster] = useState<string>(() => posterCache.get(item.name) ?? '');
  const [peaks, setPeaks] = useState<number[]>(() => peakCache.get(item.name) ?? []);
  const [loaded, setLoaded] = useState(item.kind !== 'video' && item.kind !== 'audio');
  const alive = useRef(true);
  /** 卡片是否真的进了视口（没进视口连队都不排 —— 这是"滚动不尖峰"的前提） */
  const [near, setNear] = useState(false);
  /** 观测点：首帧/波形算出来之前，卡片里一定有个占位图标能当锚 */
  const icoRef = useRef<HTMLSpanElement>(null);
  /** 动图（gif / webp）只在鼠标悬停在缩略图上时播放原图，平时显示静态首帧缩略图 */
  const [imgHover, setImgHover] = useState(false);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // ① 先问"这张卡在不在视口里"。素材库一屏外还有几十张，没看到就不该解码。
  useEffect(() => {
    if (item.missing || !item.url) return;
    if (item.kind !== 'video' && item.kind !== 'audio') return;
    // 缓存里已经有结果（''=之前算失败过）：不需要观测，也不需要队
    if (posterCache.has(item.name) || peakCache.has(item.name)) return;
    const el = icoRef.current;
    // 拿不到锚点 / 内核没有 IntersectionObserver：退回"立刻排队"，宁可慢一点也别永远空着
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last) setNear(last.isIntersecting);
    }, { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.name, item.url, item.kind, item.missing]);

  // ② 进视口才排队；离屏/卸载就从队列里撤掉（还没开始的直接丢，不留足迹）
  useEffect(() => {
    if (!near) return;
    if (item.missing || !item.url) { setLoaded(true); return; }
    let cancelled = false;
    let cancelJob: (() => void) | undefined;
    if (item.kind === 'video') {
      if (posterCache.has(item.name)) { setLoaded(true); return; }
      cancelJob = enqueueDecode(async () => {
        if (cancelled || !alive.current) return;
        const d = await grabPoster(item.url, item.name);
        if (cancelled || !alive.current) return;
        setPoster(d);
        setLoaded(true);
      });
    } else if (item.kind === 'audio') {
      if (peakCache.has(item.name)) { setLoaded(true); return; }
      cancelJob = enqueueDecode(async () => {
        if (cancelled || !alive.current) return;
        const p = await computePeaks(item.url, item.name);
        if (cancelled || !alive.current) return;
        setPeaks(p);
        setLoaded(true);
      });
    }
    return () => { cancelled = true; cancelJob?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, item.name, item.url, item.kind, item.missing]);

  if (item.kind === 'image' && !item.missing) {
    const animated = /\.(gif|webp|apng)(?:[?#]|$)/i.test(`${item.url || ''} ${item.name || ''}`);
    const wantAnim = animated && imgHover && item.url;
    return (
      <img
        src={wantAnim ? item.url : (item.thumbUrl || item.url)}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        onMouseEnter={() => { if (animated) setImgHover(true); }}
        onMouseLeave={() => { if (imgHover) setImgHover(false); }}
        onError={(e) => {
          const img = e.currentTarget;
          // 静态缩略图坏了才退回原图；悬停播放的原图坏了就还回首帧
          if (item.thumbUrl && img.src !== item.url && !animated) img.src = item.url;
        }}
      />
    );
  }

  if (item.kind === 'video' && !item.missing) {
    return (
      <>
        {poster
          ? <img className="asset-poster" src={poster} alt="" draggable={false} />
          : <span className="asset-thumb-ico" ref={icoRef}><Icon name="video" size={20} /></span>}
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
            <span className="asset-thumb-ico" ref={icoRef}>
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
