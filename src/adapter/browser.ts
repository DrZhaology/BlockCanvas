// BlockCanvas · 浏览器适配层（R6-12）
//
// 目标：让同一份渲染层在浏览器里跑起来。渲染层是纯 Web 应用（0 个文件 import node/electron），
// 所有系统能力都走 `window.bc.*` —— 所以"换宿主"= 换这一层实现。
//
// 存储选型（为什么是这三样）：
//   · **IndexedDB** 存结构化数据：工程、配置、会话、备份。容量大、支持事务、
//     浏览器原生、file:// 下也能用（对比 localStorage 的 5MB 限制）。
//   · **OPFS** 存大文件（素材原图/视频）。它比 IndexedDB 的 Blob 更适合大二进制，
//     且能拿到 File 句柄直接喂给 <img>/<video> 的 URL.createObjectURL。
//   · **<input type=file> + <a download>** 做导入/导出 —— 这是绕过 file:// 限制的正道。
//
// 三类能力的处理方式（这部分决定了"网页版能不能用"）：
//   ① 完全能实现   → 真实现（工程 CRUD、素材库、配置、会话、备份）
//   ② 换个形态实现 → 用浏览器等价物（导出 = 下载文件而不是写磁盘；预览 = 新标签页）
//   ③ 做不到       → 返回 `unavailable(...)`，界面显示"网页版不可用"
//                     **绝不静默失败**（点了没反应是最糟的体验）
import { zipCreateStore, zipListBrowser } from './zipBrowser';
import { unavailable } from './types';
import {
  BACKUP_EXT, M_MANIFEST, D_PROJECTS, D_ASSETS, F_APP_CONFIG, F_PREFERENCES,
  F_SESSION,
  backupFileName, buildManifest, parseManifest, planImport, safeName as safeEntryName, snapshotPath,
  importFileName, unknownSectionsOf, emptyImportResult,
  type BackupManifest, type BackupProjectEntry, type BackupSnapshotEntry, type BackupAssetEntry,
  type BackupSessionEntry, type BackupImportResult, type ImportMode
} from '@shared/backup';
// v0.4.7 第 18 批：网站结构（导出 zip 里的目录结构跟着它走）
import { normalizeRelPath, normalizeDirPath, type SiteFile } from '@shared/siteMap';

const DB_NAME = 'blockcanvas';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_KV = 'kv';
const STORE_ASSETS = 'assets';

let dbPromise: Promise<IDBDatabase> | null = null;

/**
 * 已选好但还没导入的整站备份（v0.4.7 第 7 批）。
 *
 * 桌面端把整包字节留在主进程内存里、只给渲染层一个 token；网页端没有主进程，
 * 就放在这个模块变量里 —— 形状与桌面端一致（token + 条目 + 清单），
 * 渲染层的 BackupPanel 两边跑同一份代码。
 */
let pendingBackup: {
  token: string;
  entries: { name: string; data: Uint8Array }[];
  manifest: BackupManifest;
  fileName: string;
  bytes: number;
} | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'fileName' });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'name' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idb<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const s = tx.objectStore(store);
    let result: T;
    const req = fn(s);
    if (req && 'onsuccess' in req) {
      req.onsuccess = () => { result = req.result as T; };
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const kvGet = <T,>(key: string) => idb<T | undefined>(STORE_KV, 'readonly', (s) => s.get(key));
const kvSet = (key: string, val: unknown) => idb<void>(STORE_KV, 'readwrite', (s) => { s.put(val, key); });
const kvDel = (key: string) => idb<void>(STORE_KV, 'readwrite', (s) => { s.delete(key); });

// ── 下载 / 选择文件：浏览器版的"文件系统" ─────────────────────────────────
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 立刻 revoke 会让某些浏览器的下载中断，延后一点
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function pickFiles(accept?: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    let settled = false;
    const done = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      window.removeEventListener('focus', onFocus);
      resolve(files);
    };
    // 用户点"取消"时不会触发 change —— 靠窗口重新获得焦点来判断
    const onFocus = () => window.setTimeout(() => done([]), 400);
    input.onchange = () => done(Array.from(input.files ?? []));
    document.body.appendChild(input);
    window.addEventListener('focus', onFocus, { once: true });
    input.click();
  });
}

function safeName(name: string, fallback = 'project'): string {
  const base = String(name ?? '').trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').slice(0, 60);
  return base || fallback;
}

// ============================================================================
// 素材（v0.4.7 第 8 批）：与桌面端的容器内引用完全同构
// ----------------------------------------------------------------------------
// 桌面端：选定图片 → 内容 sha1 → `bc-img://asset/<hash>.<ext>` 写进场景，字节进 .bcproj。
// 网页端以前是 `URL.createObjectURL()` 的 blob: 地址直接写进场景 —— 页面一重载就报废，
// 导出的备份里也没有它（用户反馈的「导入之后动态壁纸就不行了」就是这条链断在两头：
// 场景里存了会过期的 blob:，容器里的 assets/ 又没被读进来）。
//
// 现在网页端也存**容器内引用**，素材字节放 IndexedDB 的 assets store；
// 渲染时用 assetSrc() 临时换成 objectURL（见 renderer/lib/webAssets.ts）。
// ============================================================================
/** 容器内引用前缀 —— 必须与桌面端 src/main/assets.ts 的 ASSET_PREFIX 一字不差 */
const ASSET_PREFIX = 'bc-img://asset/';

/** 名字 → objectURL 的缓存。只存字符串，Blob 本体由 IndexedDB 记录持有（不长期引用） */
const webAssetUrls = new Map<string, string>();

function extOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(String(name ?? ''));
  return (m?.[1] ?? 'bin').toLowerCase();
}

function mimeOfAssetName(name: string): string {
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
    avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    m4v: 'video/mp4', ogv: 'video/ogg', ogg: 'audio/ogg', mp3: 'audio/mpeg',
    wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/opus'
  };
  return map[extOf(name)] ?? 'application/octet-stream';
}

function kindOfAssetName(name: string): 'image' | 'video' | 'audio' | 'other' {
  const ext = extOf(name);
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'ogv', 'ogg', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'flac', 'm4a', 'aac', 'opus'].includes(ext)) return 'audio';
  return 'other';
}

/** 纯 JS SHA-1（hex）：crypto.subtle 在非安全上下文（http:// 部署）里不存在，不能让"插图片"直接失败 */
function sha1Fallback(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const total = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(total - 4, bitLen >>> 0, false);

  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 80; i += 1) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = ((x << 1) | (x >>> 31)) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i += 1) {
      let f = 0, k = 0;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const t = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = ((b << 30) | (b >>> 2)) >>> 0; b = a; a = t;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  return [h0, h1, h2, h3, h4].map((v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * 内容哈希 → 素材名。
 * 取前 16 位 + 原扩展名（小写），与桌面端 src/main/assets.ts 的命名规则**完全相同** ——
 * 这样同一份素材在两端走同一个名字，备份互导时不会变成"两个文件"。
 */
async function assetNameForBytes(bytes: Uint8Array, originalName: string): Promise<string> {
  let hex = '';
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const digest = await subtle.digest('SHA-1', bytes as unknown as BufferSource);
      hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* 非安全上下文 / 算法被禁用 → 下面的纯 JS 兜底 */
  }
  if (!hex) hex = sha1Fallback(bytes);
  return `${hex.slice(0, 16)}.${extOf(originalName)}`;
}

/** 写进素材库（同名 = 同内容 → 直接跳过，天然去重） */
async function putAssetBytes(name: string, bytes: Uint8Array, originalName?: string): Promise<boolean> {
  const exists = await idb<unknown>(STORE_ASSETS, 'readonly', (s) => s.get(name));
  if (exists) return false;
  await idb(STORE_ASSETS, 'readwrite', (s) => {
    s.put({
      name,
      blob: new Blob([bytes as unknown as BlobPart], { type: mimeOfAssetName(name) }),
      bytes: bytes.length,
      mtime: new Date().toISOString(),
      kind: kindOfAssetName(name),
      // v0.4.7 第 15 批：磁盘键必须是内容哈希（去重 + 引用稳定），
      // 用户真正想看的是原始文件名，所以它只能另存一个字段。
      originalName: String(originalName ?? '').trim() || undefined
    });
  });
  return true;
}

/** 类型的给人看的说法（没有原始文件名时就靠它编号） */
const KIND_CN: Record<string, string> = { image: '图片', video: '视频', audio: '音频', other: '文件' };

/** 磁盘名是不是内容哈希（`<16位hex>.<ext>` / `<16位hex>-c85.jpg`）—— 是的话不能给人看 */
function looksHashedName(name: string): boolean {
  return /^[0-9a-f]{16}(\.[a-z0-9]+)?$/i.test(name) || /^[0-9a-f]{16}-c\d+\.[a-z0-9]+$/i.test(name);
}

/**
 * v0.4.7 第 15 批：给一批素材算显示名 —— 与桌面端 `src/main/assets.ts` 的 `withDisplayNames`
 * **同一口径**（同名不同内容按时间排序，第 2 个起加「 (2)」），否则同一个库在两端看起来不一样。
 *
 * 第 16 批补：没有原始文件名的历史素材**不再回落到哈希**（用户："不要直接透露出来"），
 * 改成按类型编号「图片 3」「视频 2」；磁盘名本身就是人话的（老版本直接拿文件名当键）照旧。
 */
function withDisplayNames<T extends { name: string; originalName?: string; mtime: string }>(rows: T[]): Map<string, string> {
  const base = new Map<string, string>();
  const unnamed: string[] = [];
  for (const r of rows) {
    const orig = String(r.originalName ?? '').trim();
    if (orig) { base.set(r.name, orig); continue; }
    if (looksHashedName(r.name)) { unnamed.push(r.name); continue; }
    base.set(r.name, r.name);
  }
  const timeOf = new Map(rows.map((r) => [r.name, r.mtime] as [string, string]));
  unnamed.sort((a, b) => {
    const ta = timeOf.get(a) ?? '';
    const tb = timeOf.get(b) ?? '';
    if (ta !== tb) return ta.localeCompare(tb);
    return a.localeCompare(b);
  });
  const counters = new Map<string, number>();
  for (const n of unnamed) {
    const kind = kindOfAssetName(n);
    const i = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, i);
    base.set(n, `${KIND_CN[kind] ?? '素材'} ${i}`);
  }
  const groups = new Map<string, string[]>();
  for (const r of rows) {
    const k = base.get(r.name)!.toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r.name);
  }
  const out = new Map<string, string>();
  for (const r of rows) out.set(r.name, base.get(r.name)!);
  for (const list of groups.values()) {
    if (list.length <= 1) continue;
    list.sort((a, b) => {
      const ta = timeOf.get(a) ?? '';
      const tb = timeOf.get(b) ?? '';
      if (ta !== tb) return ta.localeCompare(tb);
      return a.localeCompare(b);
    });
    list.forEach((n, i) => { if (i > 0) out.set(n, `${base.get(n)!} (${i + 1})`); });
  }
  return out;
}

/** 用户选的文件 → 存库 + 返回容器内引用（blob URL 在这里彻底消失） */
async function storePickedFile(f: File): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  const name = await assetNameForBytes(bytes, f.name);
  await putAssetBytes(name, bytes, f.name);
  return `${ASSET_PREFIX}${name}`;
}

/** `bc-img://asset/<name>` → objectURL（库里没有返回空串，界面据此不挂 src） */
async function assetObjectUrl(ref: string): Promise<string> {
  const raw = String(ref ?? '');
  if (!/^bc-img:\/\/asset\//i.test(raw)) return raw;
  let name = raw.slice(ASSET_PREFIX.length);
  const cut = name.search(/[?#]/);
  if (cut >= 0) name = name.slice(0, cut);
  try { name = decodeURIComponent(name); } catch { /* 忽略 */ }
  if (!name || name.startsWith('/') || name.includes('..')) return '';
  const hit = webAssetUrls.get(name);
  if (hit) return hit;
  const rec = await idb<{ blob?: Blob } | undefined>(STORE_ASSETS, 'readonly', (s) => s.get(name));
  if (!rec?.blob) return '';
  const url = URL.createObjectURL(rec.blob);
  // 缓存**只存 URL 字符串**：Blob 本体留在 IndexedDB 记录里，这里不再长期引用（省内存）
  webAssetUrls.set(name, url);
  return url;
}

/**
 * 把工程容器里的 `assets/*` 解进网页端素材库（键 = 容器内文件名）。
 * 桌面端打开 .bcproj 时是把它们解到 data/cache/assets，网页端等价于写 assets store。
 */
async function importContainerAssets(entries: { name: string; data: Uint8Array }[]): Promise<number> {
  let n = 0;
  for (const e of entries) {
    if (!e.name.startsWith('assets/')) continue;
    const name = e.name.slice('assets/'.length).trim();
    // 目录条目、子目录、越界名字一律不要
    if (!name || name.endsWith('/') || name.includes('/') || name.includes('..')) continue;
    try {
      if (await putAssetBytes(name, e.data)) n += 1;
    } catch { /* 单个素材坏了不该让整个工程打不开 */ }
  }
  return n;
}

/** 从 HTML 里抽出全部容器内素材名（导出网站时要把它们一起塞进 zip） */
function assetNamesInHtml(html: string): string[] {
  const out = new Set<string>();
  for (const m of String(html ?? '').matchAll(/bc-img:\/\/asset\/([^"')\s]+)/g)) {
    let name = m[1];
    const cut = name.search(/[?#]/);
    if (cut >= 0) name = name.slice(0, cut);
    try { name = decodeURIComponent(name); } catch { /* 忽略 */ }
    if (name && !name.includes('..') && !name.includes('/')) out.add(name);
  }
  return [...out];
}

/** 浏览器没有 Buffer：分块转 base64（预览页要把素材内嵌成 data: URI） */
function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * 把备份里的会话并进网页端 IndexedDB（v0.4.7 第 21 批）。
 *
 * 两种来源都要吃：
 *   · 网页端自己导出的：`session.json` 里直接带 scene；
 *   · 桌面端导出的：`session.json` 是轻量索引，真正的场景在 `session/<tabId>.bcproj`
 *     草稿里（就是普通工程容器，解出 scene.json 即可）。
 * 合并策略：只补没有的（按 filePath / 名字去重），绝不丢掉当前开着的标签。
 */
async function restoreWebSession(
  sess: BackupSessionEntry,
  decode: (name: string) => Uint8Array | null
): Promise<number> {
  const raw = sess.index ? decode(sess.index.path) : null;
  let incoming: { activeTabId?: string | null; tabs?: Record<string, unknown>[] } | null = null;
  if (raw) {
    try { incoming = JSON.parse(new TextDecoder().decode(raw)); } catch { incoming = null; }
  }
  const draftByTab = new Map(sess.drafts.map((d) => [d.tabId, d]));
  const tabs: { id: string; name: string; isDirty: boolean; scene: unknown; history: unknown }[] = [];
  // 桌面端会话里"已保存的标签"没有草稿，靠 filePath 指回工程文件（.bcproj）；
  // 网页端这边这些工程刚被导入成 projects store 里的记录，按文件名（去扩展名）对上即可。
  const savedProjects = (await idb<StoredProject[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll())) ?? [];
  const projectByName = new Map<string, StoredProject>();
  for (const p of savedProjects) {
    const base = String(p.fileName || '').replace(/\.(bcproj|json)$/i, '').toLowerCase();
    if (base) projectByName.set(base, p);
  }
  for (const t of incoming?.tabs ?? []) {
    if (!t || typeof t.id !== 'string') continue;
    let scene: unknown = t.scene && typeof t.scene === 'object' ? t.scene : null;
    if (!scene) {
      const d = draftByTab.get(t.id);
      if (d) {
        const buf = decode(d.path);
        if (buf) {
          try {
            const inner = await zipListBrowser(buf);
            const sc = inner.find((x) => x.name === 'scene.json');
            if (sc) scene = JSON.parse(new TextDecoder().decode(sc.data));
          } catch { /* 草稿坏了就跳过这个标签 */ }
        }
      }
    }
    if (!scene && typeof t.filePath === 'string' && t.filePath) {
      const base = t.filePath.replace(/^.*[\\/]/, '').replace(/\.(bcproj|json)$/i, '').toLowerCase();
      const rec = projectByName.get(base);
      if (rec) {
        scene = rec.scene;
        if (!t.name && rec.name) t.name = rec.name;
      }
    }
    if (!scene) continue;
    tabs.push({
      id: String(t.id),
      name: String(t.name ?? '未命名网页'),
      isDirty: Boolean(t.isDirty),
      scene,
      history: t.history ?? null
    });
  }
  if (tabs.length === 0) return 0;

  const cur = (await kvGet<{ activeTabId?: string | null; tabs?: Record<string, unknown>[] }>('session')) ?? {};
  const curTabs = Array.isArray(cur.tabs) ? cur.tabs : [];
  const keyOf = (t: Record<string, unknown>) =>
    (t.filePath ? String(t.filePath).toLowerCase() : `name:${String(t.name ?? '').toLowerCase()}`);
  const seen = new Set(curTabs.map(keyOf));
  const merged = [...curTabs];
  for (const t of tabs) {
    const k = keyOf(t as unknown as Record<string, unknown>);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push({ ...t, filePath: null, id: `${t.id}-imp` });
  }
  await kvSet('session', {
    activeTabId: cur.activeTabId ?? (merged[0] as { id?: string })?.id ?? null,
    tabs: merged
  });
  return tabs.length;
}

/**
 * 预览用的自包含 HTML：把 `bc-img://asset/...` 换成 data: URI。
 *
 * 为什么预览不能像画布那样用 objectURL：预览是**另一个文档**（新标签页 / blob: 页面），
 * 拿不到当前页的素材库，也不保证能访问当前页创建的 blob URL；data: 内嵌是唯一稳的。
 */
async function inlineAssetRefs(html: string): Promise<string> {
  const names = assetNamesInHtml(html);
  if (names.length === 0) return html;
  let out = html;
  for (const name of names) {
    try {
      const rec = await idb<{ blob?: Blob } | undefined>(STORE_ASSETS, 'readonly', (s) => s.get(name));
      if (!rec?.blob) continue;
      const bytes = new Uint8Array(await rec.blob.arrayBuffer());
      const mime = rec.blob.type || mimeOfAssetName(name);
      out = out.split(`${ASSET_PREFIX}${name}`).join(`data:${mime};base64,${toBase64(bytes)}`);
    } catch { /* 单个素材内嵌失败就保持原引用 */ }
  }
  return out;
}

/** 一个工程在 IndexedDB 里长这样 */
type StoredProject = {
  fileName: string;
  name: string;
  scene: unknown;
  meta?: unknown;
  updatedAt: string;
  createdAt: string;
  elementCount: number;
};

function countElements(root: unknown): number {
  let n = 0;
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    n += 1;
    const kids = (node as { children?: unknown[] }).children;
    if (Array.isArray(kids)) for (const c of kids) walk(c);
  };
  walk(root);
  return Math.max(0, n - 1); // 不算根
}

// ============================================================================
// 对外：浏览器版 bc
// ============================================================================
export function createBrowserBc(version: string, stage: string) {
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
  const emit = (ch: string, ...args: unknown[]) => {
    const set = listeners.get(ch);
    if (set) for (const fn of set) { try { fn(...args); } catch { /* 忽略 */ } }
  };
  const on = (ch: string, cb: (...a: unknown[]) => void) => {
    if (!listeners.has(ch)) listeners.set(ch, new Set());
    listeners.get(ch)!.add(cb);
    return () => { listeners.get(ch)?.delete(cb); };
  };

  return {
    // ── ① 完全能实现：工程 CRUD ─────────────────────────────────────────
    listProjects: async (): Promise<Record<string, unknown>[]> => {
      const all = await idb<StoredProject[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll());
      return (all ?? [])
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
        .map((p) => ({
          fileName: p.fileName,
          filePath: p.fileName,          // 浏览器里"路径"就是键
          name: p.name,
          size: JSON.stringify(p.scene ?? {}).length,
          updatedAt: p.updatedAt,
          elementCount: p.elementCount,
          kind: 'page' as const,
          pageCount: 1,
          previewText: ''
        }));
    },

    saveProject: async (data: { name?: string; scene: unknown; meta?: unknown }) => {
      const name = safeName(String(data.name ?? '未命名项目'));
      const fileName = name + '.bcproj';
      const prev = await idb<StoredProject | undefined>(STORE_PROJECTS, 'readonly', (s) => s.get(fileName));
      const now = new Date().toISOString();
      const rec: StoredProject = {
        fileName,
        name,
        scene: data.scene,
        meta: data.meta,
        updatedAt: now,
        createdAt: prev?.createdAt ?? now,
        elementCount: countElements((data.scene as { root?: unknown })?.root)
      };
      await idb(STORE_PROJECTS, 'readwrite', (s) => s.put(rec));
      return { ok: true, path: fileName, name };
    },

    openProjectFile: async (fileName?: string) => {
      if (fileName) {
        const rec = await idb<StoredProject | undefined>(STORE_PROJECTS, 'readonly', (s) => s.get(fileName));
        if (!rec) return { ok: false, error: '工程不存在' };
        return { ok: true, project: { name: rec.name, scene: rec.scene, meta: rec.meta }, path: rec.fileName, container: 'idb' };
      }
      // 没给名字 = 从磁盘选一个 .bcproj 解包（浏览器里就是读文件）
      const files = await pickFiles('.bcproj,application/zip', false);
      if (!files.length) return { ok: false, canceled: true };
      const buf = new Uint8Array(await files[0].arrayBuffer());
      const entries = await zipListBrowser(buf);
      const sceneEntry = entries.find((e) => e.name === 'scene.json') ?? entries.find((e) => e.name.endsWith('scene.json'));
      if (!sceneEntry) return { ok: false, error: '这不是有效的工程文件（缺少 scene.json）' };
      const scene = JSON.parse(new TextDecoder().decode(sceneEntry.data));
      // v0.4.7 第 8 批：容器里的 assets/ 以前被直接丢掉 —— 导入后场景里的
      // bc-img://asset/... 一条也命中不了（用户反馈的"导入之后动态壁纸就不行了"）。
      // 现在原样解进素材库，键就是容器内的文件名。
      await importContainerAssets(entries);
      return { ok: true, project: { name: files[0].name.replace(/\.bcproj$/i, ''), scene }, path: files[0].name, container: 'zip' };
    },

    deleteProject: async (fileName: string) => {
      await idb(STORE_PROJECTS, 'readwrite', (s) => s.delete(fileName));
      return { ok: true };
    },

    renameProject: async (oldFileName: string, newName: string) => {
      const rec = await idb<StoredProject | undefined>(STORE_PROJECTS, 'readonly', (s) => s.get(oldFileName));
      if (!rec) return { ok: false, error: '工程不存在' };
      const clean = safeName(newName);
      const fileName = clean + '.bcproj';
      await idb(STORE_PROJECTS, 'readwrite', (s) => s.delete(oldFileName));
      await idb(STORE_PROJECTS, 'readwrite', (s) => s.put({ ...rec, name: clean, fileName, updatedAt: new Date().toISOString() }));
      return { ok: true, fileName, path: fileName };
    },

    // ── ② 换形态实现：导出 = 下载 ───────────────────────────────────────
    /** 导出单页 HTML → 浏览器里只能"下载一个 .html" */
    exportHTML: async (html: string, defaultName?: string) => {
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), safeName(defaultName ?? 'page') + '.html');
      return { ok: true, path: safeName(defaultName ?? 'page') + '.html' };
    },

    /** 导出 HTML + 工程副本 → 浏览器里打成一个 zip 下载 */
    exportHTMLWithProject: async (html: string, scene: unknown, defaultName?: string, projectName?: string) => {
      const base = safeName(defaultName ?? 'page');
      const sceneJson = JSON.stringify({ name: projectName ?? base, scene, schemaVersion: 2, savedAt: new Date().toISOString() }, null, 2);
      const zip = zipCreateStore([
        { name: 'index.html', data: new TextEncoder().encode(html) },
        { name: 'project.bcproj.json', data: new TextEncoder().encode(sceneJson) }
      ]);
      downloadBlob(new Blob([zip as unknown as BlobPart], { type: 'application/zip' }), base + '.zip');
      return { ok: true, htmlPath: base + '.zip', projectPath: '' };
    },

    /**
     * 导出"网站文件夹" → 浏览器里是同一个思路（zip）。v0.4.7：多页 = zip 里多个 html
     *
     * v0.4.7 第 8 批：场景里现在存的是 `bc-img://asset/<name>`（容器内引用），
     * 导出的网站必须自己带素材 —— 做法与桌面端 export:site 同构：
     *   · 从 HTML 里抽出所有容器内引用，把对应字节塞进 zip 的 `assets/<name>`；
     *   · 同时把 HTML 里的引用改写成 `assets/<name>`（相对写法，扔到静态托管就能跑）。
     */
    exportSite: async (payload: {
      html: string; scene: unknown; projectName?: string;
      pages?: { id?: string; path: string; html: string }[];
      site?: Partial<import('../shared/siteMap').SiteConfig>;
      /** v0.4.7 第 20 批：结构里的 css / js / 空文件夹（见下方 ③b 的写法） */
      files?: SiteFile[];
    }) => {
      const base = safeName(payload.projectName ?? 'site');
      const list = payload.pages && payload.pages.length > 1 ? payload.pages : null;
      /**
       * v0.4.7 第 18 批：网页版没有"文件夹"可写，产物仍然是一个 zip，
       * 但**zip 里的路径结构跟着网站结构走**（`pages/about.html` / `static/media/a.png`），
       * 解压出来与桌面端导出的目录一模一样。
       * ⚠ 网页版**忽略** `includeAssets:false`：单 zip 里不带素材，页面引用就是死链，
       *    与其"看起来导出成功、打开全破图"，不如始终把素材塞进 zip。
       */
      const assetDir = normalizeDirPath(String(payload.site?.assetDir ?? ''), 'assets');
      const pages = (list ?? [{ path: 'index.html', html: payload.html }])
        .map((p) => ({
          name: normalizeRelPath(String(p.path || 'index.html'), { ensureHtml: true, fallback: 'index.html' }),
          html: String(p.html ?? '')
        }));

      // ① 收集所有页面引用的素材（多页共用一份，避免同一张图塞两遍）
      const names = new Set<string>();
      for (const p of pages) for (const n of assetNamesInHtml(p.html)) names.add(n);

      // ② 从素材库读字节 → zip 里放 assets/<name>（读不出来的保持原引用，不破其它素材）
      const entries: { name: string; data: Uint8Array }[] = [];
      const copied = new Set<string>();
      for (const name of names) {
        try {
          const rec = await idb<{ blob?: Blob } | undefined>(STORE_ASSETS, 'readonly', (s) => s.get(name));
          if (!rec?.blob) continue;
          entries.push({ name: `${assetDir}/${name}`, data: new Uint8Array(await rec.blob.arrayBuffer()) });
          copied.add(name);
        } catch { /* 单个素材读不出来就跳过 */ }
      }

      // ③ HTML 里的引用改写成相对路径（桌面端导出的文件夹就是这个结构）
      const rewrite = (html: string): string => {
        let out = html;
        for (const name of copied) out = out.split(`${ASSET_PREFIX}${name}`).join(`${assetDir}/${name}`);
        return out;
      };
      for (const p of pages) entries.push({ name: p.name, data: new TextEncoder().encode(rewrite(p.html)) });

      /**
       * ③b 结构里的非页面文件（v0.4.7 第 20 批）：css / js 写空文本条目，文件夹写 `dir/` 条目。
       *
       * 为什么值得实现（而不是跳过）：zip 里**没有目录条目也能解出目录**，但这样一来
       * "用户专门建的空文件夹"就丢了 —— 解压出来少一层，与桌面端导出的目录对不上。
       * 代价极小：`name` 以 `/` 结尾、`data` 为零字节，是 ZIP 规范里表示目录的标准写法，
       * 现有 `zipCreateStore`（method 0 存储）原样支持，不用动解压/压缩逻辑。
       *
       * ⚠ 网页版做不到的部分（保持跳过，不破坏已有 zip 逻辑）：favicon 若指向本机绝对路径
       * （HTML 里是 `bc-img://file/…`），浏览器没有这个协议也没有那个文件 —— zip 里那条
       * `rel="icon"` 会像桌面端"没带素材"时一样指向空处。TODO（若以后网页端也要自包含）：
       * 在 `assetNamesInHtml` 之外再扫 `bc-img://file/`，把对应 Blob 从素材库塞进 zip 并改写 href。
       */
      for (const f of payload.files ?? []) {
        if (f.kind === 'folder') {
          const dir = normalizeDirPath(String(f.path ?? ''), '');
          if (dir) entries.push({ name: `${dir}/`, data: new Uint8Array(0) });
          continue;
        }
        const rel = normalizeRelPath(String(f.path ?? ''), { fallback: '' });
        if (rel) entries.push({ name: rel, data: new TextEncoder().encode(String(f.content ?? '')) });
      }

      const zip = zipCreateStore(entries);
      downloadBlob(new Blob([zip as unknown as BlobPart], { type: 'application/zip' }), base + '.zip');
      return { ok: true, outDir: '', htmlPath: base + '.zip', copied: copied.size, crossDrive: 0 };
    },

    /** 预览 → 新标签页（这才是浏览器的"预览"） */
    previewOpen: async (html: string) => {
      // 场景里是容器内引用 → 预览页拿不到素材库，先内嵌成 data: URI（桌面端由协议服务，不用这一步）
      const selfContained = await inlineAssetRefs(String(html ?? ''));
      const url = URL.createObjectURL(new Blob([selfContained], { type: 'text/html;charset=utf-8' }));
      const w = window.open(url, '_blank');
      if (!w) return { ok: false, error: '浏览器拦截了新窗口，请允许弹出窗口' };
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      return { ok: true, path: url };
    },

    exportLastDir: async () => '',
    exportTemplateSingle: async () => unavailable('保存模板文件'),
    exportTemplatePackage: async () => unavailable('保存模板包'),
    exportResource: async () => unavailable('导出资源包'),

    // ── ① 完全能实现：素材库（IndexedDB Blob）─────────────────────────
    listAssets: async () => {
      const all = await idb<Array<{ name: string; originalName?: string; blob: Blob; bytes: number; mtime: string; kind: string }>>(
        STORE_ASSETS, 'readonly', (s) => s.getAll());
      const rows = all ?? [];
      const display = withDisplayNames(rows);
      return rows.map((a) => ({
        name: a.name,
        // 哈希名不进任何给人看的字段（第 16 批）
        originalName: String(a.originalName ?? '').trim() || (looksHashedName(a.name) ? '' : a.name),
        displayName: display.get(a.name) || a.name,
        url: URL.createObjectURL(a.blob),
        thumbUrl: null,
        bytes: a.bytes,
        mtime: a.mtime,
        kind: (a.kind as 'image' | 'video' | 'audio' | 'other') ?? 'other'
      }));
    },

    /**
     * v0.4.7 第 15 批（用户："素材的名称完全没有按照文件名来显示，貌似是一串生成的 UUID"）：
     * 以前网页端把 `f.name` 直接当库键 —— 既没去重（同一张图导入两次是两条），
     * 也和桌面端「内容哈希命名」的约定分叉（同一份素材两端互导会变成两个文件）。
     * 现在键改成内容哈希（`assetNameForBytes`，与桌面端同规则），原始文件名存进 `originalName`。
     */
    importAssets: async () => {
      const files = await pickFiles('image/*,video/*,audio/*', true);
      if (!files.length) return { ok: false, canceled: true };
      const items = [];
      for (const f of files) {
        try {
          const bytes = new Uint8Array(await f.arrayBuffer());
          const name = await assetNameForBytes(bytes, f.name);
          await putAssetBytes(name, bytes, f.name);
          const blob = new Blob([bytes as unknown as BlobPart], { type: f.type || mimeOfAssetName(name) });
          items.push({
            name,
            originalName: f.name,
            displayName: f.name,
            url: URL.createObjectURL(blob),
            thumbUrl: null,
            bytes: bytes.length,
            mtime: new Date().toISOString(),
            kind: kindOfAssetName(name)
          });
        } catch { /* 单个文件读不出来不该让整次导入失败 */ }
      }
      return { ok: true, items };
    },

    /**
     * 选图 → 内容 sha1 命名进素材库 → 返回**容器内引用**（不再是会过期的 blob:）。
     * 返回的字符串会被渲染层原样写进 attrs.src，所以它必须是能存进工程/备份的形态。
     */
    pickImageSrc: async () => {
      const files = await pickFiles('image/*', false);
      if (!files.length) return { ok: false, canceled: true };
      try {
        return { ok: true, path: await storePickedFile(files[0]) };
      } catch (e) {
        return { ok: false, error: '读取图片失败：' + String((e as Error)?.message ?? e) };
      }
    },

    /** 选图/视频/音频（首页背景、媒体属性卡都走这里）—— 规则与 pickImageSrc 完全一致 */
    pickMediaSrc: async () => {
      const files = await pickFiles('image/*,video/*,audio/*', false);
      if (!files.length) return { ok: false, canceled: true };
      try {
        return { ok: true, path: await storePickedFile(files[0]) };
      } catch (e) {
        return { ok: false, error: '读取文件失败：' + String((e as Error)?.message ?? e) };
      }
    },

    /**
     * 容器内引用 → 浏览器能直接加载的地址（v0.4.7 第 8 批）。
     * 桌面端由 bc-img:// 自定义协议服务，实现里原样返回；网页端换成 objectURL。
     * 库里没有这个素材时返回空串 —— 让调用方"先不挂 src"，避免请求一个必然失败的地址。
     */
    assetSrc: async (ref: string) => {
      try {
        return await assetObjectUrl(String(ref ?? ''));
      } catch {
        return '';
      }
    },

    /**
     * 删除素材库里的一个素材（v0.4.7 第 8 批：素材面板的右键删除）。
     * 入参是 assets store 的 key（网页端就是文件名）；引用它的元素由渲染层先清空（可撤销）。
     */
    deleteAsset: async (name: string) => {
      const key = String(name ?? '').trim();
      if (!key) return { ok: false, error: '素材名不能为空' };
      try {
        const rec = await idb<unknown>(STORE_ASSETS, 'readonly', (s) => s.get(key));
        if (rec === undefined || rec === null) return { ok: false, error: '这个素材已经不在库里了' };
        await idb(STORE_ASSETS, 'readwrite', (s) => s.delete(key));
        // 缓存的 objectURL 也要作废：留着指向已删 Blob 的地址，后面渲染只会拿到空图
        const url = webAssetUrls.get(key);
        if (url) {
          try { URL.revokeObjectURL(url); } catch { /* 已经坏掉的 URL 忽略 */ }
          webAssetUrls.delete(key);
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) };
      }
    },

    /**
     * v0.4.7 第 9 批：图片压缩（网页端）。
     * 规则与桌面端一致：质量 85% 的 JPG；最长边超过 maxSide（默认 4000）就先等比缩小。
     * 用 createImageBitmap + canvas.toBlob 编码，结果存成新素材（原名 + -c85.jpg），原文件不动。
     */
    compressAsset: async (name: string, opts?: { quality?: number; maxSide?: number }) => {
      const key = String(name ?? '').trim();
      if (!key) return { ok: false, error: '素材名不能为空' };
      try {
        const rec = await idb<{ blob?: Blob; originalName?: string } | undefined>(STORE_ASSETS, 'readonly', (s) => s.get(key));
        if (!rec?.blob) return { ok: false, error: '这个素材已经不在库里了' };
        const q = Math.min(95, Math.max(40, Math.round(Number(opts?.quality) || 85)));
        const maxSide = Math.max(320, Math.round(Number(opts?.maxSide) || 4000));
        const bmp = await createImageBitmap(rec.blob);
        const ratio = Math.min(1, maxSide / Math.max(bmp.width || 1, bmp.height || 1));
        const w = Math.max(1, Math.round((bmp.width || 1) * ratio));
        const h = Math.max(1, Math.round((bmp.height || 1) * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return { ok: false, error: '这台设备不支持 canvas 编码' };
        ctx.drawImage(bmp, 0, 0, w, h);
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('浏览器没给出压缩结果（可能是图片太大）'))), 'image/jpeg', q / 100);
        });
        const outName = `${key.replace(/\.[^.]+$/, '')}-c${q}.jpg`;
        await idb(STORE_ASSETS, 'readwrite', (s) => s.put({
          name: outName, blob, bytes: blob.size, mtime: new Date().toISOString(), kind: 'image',
          // 压缩副本继承原素材的原始名（卡片上不该突然变成一串哈希）
          originalName: String(rec.originalName ?? '').trim() || undefined
        }));
        const url = URL.createObjectURL(blob);
        webAssetUrls.set(outName, url);
        return {
          ok: true,
          name: outName,
          bytes: blob.size,
          before: rec.blob.size,
          width: w,
          height: h,
          quality: q,
          downscaled: ratio < 1
        };
      } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) };
      }
    },

    // ── ① 完全能实现：配置 / 会话 / 备份 ──────────────────────────────
    getAppConfig: async () => (await kvGet<Record<string, unknown>>('app-config')) ?? {},
    setAppConfig: async (patch: Record<string, unknown>) => {
      const cur = (await kvGet<Record<string, unknown>>('app-config')) ?? {};
      const next = { ...cur, ...patch };
      await kvSet('app-config', next);
      return next;
    },
    getSession: async () => (await kvGet<Record<string, unknown>>('session')) ?? null,
    setSession: async (s: unknown) => { await kvSet('session', s); return true; },

    saveBackupSnapshot: async (scene: unknown, projectName?: string) => {
      const ts = new Date().toISOString();
      const key = `backup:${safeName(projectName ?? 'project')}:${ts}`;
      await kvSet(key, { scene, timestamp: ts });
      // 浏览器存储比磁盘更该省着用：只保留最近 20 份快照
      const idx = (await kvGet<string[]>('backup-index')) ?? [];
      const next = [...idx, key];
      const dropped = next.length > 20 ? next.splice(0, next.length - 20) : [];
      for (const k of dropped) await kvDel(k);
      await kvSet('backup-index', next);
      return { ok: true, timestamp: ts };
    },
    getAutosaveBackup: async () => {
      const v = await kvGet<{ scene: unknown; updatedAt: string }>('autosave');
      if (!v) return { ok: false };
      return { ok: true, autosave: v.scene, updatedAt: v.updatedAt, elementCount: countElements((v.scene as { root?: unknown })?.root) };
    },
    listBackups: async () => [],
    clearBackups: async () => { await kvDel('autosave'); return { ok: true }; },

    // ── 整站备份 .bcbak（v0.4.7 第 7 批）：与桌面端同格式 ──────────────
    backupExportAll: async (opts: {
      includeSnapshots?: boolean; includePreferences?: boolean; preferences?: Record<string, string>;
    } = {}) => {
      try {
        const includeSnapshots = Boolean(opts.includeSnapshots);
        const includePreferences = opts.includePreferences !== false;
        const prefs = includePreferences ? (opts.preferences ?? {}) : {};
        const enc = new TextEncoder();
        const entries: { name: string; data: Uint8Array }[] = [];
        const pj: BackupProjectEntry[] = [];

        // 工程：网页端库里是 { fileName, name, scene, meta }，没有 .bcproj 容器
        const all = await idb<StoredProject[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll());
        for (const p of (all ?? []).sort((a, b) => String(a.fileName).localeCompare(String(b.fileName)))) {
          const fileName = safeEntryName(String(p.name || p.fileName || 'project')) + '.json';
          const payload = {
            format: 'BlockCanvas-Project',
            schemaVersion: 2,
            name: p.name,
            scene: p.scene,
            meta: p.meta ?? {},
            createdAt: p.createdAt,
            updatedAt: p.updatedAt
          };
          const data = enc.encode(JSON.stringify(payload));
          const path = `${D_PROJECTS}${fileName}`;
          entries.push({ name: path, data });
          pj.push({
            path, name: p.name || fileName.replace(/\.json$/i, ''), fileName,
            container: 'json', bytes: data.length, updatedAt: p.updatedAt,
            pageCount: (p.scene as { pages?: unknown[] } | undefined)?.pages?.length ?? 1
          });
        }

        // 历史快照（可选）：kv 里的 backup:<工程>:<时间戳>
        const sn: BackupSnapshotEntry[] = [];
        if (includeSnapshots) {
          const idx = (await kvGet<string[]>('backup-index')) ?? [];
          for (const key of idx) {
            const v = await kvGet<{ scene: unknown; timestamp: string }>(key);
            if (!v || !v.scene) continue;
            const rest = key.replace(/^backup:/, '');
            const cut = rest.lastIndexOf(':');
            const project = cut > 0 ? rest.slice(0, cut) : rest;
            const timestamp = v.timestamp || new Date().toISOString();
            const path = snapshotPath(project, timestamp);
            const data = enc.encode(JSON.stringify({ timestamp, project, scene: v.scene }));
            entries.push({ name: path, data });
            sn.push({ project, timestamp, path, bytes: data.length });
          }
        }

        // 素材库：assets store 里的原始字节（网页端没有工程内嵌素材，图片就靠这份）
        const assets: BackupAssetEntry[] = [];
        const assetRows = await idb<Array<{ name: string; blob: Blob; bytes: number; mtime: string; kind: string }>>(
          STORE_ASSETS, 'readonly', (s) => s.getAll());
        for (const a of assetRows ?? []) {
          try {
            const buf = new Uint8Array(await a.blob.arrayBuffer());
            const path = `${D_ASSETS}${safeEntryName(a.name, 'asset')}`;
            entries.push({ name: path, data: buf });
            assets.push({ path, name: a.name, bytes: buf.length });
          } catch { /* 单个素材读不出来就跳过 */ }
        }

        // 应用配置
        const cfg = (await kvGet<Record<string, unknown>>('app-config')) ?? {};
        entries.push({ name: F_APP_CONFIG, data: enc.encode(JSON.stringify(cfg, null, 2)) });
        if (includePreferences) {
          entries.push({ name: F_PREFERENCES, data: enc.encode(JSON.stringify(prefs, null, 2)) });
        }

        /**
         * 会话（v0.4.7 第 21 批）：网页端没有"草稿文件"这一层，标签表与场景整份存在
         * IndexedDB 的 `session` 键里。这里原样写进 `session.json`（索引里带 scene），
         * 桌面端导入时会把它落成普通草稿 —— 两端都能恢复出"当时开着哪些标签"。
         */
        let sessions: BackupSessionEntry | undefined;
        try {
          const sess = await kvGet<{ activeTabId?: string | null; tabs?: unknown[] }>('session');
          const sessTabs = Array.isArray(sess?.tabs) ? (sess!.tabs as Record<string, unknown>[]) : [];
          if (sessTabs.length > 0) {
            const payload = {
              schemaVersion: 2,
              activeTabId: sess?.activeTabId ?? null,
              tabs: sessTabs.map((t) => ({
                id: String(t.id ?? ''),
                name: String(t.name ?? '未命名网页'),
                filePath: null,
                isDirty: Boolean(t.isDirty),
                scene: t.scene ?? null,
                history: t.history ?? null
              })),
              updatedAt: new Date().toISOString()
            };
            const data = enc.encode(JSON.stringify(payload));
            entries.push({ name: F_SESSION, data });
            sessions = { index: { path: F_SESSION, bytes: data.length }, drafts: [], tabs: payload.tabs.length };
          }
        } catch { /* 会话坏了不影响备份 */ }

        const manifest: BackupManifest = buildManifest({
          version, host: 'web', includeSnapshots, includePreferences,
          projects: pj, snapshots: sn, assets, preferences: prefs, appConfigIncluded: true,
          sessions
        });
        // 清单必须第一个条目
        const zip = zipCreateStore([
          { name: M_MANIFEST, data: enc.encode(JSON.stringify(manifest, null, 2)) },
          ...entries
        ]);
        const fileName = backupFileName();
        downloadBlob(new Blob([zip as unknown as BlobPart], { type: 'application/zip' }), fileName);
        return { ok: true, fileName, bytes: zip.length, counts: manifest.counts };
      } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) };
      }
    },

    backupInspect: async () => {
      try {
        // 浏览器没有文件系统路径（双击 .bcbak 走不到这里），永远只能弹文件选择框
        const files = await pickFiles(`${BACKUP_EXT},application/zip`, false);
        if (!files.length) return { ok: false, canceled: true };
        const buf = new Uint8Array(await files[0].arrayBuffer());
        const entries = await zipListBrowser(buf);
        const man = entries.find((e) => e.name === M_MANIFEST);
        const parsed = parseManifest(man?.data ?? null);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        const token = `bcbak-${Date.now()}`;
        pendingBackup = { token, entries, manifest: parsed.manifest, fileName: files[0].name, bytes: buf.length };
        const existing = ((await idb<StoredProject[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll())) ?? [])
          .map((p) => String(p.fileName).toLowerCase());
        return {
          ok: true,
          token,
          fileName: files[0].name,
          bytes: buf.length,
          manifest: parsed.manifest,
          unknownSections: unknownSectionsOf(entries.map((e) => e.name)),
          conflicts: parsed.manifest.projects
            .filter((p) => existing.includes(importFileName(p).toLowerCase()))
            .map((p) => importFileName(p))
        };
      } catch (e) {
        return { ok: false, error: String((e as Error)?.message ?? e) };
      }
    },

    backupImport: async (payload: { token: string; mode: ImportMode }): Promise<BackupImportResult> => {
      const res: BackupImportResult = emptyImportResult();
      try {
        const rec = pendingBackup;
        if (!rec || rec.token !== payload?.token) {
          return { ...res, ok: false, error: '备份已过期，请重新选择文件' };
        }
        const manifest = rec.manifest;
        res.unknownSections = unknownSectionsOf(rec.entries.map((e) => e.name));
        const mode: ImportMode = payload.mode === 'skip' || payload.mode === 'keep' ? payload.mode : 'overwrite';
        const decode = (name: string) => rec.entries.find((e) => e.name === name)?.data ?? null;
        const existing = ((await idb<StoredProject[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll())) ?? [])
          .map((p) => String(p.fileName));

        const plan = planImport(existing, manifest.projects, mode);
        for (const item of plan) {
          const wantName = importFileName(item.entry);
          if (item.action === 'skip') { res.skipped.push(wantName); continue; }
          const target = item.action === 'rename' && item.targetFileName ? item.targetFileName : wantName;
          try {
            const raw = decode(item.entry.path);
            if (!raw) throw new Error('备份里缺少这个工程的数据');
            let scene: unknown;
            let name = item.entry.name;
            let meta: unknown = {};
            let createdAt: string | undefined;
            let updatedAt = item.entry.updatedAt;
            if (item.entry.container === 'json') {
              const obj = JSON.parse(new TextDecoder().decode(raw)) as {
                name?: string; scene?: unknown; meta?: unknown; createdAt?: string; updatedAt?: string;
              };
              // 有的是纯场景（没有外层包装），两种都吃下来
              scene = obj.scene ?? obj;
              name = obj.name || name;
              meta = obj.meta ?? {};
              createdAt = obj.createdAt;
              updatedAt = obj.updatedAt || updatedAt;
            } else {
              // 桌面端的 .bcproj：解出清单与场景
              const inner = await zipListBrowser(raw);
              const im = inner.find((x) => x.name === M_MANIFEST);
              const isc = inner.find((x) => x.name === 'scene.json');
              if (!isc) throw new Error('工程容器里没有 scene.json');
              if (im) {
                try {
                  const om = JSON.parse(new TextDecoder().decode(im.data)) as {
                    name?: string; createdAt?: string; updatedAt?: string; meta?: unknown;
                  };
                  name = om.name || name;
                  createdAt = om.createdAt;
                  updatedAt = om.updatedAt || updatedAt;
                  meta = om.meta ?? {};
                } catch { /* 清单坏了还能靠 scene 恢复 */ }
              }
              scene = JSON.parse(new TextDecoder().decode(isc.data));
              // v0.4.7 第 8 批：容器里的素材一起解进网页端素材库。
              // 以前这里"跳过素材"，于是从桌面端导入的工程在网页端图全没了。
              res.assets += await importContainerAssets(inner);
            }
            if (!scene) throw new Error('工程里没有场景数据');
            const now = new Date().toISOString();
            await idb(STORE_PROJECTS, 'readwrite', (s) => s.put({
              fileName: target,
              name: name || target.replace(/\.bcproj$/i, ''),
              scene,
              meta,
              updatedAt: updatedAt || now,
              createdAt: createdAt || updatedAt || now,
              elementCount: countElements((scene as { root?: unknown })?.root)
            } as StoredProject));
            res.imported.push(target);
            if (item.action === 'rename' && item.targetFileName) {
              res.renamed.push({ from: item.entry.fileName, to: item.targetFileName });
            }
          } catch (e) {
            res.failed.push({ name: item.entry.fileName, error: String((e as Error)?.message ?? e) });
          }
        }

        // 历史快照 → kv（沿用网页端原有 key 规则，恢复后"历史快照"面板能直接看到）
        for (const snap of manifest.snapshots) {
          try {
            const raw = decode(snap.path);
            if (!raw) continue;
            const obj = JSON.parse(new TextDecoder().decode(raw)) as { timestamp?: string; scene?: unknown };
            if (!obj.scene) continue;
            const stamp = snap.timestamp || new Date().toISOString();
            const key = `backup:${safeEntryName(snap.project || 'project')}:${stamp}`;
            await kvSet(key, { scene: obj.scene, timestamp: stamp });
            const idx = (await kvGet<string[]>('backup-index')) ?? [];
            if (!idx.includes(key)) await kvSet('backup-index', [...idx, key]);
            res.snapshots += 1;
          } catch { /* 单条坏掉只跳过 */ }
        }

        // 素材 → assets store（同名跳过）
        for (const asset of manifest.assets) {
          try {
            const raw = decode(asset.path);
            if (!raw) continue;
            const name = safeEntryName(asset.name, 'asset');
            // putAssetBytes 自己会判重（同名 = 同内容），返回 true 才算真的新增
            if (await putAssetBytes(name, raw)) res.assets += 1;
          } catch { /* 忽略 */ }
        }

        // 应用配置：合并（不删备份里没有的键）
        const cfgRaw = decode(F_APP_CONFIG);
        if (cfgRaw) {
          try {
            const cfg = JSON.parse(new TextDecoder().decode(cfgRaw)) as Record<string, unknown>;
            if (cfg && typeof cfg === 'object') {
              const cur = (await kvGet<Record<string, unknown>>('app-config')) ?? {};
              await kvSet('app-config', { ...cur, ...cfg });
              res.appConfig = true;
            }
          } catch { /* 忽略 */ }
        }

        // 界面偏好交给渲染层写回 localStorage
        const prefRaw = decode(F_PREFERENCES);
        if (prefRaw) {
          try {
            const prefs = JSON.parse(new TextDecoder().decode(prefRaw)) as Record<string, string>;
            if (prefs && typeof prefs === 'object') res.preferences = prefs;
          } catch { /* 忽略 */ }
        }

        // 会话（v0.4.7 第 21 批）：写回 IndexedDB 的 session 键，渲染层随后并进标签栏
        if (manifest.sessions) {
          try {
            res.sessionTabs = await restoreWebSession(manifest.sessions, decode);
          } catch (e) {
            console.warn('[backup] 恢复会话失败：', String((e as Error)?.message ?? e));
          }
        }

        pendingBackup = null;
        res.ok = res.failed.length === 0;
        return res;
      } catch (e) {
        return { ...res, ok: false, error: String((e as Error)?.message ?? e) };
      }
    },

    // ── ② 换形态：存储统计（浏览器里就是 IndexedDB 用量）───────────────
    getDataPaths: async () => ({
      dataRoot: 'IndexedDB (blockcanvas)',
      projects: 'IndexedDB › projects',
      backups: 'IndexedDB › kv › backup:*',
      assets: 'IndexedDB › assets',
      logs: '不可用（网页版无日志文件）',
      portable: false
    }),
    getStorageStats: async () => {
      const est = await navigator.storage?.estimate?.();
      return {
        totalBytes: est?.usage ?? 0,
        projectsBytes: 0,
        backupsBytes: 0,
        assetsBytes: 0,
        cacheBytes: 0,
        quotaBytes: est?.quota ?? 0
      };
    },
    getStorageBreakdown: async () => ({ categories: [], totalBytes: 0 }),
    clearStorageCategory: async () => ({ ok: false, freedBytes: 0, error: '网页版不可用' }),
    clearAllCleanable: async () => ({ ok: false, freedBytes: 0 }),
    clearAppCache: async () => ({ ok: false, freedBytes: 0 }),
    clearOrphanBackups: async () => ({ ok: false, cleanedCount: 0, freedBytes: 0 }),
    enforceStorageBudgets: async () => ({ removed: 0, freedBytes: 0, detail: { downloadsRemoved: 0, previewsRemoved: 0, tmpEvicted: 0 } }),
    openDataPath: async () => unavailable('打开数据目录'),

    // ── ③ 做不到：更新器 / 扩展目录 / 系统集成 ─────────────────────────
    checkUpdate: async () => ({ ok: true, hasUpdate: false, localVersion: version, isDev: false, entries: [] }),
    applyUpdate: async () => unavailable('自动更新'),
    onUpdateProgress: () => () => { /* noop */ },
    getLocalVersion: async () => version,
    getAppStage: async () => stage,
    downloadReleaseAsset: async () => unavailable('下载发行文件'),
    updateLogPath: async () => '',
    updateLogTail: async () => '',

    scanExtensions: async () => ({ plugins: [], resources: [], errors: [] }),
    getPluginSource: async () => ({ ok: false, error: '网页版不加载本地插件' }),
    openExtensionsDir: async () => unavailable('打开扩展目录'),
    setExtensionEnabled: async () => unavailable('启停扩展'),
    deleteExtension: async () => unavailable('删除扩展'),
    importExtensionFolder: async () => unavailable('导入扩展文件夹'),
    importExtensionZip: async () => unavailable('导入扩展 zip'),
    importJsonTemplate: async () => unavailable('导入模板'),
    createResourcePackage: async () => unavailable('创建资源包'),
    readTemplate: async () => ({ ok: false, error: '网页版没有模板资源包' }),

    // ── ③ 做不到：任务队列 / 工程抢救 / 静默启动 ──────────────────────
    listTasks: async () => [],
    pauseTask: async () => [],
    resumeTask: async () => [],
    cancelTask: async () => [],
    dismissTask: async () => [],
    revealTask: async () => ({ ok: false, error: '网页版不可用' }),
    onTasksChanged: () => () => { /* noop */ },
    salvageProject: async () => unavailable('工程抢救'),
    forgetExternalProject: async () => false,

    // ── 系统集成 ──────────────────────────────────────────────────────
    setNativeTheme: () => { /* 浏览器跟随系统，没有可设的 */ },
    setAcceptanceSize: async () => unavailable('调整窗口尺寸'),
    openExternal: async (url: string) => {
      window.open(url, '_blank', 'noopener');
      return { ok: true };
    },
    quietLaunch: async () => ({ ok: true }),
    /** v0.4.7 第 18 批：网页版没有"无人值守导出"这回事 —— 导出总是下载 zip */
    autoExport: false,
    probeMediaCodec: async () => ({ ok: true, result: 'unknown' as const, codecs: [], advice: '' }),

    // ── 文档：网页版读打包进来的说明 ──────────────────────────────────
    getDoc: async () => ({ ok: false, error: '网页版不附带完整文档' }),
    getReadme: async () => '',
    getHelpRoot: async () => '',

    // ── 事件订阅（渲染层会调用，返回取消函数）────────────────────────
    /**
     * v0.4.7 第 5 批：网页版也要有「文件 / 编辑 / 视图 / 帮助 / 设置」菜单。
     *
     * Electron 那边菜单是**原生**的，点了由主进程 `webContents.send('menu:xxx')` 推给渲染层；
     * 浏览器里没有原生菜单，于是界面自己画一条（见 components/WebMenuBar.tsx），
     * 点击时直接调 `__emit('menu:xxx')` —— 所以这里把 onMenu 接到同一条事件总线上，
     * App 里那几十个 `window.bc.onMenu('menu:xxx', h)` 的注册**一行都不用改**。
     */
    onMenu: (channel: string, handler: (...a: unknown[]) => void) => on(channel, handler),
    onLoadProgress: () => () => { /* noop */ },
    onOpenProjectPath: () => () => { /* noop */ },
    /** 浏览器里没有"系统让我打开某个文件"这回事（双击文件由操作系统交给别的程序） */
    onOpenBackupPath: () => () => { /* noop */ },
    takePendingOsOpen: async () => ({ project: null, backup: null }),

    // ── 内部：让别的模块能推送"加载进度"之类的假事件 ─────────────────
    __emit: emit,
    __on: on
  };
}

export type BrowserBc = ReturnType<typeof createBrowserBc>;
