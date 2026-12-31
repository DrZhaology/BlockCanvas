// ============================================================================
// BlockCanvas · 项目素材「零复制引用」源注册表（v0.4.7 第 23 批 · 方案 R）
// ----------------------------------------------------------------------------
// 项目素材默认不再复制进项目素材库/缓存：清单里只有「源在哪 + 指纹」。
//   · file       源 = 用户本地文件 → 直接读原路径（永不移动/删除）
//   · html-inline源 = 原 HTML/CSS 文件里的 data: URI → 按 hash 从原文件重新提取
//   · url        源 = http(s) 地址 → 按需下载（内存缓存，不落盘）
//   · global     源 = 全局素材库（data/cache/assets）—— 用户手动添加的
//   · legacy/无记录 → 回落旧行为：data/cache/assets/<name>（老工程内嵌解包 / 普通素材）
//
// 只做内存注册（进程重启后由渲染层在载入工程时重新注册；项目打开 IPC 也会注册一次）。
// 所有读取失败都返回 null/空，由上层显示缺失，不静默替换同名文件。
// ============================================================================
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { net } from 'electron';
import { join } from 'node:path';
import { dataRoot } from './userData';

export interface AssetSourceRecord {
  name: string;
  /** file 源：用户原文件绝对路径（永不移动/删除） */
  originalPath?: string;
  /** html-inline 源：包含该 data: URI 的原 HTML/CSS 文件路径 */
  inlineSourcePath?: string;
  /** url 源：http(s) 地址 */
  sourceUrl?: string;
  /** 来源类型（不传时按字段推断） */
  sourceKind?: 'file' | 'html-inline' | 'url' | 'global' | 'legacy' | 'embedded';
  hash?: string;
  bytes?: number;
  mime?: string;
  label?: string;
  fromHtml?: boolean;
  fromDataUri?: boolean;
}

const registry = new Map<string, AssetSourceRecord>();
/** data: URI 扫描缓存：原文件路径 → { mtimeMs, size, byHash: Map<hash, Buffer> } */
const inlineCache = new Map<string, { mtimeMs: number; size: number; byHash: Map<string, Buffer> }>();
const urlCache = new Map<string, { at: number; buf: Buffer; mime: string }>();
const URL_CACHE_TTL = 60_000;

function globalAssetPath(name: string): string {
  return join(dataRoot(), 'cache', 'assets', String(name || '').replace(/^assets\//, ''));
}

export function sha1Hex(buf: Buffer): string {
  return createHash('sha1').update(buf).digest('hex');
}

/** 从 bc-img://asset/<name> 引用里拆出名字（去 query/hash、解码） */
export function assetNameOfRef(ref: string): string {
  const s = String(ref || '');
  if (!/^bc-img:\/\/asset\//i.test(s)) return '';
  let n = s.replace(/^bc-img:\/\/asset\//i, '');
  const cut = n.search(/[?#]/);
  if (cut >= 0) n = n.slice(0, cut);
  try { n = decodeURIComponent(n); } catch { /* ignore */ }
  return n.trim();
}

function kindOfRecord(rec: AssetSourceRecord): string {
  if (rec.sourceKind) return rec.sourceKind;
  if (rec.inlineSourcePath) return 'html-inline';
  if (rec.originalPath) return 'file';
  if (rec.sourceUrl) return 'url';
  return 'legacy';
}

export function registerAssetSources(list: unknown): void {
  if (!Array.isArray(list)) return;
  for (const raw of list) {
    const e = raw as Partial<AssetSourceRecord>;
    if (!e || typeof e.name !== 'string' || !e.name) continue;
    const name = e.name;
    const next: AssetSourceRecord = { ...(registry.get(name) || {}), ...e, name };
    // 推断来源类型（兼容早期只有字段的条目）
    if (!next.sourceKind) {
      if (next.inlineSourcePath) next.sourceKind = 'html-inline';
      else if (next.originalPath) next.sourceKind = 'file';
      else if (next.sourceUrl && /^https?:/i.test(next.sourceUrl)) next.sourceKind = 'url';
      else if (e.fromDataUri) next.sourceKind = 'embedded';
      else if (e.fromHtml) next.sourceKind = 'file';
    }
    // 全局素材：global cache 里存在同名文件时视为 global（只有手动添加的才会进全局库）
    if (next.sourceKind === 'file' && !next.originalPath) next.sourceKind = 'global';
    registry.set(name, next);
  }
}

export function getAssetSource(name: string): AssetSourceRecord | undefined {
  return registry.get(name);
}

/** 只返回可直接 stat/read 的本地文件路径（file 源 / global 源）；html-inline/url 走 readRegisteredAssetBytes */
export function lookupRegisteredAssetPath(name: string): string | null {
  const rec = registry.get(name);
  if (!rec) return null;
  const kind = kindOfRecord(rec);
  if ((kind === 'file' || kind === 'global' || kind === 'legacy') && rec.originalPath) {
    return existsSync(rec.originalPath) ? rec.originalPath : null;
  }
  if (kind === 'global') {
    const p = globalAssetPath(name);
    return existsSync(p) ? p : null;
  }
  return null;
}

function decodeDataUri(uri: string): { buf: Buffer; mime: string } | null {
  const m = /^data:([^,]*?),(.*)$/is.exec(uri);
  if (!m) return null;
  const meta = m[1] || '';
  const isB64 = /;base64/i.test(meta);
  const mime = (meta.split(';')[0] || 'application/octet-stream').trim().toLowerCase();
  try {
    if (isB64) return { buf: Buffer.from(m[2].replace(/\s+/g, ''), 'base64'), mime };
    const text = decodeURIComponent(m[2]);
    return { buf: Buffer.from(text, 'utf8'), mime };
  } catch { return null; }
}

/** 扫原 HTML/CSS 文本里的所有 data: URI，按 sha1 索引（带 mtime/size 缓存，文件改了会重新扫） */
function inlineIndexFor(filePath: string): Map<string, Buffer> | null {
  try {
    if (!existsSync(filePath)) return null;
    const st = statSync(filePath);
    if (!st.isFile()) return null;
    const hit = inlineCache.get(filePath);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.byHash;
    const text = readFileSync(filePath, 'utf8');
    const byHash = new Map<string, Buffer>();
    // 宽松匹配：mime + 可选参数 + 可选 ;base64 + 逗号后的数据。base64 不含引号/括号/空白；
    // 非 base64 也可能带 % 编码，同样以引号/括号/空白收尾。
    const re = /data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?((?:;[a-z0-9-]+=[^;,]+)*)?(;base64)?,([^"')\s<>]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const uri = m[0];
      const d = decodeDataUri(uri);
      if (!d) continue;
      byHash.set(sha1Hex(d.buf), d.buf);
    }
    inlineCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, byHash });
    return byHash;
  } catch { return null; }
}

function hashOfName(name: string): string {
  const base = String(name || '').split('/').pop() || '';
  return base.split('.')[0] || '';
}

/**
 * 读取注册素材的实际字节。
 *   · file/global → 本地文件
 *   · html-inline → 从原 HTML/CSS 文件里按 hash 提取 data: URI
 *   · url → 按需下载（内存缓存）
 * 失败/缺失返回 null（绝不悄悄换成同名其它文件）。
 */
export async function readRegisteredAssetBytes(name: string): Promise<{ buf: Buffer; mime: string } | null> {
  const rec = registry.get(name);
  if (!rec) return null;
  const kind = kindOfRecord(rec);
  if ((kind === 'file' || kind === 'global' || kind === 'legacy') && rec.originalPath) {
    try {
      if (!existsSync(rec.originalPath)) return null;
      return { buf: readFileSync(rec.originalPath), mime: rec.mime || '' };
    } catch { return null; }
  }
  if (kind === 'html-inline') {
    if (!rec.inlineSourcePath) return null;
    const map = inlineIndexFor(rec.inlineSourcePath);
    if (!map) return null;
    const hash = rec.hash || hashOfName(name);
    const buf = map.get(hash);
    if (!buf) return null;
    return { buf, mime: rec.mime || '' };
  }
  if (kind === 'url' && rec.sourceUrl && /^https?:/i.test(rec.sourceUrl)) {
    const hit = urlCache.get(rec.sourceUrl);
    if (hit && Date.now() - hit.at < URL_CACHE_TTL) return { buf: hit.buf, mime: hit.mime };
    try {
      const res = await net.fetch(rec.sourceUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 BlockCanvas HTML Import', 'Accept': '*/*' },
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      const mime = (res.headers.get('content-type') || rec.mime || '').split(';')[0].trim();
      urlCache.set(rec.sourceUrl, { at: Date.now(), buf, mime });
      return { buf, mime };
    } catch { return null; }
  }
  if (kind === 'global') {
    const p = globalAssetPath(name);
    try { if (existsSync(p)) return { buf: readFileSync(p), mime: rec.mime || '' }; } catch { /* ignore */ }
  }
  return null;
}

/** 读取任意 bc-img://asset/<name> 的字节（先注册源，再回落全局缓存/老容器解包目录） */
export async function readAssetBytesByName(name: string): Promise<{ buf: Buffer; mime: string } | null> {
  const reg = await readRegisteredAssetBytes(name);
  if (reg) return reg;
  const p = globalAssetPath(name);
  try {
    if (existsSync(p)) return { buf: readFileSync(p), mime: '' };
  } catch { /* ignore */ }
  return null;
}

/** 给 siteWriter 用：该引用是否能解析为可复制的源（路径或字节） */
export async function readAssetBytesForRef(ref: string): Promise<{ buf: Buffer; mime: string } | null> {
  const name = assetNameOfRef(ref);
  if (!name) return null;
  return readAssetBytesByName(name);
}

const REG_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', json: 'application/json', css: 'text/css', js: 'text/javascript'
};

/** 给协议层用：把注册源（html-inline / url 等无本地文件的）读成带 Range 的 Response；不需要时返回 null */
export async function registeredAssetResponse(name: string, request: Request): Promise<Response | null> {
  const reg = await readAssetBytesByName(name);
  if (!reg || !reg.buf) return null;
  const ext = (name.split('.').pop() || '').toLowerCase();
  const mime = reg.mime || REG_MIME[ext] || 'application/octet-stream';
  const cors: Record<string, string> = {
    'Content-Type': mime, 'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store'
  };
  const total = reg.buf.length;
  const range = request.headers.get('Range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : total - 1;
    if (!Number.isFinite(start) || start < 0) start = 0;
    if (!Number.isFinite(end) || end >= total) end = total - 1;
    if (start > end) return new Response(null, { status: 416, headers: { ...cors, 'Content-Range': `bytes */${total}` } });
    const part = reg.buf.subarray(start, end + 1);
    return new Response(part as any, { status: 206, headers: { ...cors, 'Content-Length': String(part.length), 'Content-Range': `bytes ${start}-${end}/${total}` } });
  }
  return new Response(reg.buf as any, { status: 200, headers: { ...cors, 'Content-Length': String(total) } });
}
