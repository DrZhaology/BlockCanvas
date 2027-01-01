// BlockCanvas · 全局素材「零复制引用」注册表（v0.4.7 第 23 批 · 收尾）
//
// 为什么单独一份：以前全局素材库 = data/cache/assets 目录本身，手动添加一张图就复制一份；
// 用户要求全局素材也不要多占空间，直接追溯源文件（与项目素材方案 R 同一口径）。
//
// 现在：
//   · 新添加的全局素材只记「源路径 + 指纹 + 原名」，不复制字节；
//   · 读取 / 缩略图 / 导出都直接从源文件读；
//   · 从全局库「删除」只删注册记录，**绝不删用户的源文件**；
//   · 旧版本已经复制进 data/cache/assets 的素材，第一次启动时迁移成 sourceKind:'legacy'
//     的兼容记录（不做任何磁盘删除，旧卡片仍能看到、能继续用）。
// ============================================================================
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { dataRoot } from './userData';

export interface GlobalAssetRecord {
  name: string;
  /** 源文件绝对路径（sourceKind:'legacy' 时是旧缓存副本路径） */
  sourcePath: string;
  sourceKind: 'file' | 'legacy';
  originalName: string;
  importedAt: string;
  bytes: number;
  mtime: string;
  hash?: string;
}

interface GlobalStore {
  version: 1;
  items: Record<string, GlobalAssetRecord>;
}

let cache: GlobalStore | null = null;

function storePath(): string {
  return join(dataRoot(), 'global-assets.json');
}

function cacheAssetsDir(): string {
  return join(dataRoot(), 'cache', 'assets');
}

function metaPath(): string {
  return join(dataRoot(), 'cache', 'assets-meta.json');
}

function looksHashed(name: string): boolean {
  return /^[0-9a-f]{16}(\.[a-z0-9]+)?$/i.test(name) || /^[0-9a-f]{16}-c\d+\.[a-z0-9]+$/i.test(name);
}

function readLegacyMeta(): Record<string, { originalName?: string; importedAt?: string }> {
  try {
    if (!existsSync(metaPath())) return {};
    const raw = JSON.parse(readFileSync(metaPath(), 'utf-8')) as unknown;
    return raw && typeof raw === 'object' ? raw as Record<string, { originalName?: string; importedAt?: string }> : {};
  } catch { return {}; }
}

function writeStore(): void {
  try {
    mkdirSync(dataRoot(), { recursive: true });
    writeFileSync(storePath(), JSON.stringify(cache ?? { version: 1, items: {} }, null, 2), 'utf-8');
  } catch { /* 写失败不丢当前进程内的记录 */ }
}

/** 第一次运行：把旧缓存里「有原始文件名元数据」的素材登记为兼容记录（不删除任何文件）。 */
function migrateLegacy(): GlobalStore {
  const items: Record<string, GlobalAssetRecord> = {};
  const dir = cacheAssetsDir();
  const meta = readLegacyMeta();
  try {
    if (existsSync(dir)) {
      for (const f of readdirSync(dir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        const m = meta[f.name];
        // 没有原始文件名元数据的缓存文件多半是老工程解包出来的项目素材，不迁进全局库
        if (!m?.originalName && looksHashed(f.name)) continue;
        try {
          const full = join(dir, f.name);
          const st = statSync(full);
          items[f.name] = {
            name: f.name,
            sourcePath: full,
            sourceKind: 'legacy',
            originalName: String(m?.originalName || f.name),
            importedAt: String(m?.importedAt || st.mtime.toISOString()),
            bytes: st.size,
            mtime: st.mtime.toISOString()
          };
        } catch { /* 单个失败跳过 */ }
      }
    }
  } catch { /* 读目录失败就按空库启动 */ }
  return { version: 1, items };
}

function load(): GlobalStore {
  if (cache) return cache;
  try {
    if (existsSync(storePath())) {
      const raw = JSON.parse(readFileSync(storePath(), 'utf-8')) as Partial<GlobalStore>;
      if (raw && raw.items && typeof raw.items === 'object') {
        cache = { version: 1, items: raw.items as Record<string, GlobalAssetRecord> };
        return cache;
      }
    }
  } catch { /* 损坏时重建（不删原文件） */ }
  cache = migrateLegacy();
  writeStore();
  return cache;
}

/** 给素材名对应的扩展名挑一个 MIME（只用于协议响应，未知回落 octet-stream） */
const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg'
};
export function globalMimeOf(name: string): string {
  const ext = (String(name || '').match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

/** 列出全局素材记录（含暂时缺失的，交给界面显示缺失卡片） */
export function listGlobalAssetRecords(): GlobalAssetRecord[] {
  return Object.values(load().items);
}

export function getGlobalAssetRecord(name: string): GlobalAssetRecord | undefined {
  return load().items[String(name || '')];
}

/** 全局素材的可用源路径（文件不存在返回 null） */
export function resolveGlobalAssetPath(name: string): string | null {
  const rec = getGlobalAssetRecord(name);
  if (!rec) return null;
  try { return rec.sourcePath && existsSync(rec.sourcePath) ? rec.sourcePath : null; } catch { return null; }
}

function safeExtOf(p: string): string {
  return (extname(p).replace('.', '') || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
}

/**
 * 把一个本地文件登记为全局素材（零复制）。
 * 同一内容重复添加 → 更新源路径；如果旧记录是遗留缓存副本且已复制过，顺手把那份**应用缓存副本**删掉，
 * 节省空间（用户源文件永远不动；删除缓存前已经把注册表指向了新的源文件）。
 */
export function registerGlobalAssetFile(srcPath: string, opts: { originalName?: string; sourceKind?: 'file' | 'legacy' } = {}): GlobalAssetRecord | null {
  try {
    const p = String(srcPath || '');
    if (!p || !existsSync(p)) return null;
    const st = statSync(p);
    if (!st.isFile()) return null;
    const data = readFileSync(p);
    const hash = createHash('sha1').update(data).digest('hex').slice(0, 16);
    const ext = safeExtOf(p);
    const name = `${hash}.${ext}`;
    const store = load();
    const prev = store.items[name];
    const kind = opts.sourceKind || 'file';
    const rec: GlobalAssetRecord = {
      name,
      sourcePath: p,
      sourceKind: kind,
      originalName: String(opts.originalName || prev?.originalName || basename(p)),
      importedAt: prev?.importedAt || new Date().toISOString(),
      bytes: st.size,
      mtime: st.mtime.toISOString(),
      hash
    };
    store.items[name] = rec;
    writeStore();
    // 旧缓存副本已被新的源引用取代 → 删缓存副本，避免同一内容占两份
    if (prev && prev.sourceKind === 'legacy' && prev.sourcePath && prev.sourcePath !== p) {
      try {
        const legacyCache = join(cacheAssetsDir(), name);
        if (prev.sourcePath === legacyCache && existsSync(legacyCache)) unlinkSync(legacyCache);
      } catch { /* 删不掉也不影响源引用 */ }
    }
    return rec;
  } catch { return null; }
}

/** 应用自己生成的新素材（压缩副本等）→ 仍需落盘，记成 legacy 类型（不算用户源文件） */
export function registerGlobalGeneratedFile(cacheFilePath: string, originalName?: string): GlobalAssetRecord | null {
  return registerGlobalAssetFile(cacheFilePath, { originalName, sourceKind: 'legacy' });
}

/** 改指到新的源文件（缺失后手动重新定位用） */
export function updateGlobalAssetSource(name: string, newPath: string): GlobalAssetRecord | null {
  const store = load();
  const rec = store.items[name];
  if (!rec) return null;
  try {
    const p = String(newPath || '');
    if (!p || !existsSync(p)) return null;
    const st = statSync(p);
    const data = readFileSync(p);
    const hash = createHash('sha1').update(data).digest('hex').slice(0, 16);
    if (hash !== (rec.hash || name.split('.')[0])) return null; // 内容不一致 → 不冒充同一份素材
    rec.sourcePath = p;
    rec.sourceKind = 'file';
    rec.bytes = st.size;
    rec.mtime = st.mtime.toISOString();
    writeStore();
    return rec;
  } catch { return null; }
}

/** 从全局库移除（只删注册记录；legacy 兼容缓存副本才删应用生成的那份文件） */
export function removeGlobalAsset(name: string): { ok: boolean; error?: string; removedSource?: boolean } {
  const store = load();
  const rec = store.items[name];
  if (!rec) return { ok: false, error: '这个素材已经不在全局库里了' };
  delete store.items[name];
  writeStore();
  let removedSource = false;
  if (rec.sourceKind === 'legacy') {
    try {
      const legacy = join(cacheAssetsDir(), name);
      if (rec.sourcePath === legacy && existsSync(legacy)) { unlinkSync(legacy); removedSource = true; }
    } catch { /* 忽略 */ }
  }
  return { ok: true, removedSource };
}

/** 清理旧记录：文件已经不在了（只用于测试/诊断，不影响主流程） */
export function globalAssetExists(name: string): boolean {
  return Boolean(resolveGlobalAssetPath(name));
}
