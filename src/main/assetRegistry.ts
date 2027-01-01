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
import { existsSync, readFileSync, readdirSync, statSync, watch, type Dirent, type FSWatcher } from 'node:fs';
import { createHash } from 'node:crypto';
import { net } from 'electron';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { dataRoot } from './userData';
import { readAsset } from './projectFile';
import { resolveGlobalAssetPath } from './globalAssets';

export interface AssetSourceRecord {
  name: string;
  /** file 源：用户原文件绝对路径（永不移动/删除） */
  originalPath?: string;
  /** html-inline 源：包含该 data: URI 的原 HTML/CSS 文件路径 */
  inlineSourcePath?: string;
  /** url 源：http(s) 地址 */
  sourceUrl?: string;
  /** 来源类型（不传时按字段推断） */
  sourceKind?: 'file' | 'html-inline' | 'url' | 'global' | 'legacy' | 'embedded' | 'frozen';
  hash?: string;
  bytes?: number;
  mime?: string;
  label?: string;
  fromHtml?: boolean;
  fromDataUri?: boolean;
  /** v0.4.7 第 23 批（收尾）：用户显式冻结到工程（字节写进 .bcproj，不再依赖源文件） */
  frozen?: boolean;
  /** 工程上下文（不写进场景，打开工程时由主进程补上，用于自愈搜索） */
  projectDir?: string;
  exportDir?: string;
  projectPath?: string;
  /** 源缺失后自动找回的路径；recoveredFrom=export 表示来自上次导出副本 */
  resolvedPath?: string;
  recoveredFrom?: 'search' | 'export';
  attemptedHealAt?: number;
}

const registry = new Map<string, AssetSourceRecord>();
/** data: URI 扫描缓存：原文件路径 → { mtimeMs, size, byHash: Map<hash, Buffer> } */
const inlineCache = new Map<string, { mtimeMs: number; size: number; byHash: Map<string, Buffer> }>();
const urlCache = new Map<string, { at: number; buf: Buffer; mime: string }>();
const URL_CACHE_TTL = 60_000;
/** v0.4.7 第 23 批收尾：源文件所在目录的 fs.watch（同目录重命名/移动时实时触发重连） */
const dirWatchers = new Map<string, FSWatcher>();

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

export function registerAssetSources(list: unknown, ctx?: { projectDir?: string; exportDir?: string; projectPath?: string }): void {
  if (!Array.isArray(list)) return;
  for (const raw of list) {
    const e = raw as Partial<AssetSourceRecord>;
    if (!e || typeof e.name !== 'string' || !e.name) continue;
    const name = e.name;
    const prev = registry.get(name) as AssetSourceRecord | undefined;
    const next: AssetSourceRecord = {
      ...prev, ...e, name,
      projectDir: e.projectDir || ctx?.projectDir || prev?.projectDir,
      exportDir: e.exportDir || ctx?.exportDir || prev?.exportDir,
      projectPath: e.projectPath || ctx?.projectPath || prev?.projectPath
    };
    // 只有已经知道工程路径（打开工程 / 保存后）才切成 frozen；渲染层同步场景时没有 projectPath，
    // 不能把仍在读源文件的记录改成 frozen（否则保存前读不到源，冻结会丢图）。
    if (e.frozen && next.projectPath) next.sourceKind = 'frozen';
    // 源文件现在存在了 → 清掉之前在会话里找回的临时路径
    if (next.originalPath && existsSync(next.originalPath)) {
      delete next.resolvedPath;
      delete next.recoveredFrom;
    }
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
    // 给源文件所在目录挂一个轻量 watcher（只监听同目录重命名）；真正找回仍走 hash 校验
    try {
      if (next.originalPath) armDirWatch(dirname(next.originalPath));
      if (next.inlineSourcePath) armDirWatch(dirname(next.inlineSourcePath));
      if (next.resolvedPath) armDirWatch(dirname(next.resolvedPath));
    } catch { /* ignore */ }
  }
}

function armDirWatch(dir: string): void {
  if (!dir || dirWatchers.has(dir)) return;
  try {
    const w = watch(dir, { persistent: false }, () => {
      // rename 事件里文件可能还没完全落位：稍等一拍再对相关素材做 hash 校验
      setTimeout(() => {
        for (const [nm, rec] of registry) {
          const orig = rec.originalPath || rec.inlineSourcePath || '';
          if (!orig || dirname(orig) !== dir) continue;
          if (existsSync(orig)) continue;
          delete rec.resolvedPath;
          delete rec.recoveredFrom;
          rec.attemptedHealAt = 0;
          tryHealSource(nm);
        }
      }, 160);
    });
    w.on('error', () => { try { w.close(); } catch { /* ignore */ } dirWatchers.delete(dir); });
    dirWatchers.set(dir, w);
  } catch { /* ignore */ }
}

export function getAssetSource(name: string): AssetSourceRecord | undefined {
  return registry.get(name);
}

/** 只返回可直接 stat/read 的本地文件路径（file 源 / global 源）；html-inline/url 走 readRegisteredAssetBytes */
export function lookupRegisteredAssetPath(name: string): string | null {
  const rec = registry.get(name);
  if (!rec) return null;
  const kind = kindOfRecord(rec);
  if (kind === 'file' || kind === 'global' || kind === 'legacy') {
    if (rec.originalPath && existsSync(rec.originalPath)) return rec.originalPath;
    if (rec.resolvedPath && existsSync(rec.resolvedPath)) return rec.resolvedPath;
    if (kind === 'global') {
      const g = resolveGlobalAssetPath(name);
      if (g) return g;
      const p = globalAssetPath(name);
      return existsSync(p) ? p : null;
    }
    if (tryHealSource(name)) return rec.resolvedPath && existsSync(rec.resolvedPath) ? rec.resolvedPath : null;
    if (kind === 'legacy') {
      const p = globalAssetPath(name);
      return existsSync(p) ? p : null;
    }
  }
  return null;
}

function isUnder(child: string, root: string): boolean {
  if (!child || !root) return false;
  try {
    const rel = relative(root, child);
    return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
  } catch { return false; }
}

function collectFiles(root: string, maxDepth: number, limit: number, out: string[]): void {
  const walk = (dir: string, depth: number): void => {
    if (out.length >= limit || depth > maxDepth) return;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const f of entries) {
      if (out.length >= limit) return;
      const nm = String(f.name);
      if (nm === 'node_modules' || nm === '.git' || nm.startsWith('.')) continue;
      const full = join(dir, nm);
      if (f.isDirectory()) walk(full, depth + 1);
      else if (f.isFile()) out.push(full);
    }
  };
  try { if (existsSync(root) && statSync(root).isDirectory()) walk(root, 0); } catch { /* 忽略 */ }
}

/**
 * 源文件缺失后的自动搜索重连（v0.4.7 第 23 批收尾）：
 *   ① 原文件所在目录（含子目录，限深）② 工程目录 ③ 上次导出目录。
 * 只接受内容 hash 完全一致的候选；不按同名文件直接顶替（内容不同一律不认）。
 * 找回后记 resolvedPath；若候选位于导出目录，标 recoveredFrom='export' 供清理前保护。
 */
function tryHealSource(name: string): boolean {
  const rec = registry.get(name);
  if (!rec) return false;
  const kind = kindOfRecord(rec);
  if (kind === 'frozen' || kind === 'global' || kind === 'url' || kind === 'embedded') return false;
  if (rec.resolvedPath && existsSync(rec.resolvedPath)) return true;
  // 之前找回的路径又失效了（源/导出副本被删）→ 清掉旧结果并允许立刻重新搜索
  if (rec.resolvedPath && !existsSync(rec.resolvedPath)) {
    delete rec.resolvedPath; delete rec.recoveredFrom;
    rec.attemptedHealAt = 0; // 上一次找回的路径刚失效 → 不受 1.5s 节流限制，立即重新找
  }
  const now = Date.now();
  if (rec.attemptedHealAt && now - rec.attemptedHealAt < 1500) return false;
  rec.attemptedHealAt = now;
  const want = String(rec.hash || hashOfName(name));
  if (!want) return false;
  const roots: string[] = [];
  if (rec.originalPath) roots.push(dirname(rec.originalPath));
  if (rec.inlineSourcePath) roots.push(dirname(rec.inlineSourcePath));
  if (rec.projectDir) roots.push(rec.projectDir);
  if (rec.exportDir) roots.push(rec.exportDir);
  const seen = new Set<string>();
  for (const root of roots) {
    if (!root || seen.has(root)) continue;
    seen.add(root);
    const files: string[] = [];
    const isExportRoot = Boolean(rec.exportDir && root === rec.exportDir);
    collectFiles(root, isExportRoot ? 4 : 3, 1400, files);
    for (const f of files) {
      try {
        let hit = false;
        if (kind === 'html-inline') {
          if (/\.(?:html?|css)$/i.test(f)) {
            const idx = inlineIndexFor(f);
            if (idx && idx.has(want)) hit = true;
          }
          if (!hit && isExportRoot) {
            // 导出目录里已经落成真实文件
            const buf = readFileSync(f);
            if (sha1Hex(buf).startsWith(want)) hit = true;
          }
        } else {
          if (rec.bytes && statSync(f).size !== rec.bytes) continue;
          const buf = readFileSync(f);
          if (sha1Hex(buf).startsWith(want)) hit = true;
        }
        if (!hit) continue;
        rec.resolvedPath = f;
        rec.recoveredFrom = rec.exportDir && isUnder(f, rec.exportDir) ? 'export' : 'search';
        // 缺失后被重新找到的全局项目素材，也把全局记录更新到新路径（界面上的全局卡片随之复活）
        if (rec.sourceKind === 'global') {
          try { /* 全局注册表由 resolveGlobal 处理，项目引用不需要改它 */ } catch { /* ignore */ }
        }
        return true;
      } catch { /* 单个文件读失败继续找 */ }
    }
  }
  return false;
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
  if (kind === 'frozen') {
    if (rec.projectPath) {
      try {
        const buf = readAsset(rec.projectPath, `assets/${name}`);
        if (buf) return { buf, mime: rec.mime || '' };
      } catch { /* 回落到源文件 */ }
    }
    const fallback = rec.originalPath && existsSync(rec.originalPath) ? rec.originalPath
      : (rec.resolvedPath && existsSync(rec.resolvedPath) ? rec.resolvedPath : '');
    if (fallback) { try { return { buf: readFileSync(fallback), mime: rec.mime || '' }; } catch { /* ignore */ } }
    return null;
  }
  if (kind === 'file' || kind === 'global' || kind === 'legacy') {
    let local = rec.originalPath && existsSync(rec.originalPath) ? rec.originalPath : '';
    if (!local && rec.resolvedPath && existsSync(rec.resolvedPath)) local = rec.resolvedPath;
    if (!local && kind === 'global') local = resolveGlobalAssetPath(name) || (existsSync(globalAssetPath(name)) ? globalAssetPath(name) : '');
    if (!local && (kind === 'file' || kind === 'legacy')) {
      if (tryHealSource(name) && rec.resolvedPath) local = rec.resolvedPath;
    }
    if (!local && kind === 'legacy') {
      const p = globalAssetPath(name);
      if (existsSync(p)) local = p;
    }
    if (!local) {
      // 源文件彻底不在了：如果工程里曾经「冻结」过这份素材，直接读 .bcproj 里的那份字节
      if (rec.projectPath) {
        try {
          const z = readAsset(rec.projectPath, `assets/${name}`);
          if (z) return { buf: z, mime: rec.mime || '' };
        } catch { /* ignore */ }
      }
      return null;
    }
    try { return { buf: readFileSync(local), mime: rec.mime || '' }; } catch { return null; }
  }
  if (kind === 'html-inline') {
    const hash = rec.hash || hashOfName(name);
    let map = rec.inlineSourcePath ? inlineIndexFor(rec.inlineSourcePath) : null;
    let buf = map?.get(hash) || null;
    if (!buf && rec.resolvedPath) {
      try { const raw = readFileSync(rec.resolvedPath); if (sha1Hex(raw).startsWith(hash)) buf = raw; } catch { /* 继续找 */ }
    }
    if (!buf && tryHealSource(name)) {
      if (rec.resolvedPath) {
        const m2 = inlineIndexFor(rec.resolvedPath);
        buf = m2?.get(hash) || null;
        if (!buf) { try { const raw = readFileSync(rec.resolvedPath); if (sha1Hex(raw).startsWith(hash)) buf = raw; } catch { /* ignore */ } }
      }
    }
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
  return null;
}

/** 读取任意 bc-img://asset/<name> 的字节（先注册源，再回落全局缓存/老容器解包目录） */
export async function readAssetBytesByName(name: string): Promise<{ buf: Buffer; mime: string } | null> {
  const reg = await readRegisteredAssetBytes(name);
  if (reg) return reg;
  // 全局素材（零复制）：全局注册表的源文件
  const g = resolveGlobalAssetPath(name);
  if (g) {
    try { return { buf: readFileSync(g), mime: '' }; } catch { /* 回落旧缓存 */ }
  }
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

/**
 * 给素材面板用的来源状态（v0.4.7 第 23 批收尾）：
 * ok / 缺失 / 是否已从导出副本或自动搜索找回。会顺手触发一次自动搜索（缺源时）。
 */
export function assetSourceStatus(name: string): {
  name: string; ok: boolean; sourceKind?: string; resolvedPath?: string;
  recoveredFrom?: 'search' | 'export'; missing?: boolean; frozen?: boolean;
} {
  const rec = registry.get(name);
  if (rec) {
    const kind = kindOfRecord(rec);
    if (kind === 'frozen') {
      const ok = Boolean(rec.projectPath && readAsset(rec.projectPath, `assets/${name}`));
      return { name, ok, sourceKind: 'frozen', frozen: true, missing: !ok, resolvedPath: rec.projectPath ? `${rec.projectPath}#assets/${name}` : undefined };
    }
    if (kind === 'url') {
      return { name, ok: true, sourceKind: 'url', resolvedPath: rec.sourceUrl };
    }
    if (kind === 'html-inline') {
      const hash = rec.hash || hashOfName(name);
      let ok = false;
      try {
        const map = rec.inlineSourcePath ? inlineIndexFor(rec.inlineSourcePath) : null;
        ok = Boolean(map?.get(hash));
        if (!ok && rec.resolvedPath) {
          const m2 = inlineIndexFor(rec.resolvedPath);
          ok = Boolean(m2?.get(hash));
          if (!ok) ok = sha1Hex(readFileSync(rec.resolvedPath)).startsWith(hash);
        }
        if (!ok) ok = tryHealSource(name);
      } catch { /* 读不到就是缺失 */ }
      return { name, ok, sourceKind: 'html-inline', missing: !ok, resolvedPath: rec.resolvedPath || rec.inlineSourcePath, recoveredFrom: rec.recoveredFrom };
    }
    const local = lookupRegisteredAssetPath(name) || (kind === 'global' ? resolveGlobalAssetPath(name) : null);
    let ok = Boolean(local);
    if (!ok && rec.projectPath) {
      try { ok = Boolean(readAsset(rec.projectPath, `assets/${name}`)); } catch { /* ignore */ }
    }
    return {
      name, ok, sourceKind: kind, missing: !ok,
      resolvedPath: rec.resolvedPath || local || undefined, recoveredFrom: rec.recoveredFrom
    };
  }
  const g = resolveGlobalAssetPath(name);
  if (g) return { name, ok: true, sourceKind: 'global', resolvedPath: g };
  const cache = globalAssetPath(name);
  if (existsSync(cache)) return { name, ok: true, sourceKind: 'legacy', resolvedPath: cache };
  return { name, ok: false, missing: true };
}

/**
 * 清理旧导出目录前的保护（v0.4.7 第 23 批收尾）：
 * 若某个已注册的项目素材「原源已缺失，唯一找回的位置就在这个导出目录里」，
 * 删掉这个目录就会丢掉最后一份 —— 返回这些素材名，让清理动作先停下。
 */
export function assetsOnlyKeptInDir(dir: string): string[] {
  const out: string[] = [];
  if (!dir) return out;
  for (const [name, rec] of registry) {
    const kind = kindOfRecord(rec);
    if (kind !== 'file' && kind !== 'html-inline' && kind !== 'legacy') continue;
    const orig = rec.originalPath || rec.inlineSourcePath || '';
    if (orig && existsSync(orig)) continue;
    if (rec.resolvedPath && existsSync(rec.resolvedPath) && isUnder(rec.resolvedPath, dir)) {
      out.push(name);
    }
  }
  return out;
}
