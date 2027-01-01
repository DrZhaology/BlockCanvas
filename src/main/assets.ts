// ============================================================================
// BlockCanvas · 工程素材（v0.4.5）
// ----------------------------------------------------------------------------
// 解决的问题：以前元素里引用本地图片写的是 `bc-img://file/<绝对路径>`，
// 换台机器（或把工程换目录）打开就丢图 —— 因为那只指向"你电脑上的某个文件"。
//
// 现在的做法：
//   保存 → 扫一遍场景，把所有 bc-img://file/xxx 指向的文件读进来，
//          按内容 sha1 命名塞进 .bcproj 的 assets/，同时把引用改写成
//          `bc-img://asset/<hash>.<ext>`（容器内引用，与机器无关）。
//   打开 → 把 assets/ 里的资源解到 data/cache/assets/，协议直接从那里服务。
//
// 为什么不改写文件名/不建注册表：内容哈希天然去重，同一张图被十个元素引用也只存一份；
// 协议按 hash 取文件，不需要知道它原来叫什么、在哪。
// ============================================================================
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'fs';
import { basename, extname, join } from 'path';
import { nativeImage } from 'electron';
import { dataRoot } from './userData';
import { readAsset, type ProjectManifest } from './projectFile';
import { lookupRegisteredAssetPath } from './assetRegistry';
import {
  listGlobalAssetRecords, resolveGlobalAssetPath, registerGlobalAssetFile, removeGlobalAsset,
  getGlobalAssetRecord, type GlobalAssetRecord
} from './globalAssets';

/** 解出来的素材缓存目录 */
export function assetCacheDir(): string {
  const dir = join(dataRoot(), 'cache', 'assets');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

// ============================================================================
// 素材元数据（v0.4.7 第 15 批）
// ----------------------------------------------------------------------------
// 用户："素材的名称完全没有按照文件名来显示，貌似是一串生成的 UUID。"
//
// 磁盘上的文件名必须是**内容哈希**（去重 + 引用稳定，不能改），所以原始文件名
// 只能另存一份 sidecar：`data/cache/assets-meta.json`，key = 磁盘名（hash.ext）。
//   · 旧素材没有元数据 → displayName 回落成磁盘名（至少不会崩）；
//   · 同名不同内容（两个不同的 hash）→ 按导入时间给后一个加「 (2)」，删一个不影响另一个。
// 为什么放 cache 目录**外面**：listAssetCache() 会把 assets/ 下每个文件都当成素材，
// 元数据文件混进去会在库里多出一张"素材"卡。
// ============================================================================
interface AssetMetaEntry {
  /** 用户导入时的原始文件名（给人看的） */
  originalName?: string;
  /** 导入时间（决定同名序号的先后；旧素材用文件 mtime 兜底） */
  importedAt?: string;
}
type AssetMetaMap = Record<string, AssetMetaEntry>;

function assetMetaPath(): string {
  return join(dataRoot(), 'cache', 'assets-meta.json');
}

function readAssetMeta(): AssetMetaMap {
  try {
    const p = assetMetaPath();
    if (!existsSync(p)) return {};
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as unknown;
    return raw && typeof raw === 'object' ? (raw as AssetMetaMap) : {};
  } catch {
    return {};
  }
}

function writeAssetMeta(map: AssetMetaMap): void {
  try {
    const p = assetMetaPath();
    mkdirSync(join(dataRoot(), 'cache'), { recursive: true });
    writeFileSync(p, JSON.stringify(map, null, 2), 'utf-8');
  } catch { /* 元数据写失败不影响素材本身 */ }
}

/** 记一条原始文件名（已存在就不覆盖：同一份内容反复导入不该改名） */
function rememberOriginalName(key: string, originalName: string): void {
  const name = String(originalName || '').trim();
  if (!key || !name) return;
  const map = readAssetMeta();
  const prev = map[key];
  if (prev?.originalName) return;
  map[key] = { ...prev, originalName: name, importedAt: prev?.importedAt || new Date().toISOString() };
  writeAssetMeta(map);
}

/** 改名（压缩产物继承原素材的原始名，界面上显示成同一名字的第二个） */
export function inheritOriginalName(fromKey: string, toKey: string): void {
  const map = readAssetMeta();
  const src = map[fromKey];
  const prev = map[toKey];
  if (prev?.originalName) return;
  map[toKey] = {
    originalName: src?.originalName || String(fromKey || toKey),
    importedAt: new Date().toISOString()
  };
  writeAssetMeta(map);
}

function forgetOriginalName(key: string): void {
  const map = readAssetMeta();
  if (!(key in map)) return;
  delete map[key];
  writeAssetMeta(map);
}

/** 类型的给人看的说法（没有原始文件名时就靠它编号） */
const KIND_CN: Record<string, string> = { image: '图片', video: '视频', audio: '音频', other: '文件' };

/**
 * 这个磁盘名看起来是不是"内容哈希"（`<16位hex>.<ext>` 或压缩产物 `<16位hex>-c85.jpg`）。
 * 是 → 绝不能显示给用户看（用户原话："不要直接透露出来，不要让用户担忧"）；
 * 不是（比如老版本直接入库的 `clip.mp4`）→ 它本身就是人话，照原名显示。
 */
function looksHashed(name: string): boolean {
  return /^[0-9a-f]{16}(\.[a-z0-9]+)?$/i.test(name) || /^[0-9a-f]{16}-c\d+\.[a-z0-9]+$/i.test(name);
}

/**
 * 给一批磁盘名算出"给人看的名字"。
 *
 * 规则（v0.4.7 第 16 批补的第三条，用户："素材里直接显示对应的真实文件名称，
 * 不要用这个哈希值，你可以后台存储，但是不要直接透露出来"）：
 *   ① 有原始文件名 → 用它；
 *   ② 没有（历史导入的素材，那时还没有元数据）→ 按**类型 + 序号**编号：
 *      「图片 3」「视频 2」，序号按导入时间（旧素材用文件 mtime）排，稳定可读；
 *   ③ 磁盘名本身不是哈希（老版本直接把原文件名当库键那种）→ 原名照用。
 * 同名不同内容：按 importedAt（其次磁盘名）排序，第 2 个起加「 (2)」「 (3)」。
 */
function withDisplayNames(keys: string[], meta: AssetMetaMap): Map<string, string> {
  const base = new Map<string, string>();
  const unnamed: string[] = [];
  for (const k of keys) {
    const orig = String(meta[k]?.originalName || '').trim();
    if (orig) { base.set(k, orig); continue; }
    if (looksHashed(k)) { unnamed.push(k); continue; }
    base.set(k, k);
  }
  // ② 没有名字的那批：按类型分组，组内按导入时间编号
  unnamed.sort((a, b) => {
    const ta = meta[a]?.importedAt || '';
    const tb = meta[b]?.importedAt || '';
    if (ta !== tb) return ta.localeCompare(tb);
    return a.localeCompare(b);
  });
  const counters = new Map<string, number>();
  for (const k of unnamed) {
    const kind = kindOfName(k);
    const n = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, n);
    base.set(k, `${KIND_CN[kind] ?? '素材'} ${n}`);
  }
  const groups = new Map<string, string[]>();
  for (const k of keys) {
    const n = base.get(k)!.toLowerCase();
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n)!.push(k);
  }
  const out = new Map<string, string>();
  for (const k of keys) out.set(k, base.get(k)!);
  for (const list of groups.values()) {
    if (list.length <= 1) continue;
    list.sort((a, b) => {
      const ta = meta[a]?.importedAt || '';
      const tb = meta[b]?.importedAt || '';
      if (ta !== tb) return ta.localeCompare(tb);
      return a.localeCompare(b);
    });
    list.forEach((k, i) => { if (i > 0) out.set(k, `${base.get(k)!} (${i + 1})`); });
  }
  return out;
}

/** 容器内引用前缀（写进场景的形式） */
const ASSET_PREFIX = 'bc-img://asset/';
/** 本地文件引用（扫描源） */
const FILE_REF_RE = /bc-img:\/\/file\/([^"'\\\s)]+)/g;
/** 已经是容器内引用的（保存/另存/导出副本时要把字节重新带上） */
const ASSET_REF_RE = /bc-img:\/\/asset\/([^"')\\\s?#]+)/g;

/** 把一个 `bc-img://asset/<name>` 引用拆出名字（去查询串、解码） */
export function assetNameOfRef(ref: string): string {
  let n = String(ref ?? '').slice(ASSET_PREFIX.length);
  const cut = n.search(/[?#]/);
  if (cut >= 0) n = n.slice(0, cut);
  try { n = decodeURIComponent(n); } catch { /* 名字里本来就没有转义字符 */ }
  return n;
}

function isUrlOrData(s: string): boolean {
  return /^(https?:|data:|blob:)/i.test(String(s ?? '').trim());
}

function isAssetRef(s: string): boolean {
  return /^bc-img:\/\/asset\//i.test(String(s ?? '').trim());
}

function isBcFileRef(s: string): boolean {
  return /^bc-img:\/\/file\//i.test(String(s ?? '').trim());
}

function isAbsFsPath(s: string): boolean {
  const v = String(s ?? '').trim();
  return /^[a-zA-Z]:[\\/]/.test(v) || v.startsWith('\\\\') || v.startsWith('/');
}

export interface CollectResult {
  /** 改写后的场景（引用已换成 bc-img://asset/...） */
  scene: unknown;
  /** 需要写进容器的二进制 */
  assets: { name: string; data: Buffer; mime?: string }[];
  /** 引用过但文件已经不在的路径（保存时提示用） */
  missing: string[];
  /** 被收集的资源数 */
  count: number;
}

function mimeOfName(name: string): string {
  const ext = extname(name).replace('.', '').toLowerCase();
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
    avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    m4v: 'video/mp4', ogv: 'video/ogg', ogg: 'video/ogg', mp3: 'audio/mpeg',
    wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4'
  };
  return map[ext] ?? 'application/octet-stream';
}

/** 把素材写进缓存（已存在就跳过：内容哈希即文件名，天然幂等） */
function writeCache(name: string, data: Buffer): void {
  try {
    const target = join(assetCacheDir(), name.replace(/^assets\//, ''));
    if (existsSync(target)) return;
    writeFileSync(target, data);
  } catch { /* 缓存写失败不影响保存 */ }
}

/**
 * 扫描场景里所有 `bc-img://file/...` 引用，读文件、算哈希、写缓存，并返回改写后的场景。
 * 用"字符串化再解析"的方式做替换：场景里引用可能出现在 style / 伪类 / 任意文本里，
 * 逐个属性走容易漏，直接对 JSON 文本替换最稳。
 */
/**
 * 扫描场景里的**所有**图片/媒体引用，把本地文件读进容器并改写成容器内引用。
 *
 * v0.4.7 第 21 批（用户：「嵌入工程文件的图片转移到网页端或者别的地方的时候，无法正常加载」）：
 *   以前这里只用正则扫 `bc-img://file/<编码>` 这一种写法。但从 v0.4.6 起，属性面板选图
 *   写进场景的是 **裸的绝对/相对路径 + `attrs.srcAbs`（权威路径）**（见 renderer/lib/mediaPath.ts），
 *   早就不经过 `bc-img://file/` 了 —— 于是保存时一张图也扫不到：
 *     · 容器里没有 assets/；
 *     · 场景里留着 `D:\我的图\a.png` 这种本机绝对路径。
 *   结果就是"这台机器上看着好好的，换台机器 / 搬到网页端全变空框"。
 *   （连"嵌入项目文件"也救不了：字节进了容器，但元素引用的还是那条本机路径。）
 *
 * 现在的口径（与 mediaPath.ts 一致）：
 *   1. `attrs.srcAbs` 是权威路径，优先用它；没有就看 `attrs.src`；
 *   2. `src` 是相对写法时按 `projectDir` 解析成绝对路径；
 *   3. 打包成功后：`attrs.src` 改写成 `bc-img://asset/<hash>.<ext>`，并**删掉 srcAbs/srcMode**
 *      —— 留着 srcAbs 等于在别的机器上指着一条不存在的路径（渲染优先用 srcAbs）；
 *   4. 场景里已经是 `bc-img://asset/<name>` 的（另存为 / 导出副本 / 从会话草稿来），
 *      按名字从素材缓存把字节补回容器 —— 否则"另存为"出来的工程会丢图；
 *   5. 样式里的 `url(...)`、以及其它字符串里的 `bc-img://file/...` 也一并处理。
 */
export function collectSceneAssets(scene: unknown, opts: { projectDir?: string } = {}): CollectResult {
  const assets: { name: string; data: Buffer; mime?: string }[] = [];
  const missing: string[] = [];
  const packed = new Set<string>(); // 已进 assets 的容器内名字
  const projectDir = String(opts.projectDir ?? '').trim();

  /** 读本地文件 → 写缓存 → 记一份待写进容器的字节，返回容器内引用（失败返回空串） */
  const packFile = (abs: string, mimeHint?: string): string => {
    try {
      if (!abs || !existsSync(abs)) { if (abs) missing.push(abs); return ''; }
      const data = readFileSync(abs);
      const hash = createHash('sha1').update(data).digest('hex').slice(0, 16);
      const ext = (extname(abs).replace('.', '') || 'bin').toLowerCase();
      const name = `${hash}.${ext}`;
      writeCache(name, data);
      if (!packed.has(name)) {
        packed.add(name);
        // name 用容器内名字（= 内容哈希）：与 manifest.assets[].path 一致，也方便去重
        assets.push({ name, data, mime: mimeHint || mimeOfName(abs) });
      }
      return ASSET_PREFIX + name;
    } catch {
      if (abs) missing.push(abs);
      return '';
    }
  };

  /** 场景里已经引用了某个容器内素材 → 把缓存里那份字节带上（打开过工程才会有缓存） */
  const ensureFromCache = (name: string): void => {
    const clean = String(name ?? '').trim();
    if (!clean || clean.includes('..') || clean.includes('/') || clean.includes('\\')) return;
    if (packed.has(clean)) return;
    const full = resolveCachedAsset(clean);
    if (!full) return;
    try {
      const data = readFileSync(full);
      packed.add(clean);
      assets.push({ name: clean, data, mime: mimeOfName(clean) });
    } catch { /* 读不出来就跳过，至少不挡保存 */ }
  };

  /** 把一个 `url(...)` 里的地址换成容器内引用（不是本地文件就原样） */
  const fixCssUrls = (css: string): string => {
    if (!css.includes('url(')) return css;
    return css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (whole, quote: string, url: string) => {
      const v = String(url ?? '').trim();
      if (!v || isAssetRef(v) || isUrlOrData(v)) return whole;
      if (isBcFileRef(v)) {
        let p = v.slice('bc-img://file/'.length);
        try { p = decodeURIComponent(p); } catch { /* 原样 */ }
        const ref = packFile(p);
        return ref ? `url(${quote}${ref}${quote})` : whole;
      }
      if (v.startsWith('#') || v.startsWith('var(')) return whole;
      const abs = isAbsFsPath(v) ? v : (projectDir ? join(projectDir, v) : '');
      const ref = abs ? packFile(abs) : '';
      return ref ? `url(${quote}${ref}${quote})` : whole;
    });
  };

  /** 处理一个元素的 attrs（图片/视频/音频的 src + 权威路径） */
  const fixAttrs = (attrs: unknown): void => {
    if (!attrs || typeof attrs !== 'object') return;
    const a = attrs as Record<string, unknown>;
    const src = String(a.src ?? '').trim();
    const absHint = String(a.srcAbs ?? '').trim();
    if (isAssetRef(src)) { ensureFromCache(assetNameOfRef(src)); return; }
    if (isBcFileRef(src)) {
      let p = src.slice('bc-img://file/'.length);
      try { p = decodeURIComponent(p); } catch { /* 原样 */ }
      const ref = packFile(p);
      if (ref) { a.src = ref; delete a.srcAbs; delete a.srcMode; }
      return;
    }
    if (src && isUrlOrData(src)) return;           // 网址 / base64：不动
    // 权威路径优先（用户写的是相对路径时，srcAbs 才是真地址）
    const cand = absHint && !isUrlOrData(absHint) && !isBcFileRef(absHint) ? absHint : src;
    if (!cand) return;
    const abs = isAbsFsPath(cand) ? cand : (projectDir ? join(projectDir, cand) : '');
    if (!abs) return;                              // 工程未保存又只有相对路径：保持原样，交给下次保存
    const ref = packFile(abs);
    if (ref) { a.src = ref; delete a.srcAbs; delete a.srcMode; }
  };

  /** 递归走元素树（root 与每一页的 root） */
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    fixAttrs(n.attrs);
    // 任何字符串字段里的 url(...)（backgroundImage / 快捷 CSS / 全局 CSS 都可能出现）
    for (const [k, v] of Object.entries(n)) {
      if (typeof v === 'string' && v.includes('url(')) n[k] = fixCssUrls(v);
    }
    const kids = n.children;
    if (Array.isArray(kids)) for (const c of kids) walk(c);
  };

  let nextScene: unknown = scene;
  try {
    nextScene = JSON.parse(JSON.stringify(scene ?? null)) as unknown;
  } catch {
    return { scene, assets, missing, count: 0 };
  }

  try {
    const root = nextScene as { root?: unknown; pages?: { root?: unknown }[]; globalCss?: string; quickCss?: string };
    walk(root.root);
    if (Array.isArray(root.pages)) for (const p of root.pages) walk(p?.root);
    if (typeof root.globalCss === 'string') root.globalCss = fixCssUrls(root.globalCss);
    if (typeof root.quickCss === 'string') root.quickCss = fixCssUrls(root.quickCss);
  } catch { /* 结构不认识就退回下面的正则兜底 */ }

  // 兜底：任何字符串里的老写法 `bc-img://file/<编码>`（样式 / 自定属性 / 表格 CSS 等）
  let json = '';
  try { json = JSON.stringify(nextScene); } catch { return { scene, assets, missing, count: assets.length }; }
  if (json.includes('bc-img://file/')) {
    const map = new Map<string, string>();
    for (const m of json.matchAll(FILE_REF_RE)) {
      const encoded = m[1];
      if (map.has(encoded)) continue;
      let abs = '';
      try { abs = decodeURIComponent(encoded); } catch { abs = encoded; }
      map.set(encoded, packFile(abs));
    }
    let rewritten = json;
    for (const [encoded, name] of map) {
      if (!name) continue;
      rewritten = rewritten.split(`bc-img://file/${encoded}`).join(name);
    }
    try { nextScene = JSON.parse(rewritten); } catch { /* 保留结构化结果 */ }
  }

  // 最后再扫一遍"已经是容器内引用"的：另存为 / 导出副本时把字节补回容器
  try {
    const text = JSON.stringify(nextScene);
    for (const m of text.matchAll(ASSET_REF_RE)) ensureFromCache(m[1]);
  } catch { /* 忽略 */ }

  return { scene: nextScene, assets, missing, count: assets.length };
}

/**
 * 打开工程时把容器里的 assets/ 解到缓存目录，让 `bc-img://asset/...` 能被协议读到。
 * 已存在的跳过（内容哈希 = 幂等）。
 *
 * v0.4.5：加了 `onProgress(done, total)` 回调 —— 启动加载页要显示**真实进度**，
 * 而"解包素材"正是一个大工程最耗时、也是唯一能分步计数的一段。
 */
export function extractProjectAssets(
  projectPath: string,
  manifest?: ProjectManifest | null,
  onProgress?: (done: number, total: number) => void
): number {
  const list = manifest?.assets ?? [];
  if (list.length === 0) { onProgress?.(0, 0); return 0; }
  const dir = assetCacheDir();
  let n = 0;
  for (let i = 0; i < list.length; i += 1) {
    const a = list[i];
    const name = String(a.path || '').replace(/^assets\//, '');
    if (name) {
      const target = join(dir, name);
      if (!existsSync(target)) {
        const buf = readAsset(projectPath, a.path);
        if (buf) {
          try {
            writeFileSync(target, buf);
            n += 1;
          } catch { /* 单个失败不影响其它 */ }
        }
      }
    }
    // 每 4 个报一次，够顺滑又不会把 IPC 打爆
    const done = i + 1;
    if (onProgress && (done % 4 === 0 || done === list.length)) onProgress(done, list.length);
  }
  onProgress?.(list.length, list.length);
  return n;
}

/** 协议里 `bc-img://asset/<name>` → 缓存里的绝对路径（不存在返回 null） */
export function resolveCachedAsset(name: string): string | null {
  const clean = String(name || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return null;
  // v0.4.7 第 23 批（方案 R）：注册的项目素材（file / global 源）直接返回源文件路径，不复制进缓存
  const registered = lookupRegisteredAssetPath(clean);
  if (registered) return registered;
  // 全局素材零复制：全局注册表里的源文件优先于旧缓存副本
  const globalSrc = resolveGlobalAssetPath(clean);
  if (globalSrc) return globalSrc;
  const p = join(assetCacheDir(), clean);
  return existsSync(p) ? p : null;
}

// ============================================================================
// 素材库（v0.4.5）：把缓存目录里的素材列出来给界面用
// ============================================================================
export interface CachedAsset {
  /** 缓存里的文件名（内容哈希 + 扩展名）——**工程引用与删除都用它** */
  name: string;
  /** 原始文件名（给人看的；旧素材没有元数据时等于 name） */
  originalName: string;
  /** 界面显示名（同名不同内容带「 (2)」序号） */
  displayName: string;
  /** 直接能放进 src / background-image 的地址 */
  url: string;
  /** v0.4.5：缩略图地址（图片才有；没有则为 null → 界面用原图兜底） */
  thumbUrl?: string | null;
  bytes: number;
  mtime: string;
  kind: 'image' | 'video' | 'audio' | 'other';
  /** v0.4.7 第 23 批（收尾）：全局素材也是源引用 —— file=用户源文件，legacy=旧版缓存副本 */
  sourceKind?: 'file' | 'legacy';
  sourcePath?: string;
  missing?: boolean;
}

function kindOfName(name: string): CachedAsset['kind'] {
  const ext = (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]) ?? '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'ogv', 'ogg', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'flac', 'm4a', 'aac', 'opus'].includes(ext)) return 'audio';
  return 'other';
}

/** 列出素材缓存里的文件（新的在前）。图片会附带缩略图地址（v0.4.5，避免首屏解码全尺寸原图） */
export function listAssetCache(): CachedAsset[] {
  try {
    // v0.4.7 第 23 批（收尾）：全局素材库不再等于 data/cache/assets 目录，而是 global-assets.json 注册表。
    const records: GlobalAssetRecord[] = listGlobalAssetRecords();
    const rows = records.map((r) => {
      const src = resolveGlobalAssetPath(r.name);
      let bytes = r.bytes;
      let mtime = r.mtime;
      try { if (src) { const st = statSync(src); bytes = st.size; mtime = st.mtime.toISOString(); } } catch { /* 用记录值 */ }
      return {
        name: r.name,
        bytes,
        mtime,
        kind: kindOfName(r.name),
        sourceKind: r.sourceKind,
        sourcePath: r.sourcePath,
        missing: !src
      };
    });
    const meta = readAssetMeta();
    // 旧素材没有元数据时用文件 mtime 当"导入时间"，同名序号的先后才稳定
    const keys = rows.map((r) => r.name);
    for (const r of rows) if (!meta[r.name]?.importedAt) meta[r.name] = { ...meta[r.name], importedAt: r.mtime };
    const display = withDisplayNames(keys, meta);
    const out: CachedAsset[] = rows.map((r) => ({
      name: r.name,
      // ⚠ 这里**不能**回落成磁盘名：哈希名不该出现在任何给人看的字段里（第 16 批）
      originalName: String(meta[r.name]?.originalName || '').trim() || (looksHashed(r.name) ? '' : r.name),
      displayName: display.get(r.name) || r.name,
      url: `${ASSET_PREFIX}${r.name}`,
      thumbUrl: r.kind === 'image' && !r.missing ? assetThumbUrl(r.name) : null,
      bytes: r.bytes,
      mtime: r.mtime,
      kind: r.kind,
      sourceKind: r.sourceKind,
      sourcePath: r.sourcePath,
      missing: r.missing
    }));
    return out.sort((a, b) => b.mtime.localeCompare(a.mtime));
  } catch {
    return [];
  }
}

// ============================================================================
// 素材缩略图磁盘缓存（v0.4.5 第 10 批）
// ----------------------------------------------------------------------------
// 用户反馈：「现在动不动一个视频占用很大的内容，要优化」「素材库首屏还是会卡」。
//
// 素材库网格以前直接 `<img src="bc-img://asset/...">` 加载**原图**：
// 50 张 4K 图 = 50 次全尺寸解码（每张约 33MB RGBA），一进素材页就吃掉 1.5GB+。
// 网格里每张缩略图实际只显示 62px 高。
//
// 现在：主进程用 Electron 的 nativeImage 生成一张 256px 的 webp 缩略图，
// 存到 data/cache/thumbs/<原文件名>.<尺寸>.webp，界面加载缩略图 URL。
//   · 缩略图只生成一次（内容哈希命名 → 原图变了名字就变了，天然不会过期）；
//   · 生成失败（损坏文件 / 不支持的格式）就回退用原图，绝不因此让素材"消失"。
// ============================================================================
const THUMB_SIZE = 256;

export function thumbCacheDir(): string {
  const dir = join(dataRoot(), 'cache', 'thumbs');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** 这个素材在缩略图缓存里的文件名（带尺寸，便于将来换尺寸时并存）。
 *  实际编码是 JPEG（nativeImage 直接吐 JPEG 字节，体积最小），所以扩展名用 .jpg，别写 .webp。 */
export function thumbNameOf(assetName: string): string {
  return `${String(assetName).replace(/\.[^.]+$/, '')}.${THUMB_SIZE}.jpg`;
}

/** 协议层用：`bc-img://asset/<name>` → 缩略图文件的绝对路径（不存在返回 null） */
export function resolveThumbPath(assetName: string): string | null {
  try {
    const clean = String(assetName || '').replace(/^\/+/, '');
    if (!clean || clean.includes('..')) return null;
    const p = join(thumbCacheDir(), thumbNameOf(clean));
    return existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/**
 * 取（必要时生成）某个图片素材的缩略图。
 * 返回可直接给 `<img src>` 的 URL；返回 null 表示"没有缩略图，请用原图"。
 */
export function assetThumbUrl(assetName: string): string | null {
  try {
    const clean = String(assetName || '').replace(/^\/+/, '');
    if (!clean || clean.includes('..')) return null;
    const src = resolveCachedAsset(clean);
    if (!src) return null;
    // 只给图片做缩略图（视频/音频没有可解码的静态帧）
    if (kindOfName(clean) !== 'image') return null;
    const target = join(thumbCacheDir(), thumbNameOf(clean));
    if (existsSync(target)) return `${ASSET_PREFIX}${clean}?thumb=${THUMB_SIZE}`;
    const img = nativeImage.createFromPath(src);
    if (img.isEmpty()) return null;
    const size = img.getSize();
    // v0.4.7 第 23 批：动图（gif / 动态 webp）即使原图很小也要生成静态首帧缩略图 ——
    // 素材卡平时只显示静态缩略图，鼠标悬停才换回原图播放（见 AssetThumb）。
    const animated = /\.(gif|webp|apng)$/i.test(clean);
    // 原图本来就比缩略图小 → 没必要再生成（直接用原图更清晰）
    if (!animated && size.width <= THUMB_SIZE && size.height <= THUMB_SIZE) return null;
    const ratio = Math.min(THUMB_SIZE / size.width, THUMB_SIZE / size.height);
    const resized = img.resize({
      width: Math.max(1, Math.round(size.width * ratio)),
      height: Math.max(1, Math.round(size.height * ratio)),
      quality: 'good'
    });
    const buf = resized.toJPEG(82);
    if (!buf || buf.length === 0) return null;
    writeFileSync(target, buf);
    return `${ASSET_PREFIX}${clean}?thumb=${THUMB_SIZE}`;
  } catch {
    return null;   // 任何失败都回退原图
  }
}

/** 缩略图缓存占用（给存储面板统计 / 清理用） */
export function thumbCacheBytes(): number {
  const dir = thumbCacheDir();
  if (!existsSync(dir)) return 0;
  let total = 0;
  try {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (!f.isFile()) continue;
      try { total += statSync(join(dir, f.name)).size; } catch { /* 忽略 */ }
    }
  } catch { /* 忽略 */ }
  return total;
}

/** 清空缩略图缓存（可再生成，安全） */
export function clearThumbCache(): number {
  const dir = thumbCacheDir();
  if (!existsSync(dir)) return 0;
  let freed = 0;
  try {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (!f.isFile()) continue;
      const full = join(dir, f.name);
      try { freed += statSync(full).size; unlinkSync(full); } catch { /* 忽略 */ }
    }
  } catch { /* 忽略 */ }
  return freed;
}

/** 把一个本地文件收进素材缓存（内容哈希命名，天然去重），返回它在库里的条目 */
export function importAssetToCache(srcPath: string): CachedAsset | null {
  try {
    if (!srcPath || !existsSync(srcPath)) return null;
    // v0.4.7 第 23 批（收尾）：全局素材也零复制 —— 只读一遍算哈希，登记源文件路径，不写 cache/assets。
    const rec = registerGlobalAssetFile(srcPath);
    if (!rec) return null;
    rememberOriginalName(rec.name, rec.originalName || basename(srcPath));
    const st = statSync(srcPath);
    const meta = readAssetMeta();
    return {
      name: rec.name,
      originalName: String(meta[rec.name]?.originalName || '').trim() || basename(srcPath),
      displayName: String(meta[rec.name]?.originalName || '').trim() || basename(srcPath),
      url: `${ASSET_PREFIX}${rec.name}`,
      bytes: st.size,
      mtime: st.mtime.toISOString(),
      kind: kindOfName(rec.name),
      sourceKind: 'file',
      sourcePath: rec.sourcePath
    };
  } catch {
    return null;
  }
}

/**
 * v0.4.7 第 6 轮：直接保存一段字节进素材缓存（HTML 导入用：base64 图片、外链图片、字体、音视频）。
 * 与 importAssetToCache 一样按 sha1 命名、天然去重；originalName 记进 sidecar 供素材栏展示。
 */
export function saveAssetBuffer(data: Buffer, ext = 'bin', originalName = ''): CachedAsset | null {
  try {
    if (!data || data.length === 0) return null;
    const safeExt = String(ext || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const hash = createHash('sha1').update(data).digest('hex').slice(0, 16);
    const name = `${hash}.${safeExt}`;
    const existed = existsSync(join(assetCacheDir(), name));
    writeCache(name, data);
    if (!existed && originalName) rememberOriginalName(name, originalName);
    const meta = readAssetMeta();
    const shown = String(meta[name]?.originalName || '').trim() || originalName || name;
    return {
      name,
      originalName: shown,
      displayName: shown,
      url: `${ASSET_PREFIX}${name}`,
      bytes: data.length,
      mtime: new Date().toISOString(),
      kind: kindOfName(name)
    };
  } catch {
    return null;
  }
}

/**
 * 从素材库里删掉一个素材（v0.4.7 第 8 批，素材面板右键删除用）。
 *
 * 只删**缓存文件 + 它的缩略图**：工程容器（.bcproj）里那份不受影响 ——
 * 下次保存工程时如果还有元素引用它，会被重新收集回来（引用已由界面先清空）。
 * 名字走白名单校验（只允许 cache/assets 下的纯文件名），避免路径穿越。
 */
export function deleteCachedAsset(name: string): { ok: boolean; error?: string } {
  try {
    const clean = String(name ?? '').replace(/^\/+/, '').trim();
    if (!clean) return { ok: false, error: '素材名为空' };
    if (clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
      return { ok: false, error: '素材名不合法' };
    }
    // v0.4.7 第 23 批（收尾）：全局素材也是源引用 —— 从库里删除只删注册记录，
    // **绝不删用户的源文件**；只有旧版留下的应用缓存副本（legacy）才删那份缓存。
    if (getGlobalAssetRecord(clean)) {
      const r = removeGlobalAsset(clean);
      if (!r.ok) return r;
    } else {
      const dir = assetCacheDir();
      const file = join(dir, clean);
      if (existsSync(file)) unlinkSync(file);
    }
    // v0.4.7 第 15 批：元数据跟着删，否则下次导入同名文件会继承一条过期别名
    forgetOriginalName(clean);
    // 缩略图是可再生的附属文件：跟着一起删，免得留下孤儿
    try {
      const thumb = join(thumbCacheDir(), thumbNameOf(clean));
      if (existsSync(thumb)) unlinkSync(thumb);
    } catch { /* 缩略图删不掉不影响主流程 */ }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e) };
  }
}

/**
 * v0.4.7 第 23 批收尾：把一个本地文件「描述成项目素材」（只算指纹，不写任何缓存、不进全局库）。
 * 用于「导入到当前项目」—— 素材只在项目里登记源引用，全局库完全不受影响。
 */
export function describeLocalAsset(srcPath: string): {
  name: string; originalName: string; originalPath: string; hash: string;
  bytes: number; mtime: string; kind: CachedAsset['kind']; url: string; mime: string;
} | null {
  try {
    const p = String(srcPath || '');
    if (!p || !existsSync(p)) return null;
    const st = statSync(p);
    if (!st.isFile()) return null;
    const data = readFileSync(p);
    const hash = createHash('sha1').update(data).digest('hex').slice(0, 16);
    const ext = (extname(p).replace('.', '') || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const name = `${hash}.${ext}`;
    return {
      name, originalName: basename(p), originalPath: p, hash, bytes: st.size,
      mtime: st.mtime.toISOString(), kind: kindOfName(name), url: `${ASSET_PREFIX}${name}`, mime: mimeOfName(name)
    };
  } catch { return null; }
}
