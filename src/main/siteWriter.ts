// ============================================================================
// BlockCanvas · 「网站文件夹」的写盘逻辑（v0.4.7 第 18 批，从 ipc/export.ts 拆出）
// ----------------------------------------------------------------------------
// 为什么拆：`ipc/export.ts` 涨到 570+ 行，`probe-arch` 的「ipc/ 下每个文件 ≤400 行」
// 当场变红。而且这块逻辑（清单式覆盖 / 素材落位 / 逐页相对路径）是**独立的领域**，
// 和"弹目录对话框 + 记导出目录 + 起任务"是两件事，拆开后各自都好读。
//
// 三条行为（对应需求清单第 18 批 2.4~2.6，改之前先读）：
//   1. **覆盖 = 按清单删**：导出目录里写 `.bc-site.json`（本次写出的相对路径），
//      下次导出只删清单里的文件，再清掉因此变空的目录 —— 用户自己放的文件绝不动。
//   2. **素材按页算相对路径**：页面进了子目录，引用要写 `../assets/x.png`。
//   3. **同名文件区分归属**：上一次导出写过的同名文件直接覆盖；清单里没有的（= 用户自己的）
//      加序号，绝不覆盖。
// ============================================================================
import { join, basename, dirname, relative as relativePath, isAbsolute as isAbsolutePath } from 'node:path';
import { writeFileSync, readFileSync, existsSync, mkdirSync, copyFileSync, rmSync, readdirSync, rmdirSync } from 'node:fs';
import { resolveCachedAsset } from './assets';
import { normalizeRelPath, relLink, assetRelPath, type AssetKind, type SiteConfig } from '../shared/siteMap';

/** 导出目录里的"我方文件清单"文件名 */
const SITE_MANIFEST = '.bc-site.json';

function readSiteManifest(outDir: string): string[] {
  try {
    const raw = JSON.parse(readFileSync(join(outDir, SITE_MANIFEST), 'utf-8'));
    return Array.isArray(raw?.files) ? raw.files.map((x: unknown) => String(x)) : [];
  } catch {
    return [];
  }
}

/** 删掉上次导出写过的文件（只删清单内、且确实在 outDir 里面的） */
function cleanPreviousExport(outDir: string): { deleted: number; known: Set<string> } {
  const files = readSiteManifest(outDir);
  const known = new Set(files);
  let deleted = 0;
  for (const rel of files) {
    const clean = normalizeRelPath(rel, { fallback: '' });
    if (!clean) continue;
    const abs = join(outDir, clean);
    if (!abs.startsWith(outDir)) continue; // 防手改清单删到外部文件
    try {
      if (existsSync(abs)) {
        rmSync(abs, { force: true });
        deleted += 1;
      }
    } catch { /* 删不掉就留着，后面写新文件时会覆盖 */ }
  }
  return { deleted, known };
}

/** 清掉因为删文件而变空的子目录（根目录本身不动） */
function pruneEmptyDirs(dir: string, keep = dir): void {
  let entries: import('node:fs').Dirent[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) if (e.isDirectory()) pruneEmptyDirs(join(dir, e.name), keep);
  if (dir !== keep) {
    try {
      if (readdirSync(dir).length === 0) rmdirSync(dir);
    } catch { /* 忽略 */ }
  }
}

/** 扩展名 → 素材种类（决定 `assetByKind` 时的子目录） */
function kindOfExt(p: string): AssetKind {
  const ext = (p.match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
  if (/^\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(ext)) return 'image';
  if (/^\.(mp4|webm|ogv|mov|mkv|m4v)$/.test(ext)) return 'video';
  if (/^\.(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(ext)) return 'audio';
  return 'file';
}

const MEDIA_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/opus'
};

function mediaMimeOf(p: string): string {
  const ext = (p.match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
  return MEDIA_MIME[ext] ?? 'application/octet-stream';
}

/** 把一个媒体引用解析成本机真实文件路径（bc-img:// / 绝对 / 相对都吃） */
function resolveMediaFile(raw: string, projectDir: string): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^bc-img:\/\//i.test(s)) {
    const kind = (s.match(/^bc-img:\/\/(asset|file)\//i) || [])[1] || 'file';
    const enc = s.replace(/^bc-img:\/\/(asset|file)\//i, '');
    try {
      const dec = decodeURIComponent(enc);
      if (kind === 'asset') return resolveCachedAsset(dec) || '';
      return existsSync(dec) ? dec : '';
    } catch {
      return '';
    }
  }
  if (/^file:\/\//i.test(s)) {
    try {
      const p = decodeURIComponent(s.replace(/^file:\/\/\/?/i, ''));
      return existsSync(p) ? p : '';
    } catch { return ''; }
  }
  if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('\\\\') || s.startsWith('/')) {
    return existsSync(s) ? s : '';
  }
  if (projectDir) {
    const p = join(projectDir, s.replace(/^\.\//, ''));
    if (existsSync(p)) return p;
  }
  return '';
}

/** 文件 → 相对 baseDir 的写法（跨盘符时 crossDrive=true） */
function toRelFromPath(file: string, baseDir: string): { rel: string; crossDrive: boolean } {
  try {
    const r = relativePath(baseDir, file).replace(/\\/g, '/');
    if (r.startsWith('..') && isAbsolutePath(r)) return { rel: file, crossDrive: true };
    return { rel: r, crossDrive: false };
  } catch {
    return { rel: file, crossDrive: true };
  }
}

/** 在目标目录里取一个不冲突的文件名（a.png → a-2.png） */
function uniqueFileName(dir: string, name: string): string {
  const base = basename(name);
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let candidate = base;
  let i = 2;
  while (existsSync(join(dir, candidate))) {
    candidate = `${stem}-${i}${ext}`;
    i += 1;
    if (i > 999) break;
  }
  return candidate;
}

export interface SiteOutPage {
  id: string;
  /** 导出相对路径（绝对不许以 `/` 开头或含 `..`；调用方已归一化） */
  path: string;
  html: string;
}

export interface SiteWriteArgs {
  outDir: string;
  /** 工程文件所在目录（解析相对引用的兜底） */
  projectDir: string;
  projectName: string;
  site: SiteConfig;
  /** false = 不清理上次导出的文件 */
  clean: boolean;
  pages: SiteOutPage[];
  /** 进度回调（接到主进程任务条上） */
  onProgress?: (p: { detail?: string; pct?: number; total?: number }) => void;
  /** 顺手存工程副本（返回落盘路径，空串 = 没存） */
  writeProjectCopy?: (outDir: string) => string;
}

export interface SiteWriteResult {
  files: string[];
  htmlPath: string;
  copied: number;
  crossDrive: number;
  cleaned: number;
  inlined: number;
  projectPath: string;
}

export async function writeSiteFolder(args: SiteWriteArgs): Promise<SiteWriteResult> {
  const { outDir, projectDir, projectName, site, clean, pages, onProgress, writeProjectCopy } = args;
  mkdirSync(outDir, { recursive: true });

  /** 上次导出写过的相对路径（"覆盖旧内容"只删这些） */
  const previous = clean ? cleanPreviousExport(outDir) : { deleted: 0, known: new Set<string>() };
  if (previous.deleted > 0) onProgress?.({ detail: `已清理上次导出的 ${previous.deleted} 个文件…`, pct: 3 });

  /** 本次写出的相对路径（最后写成清单） */
  const writtenRel: string[] = [];
  const writeRel = (rel: string, content: string) => {
    const cleanRel = normalizeRelPath(rel, { fallback: 'index.html' });
    const abs = join(outDir, cleanRel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf-8');
    writtenRel.push(cleanRel);
    return abs;
  };

  // ① 收集所有页面里的本地媒体引用（多页共享一份素材清单，避免同一张图拷两遍）
  const refs = new Set<string>();
  for (const p of pages) {
    for (const m of p.html.matchAll(/(?:bc-img:\/\/(?:asset|file)\/[^"'\\\s)]+)/g)) refs.add(m[0]);
  }
  const total = refs.size;
  onProgress?.({
    detail: total > 0 ? `正在处理 ${total} 个媒体文件…` : '正在写入 HTML…',
    pct: 5,
    total
  });

  const htmlByPage = pages.map((p) => p.html);
  const copiedByFile = new Map<string, string>();
  /** 引用 → 导出根下的相对路径（空 = 保持原样） */
  const destByRef = new Map<string, string>();
  /**
   * 「不导出素材文件」时把素材就地内联成 data URI。
   * 为什么不保持原引用：`bc-img://` 出了本程序就是死链 —— 用户说"不导出素材"的意思是
   * "别多出一堆文件"，不是"让网页整页破图"。
   */
  const inlineByRef = new Map<string, string>();
  let copied = 0;
  let crossDrive = 0;
  let idx = 0;
  for (const ref of refs) {
    idx += 1;
    onProgress?.({
      detail: `正在处理媒体 ${idx}/${total}…`,
      pct: 5 + Math.round((idx / Math.max(1, total)) * 80)
    });
    const file = resolveMediaFile(ref, projectDir);
    if (!file || !existsSync(file)) continue;
    const rel = toRelFromPath(file, outDir);
    if (rel.crossDrive) crossDrive += 1;
    if (!site.includeAssets) {
      try {
        const buf = readFileSync(file);
        inlineByRef.set(ref, `data:${mediaMimeOf(file)};base64,${buf.toString('base64')}`);
      } catch { /* 读不到就算了 */ }
      continue;
    }
    let destRel = copiedByFile.get(file) || '';
    if (!destRel) {
      let want = assetRelPath(site, kindOfExt(file), basename(file));
      const abs = join(outDir, want);
      mkdirSync(dirname(abs), { recursive: true });
      if (existsSync(abs) && !previous.known.has(want)) {
        want = `${want.slice(0, want.lastIndexOf('/') + 1)}${uniqueFileName(dirname(abs), basename(file))}`;
      }
      try {
        const dest = join(outDir, want);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(file, dest);
        destRel = want;
        copiedByFile.set(file, destRel);
        if (!writtenRel.includes(want)) writtenRel.push(want);
        copied += 1;
      } catch {
        // 拷不过去就退回内联（宁可文件大，也不破图）
        try {
          const buf = readFileSync(file);
          inlineByRef.set(ref, `data:${mediaMimeOf(file)};base64,${buf.toString('base64')}`);
        } catch { /* 彻底读不到就保持原样 */ }
        continue;
      }
    }
    destByRef.set(ref, destRel);
  }

  onProgress?.({ detail: '正在写入 HTML 文件…', pct: 88 });
  // ② 逐页写：素材引用按**这一页自己的目录**算相对路径
  const written: string[] = [];
  pages.forEach((p, i) => {
    let h = htmlByPage[i];
    for (const [ref, rel] of destByRef) h = h.split(ref).join(relLink(p.path, rel));
    for (const [ref, uri] of inlineByRef) h = h.split(ref).join(uri);
    written.push(writeRel(p.path, h));
  });

  // ③ 工程副本（老行为保留：HTML + bcproj 双写）
  let savedProject = '';
  if (writeProjectCopy) {
    onProgress?.({ detail: '正在保存工程副本…', pct: 94 });
    try { savedProject = writeProjectCopy(outDir); } catch { /* 失败不影响网页导出 */ }
  }

  // ④ prune + 写清单（顺序：先清空目录再写清单；清单本身不列进自己的 files）
  try {
    if (previous.deleted > 0) pruneEmptyDirs(outDir);
  } catch { /* 忽略 */ }
  try {
    const manifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      project: projectName,
      assetDir: site.assetDir,
      includeAssets: site.includeAssets,
      files: [...new Set(writtenRel)].sort()
    };
    writeFileSync(join(outDir, SITE_MANIFEST), JSON.stringify(manifest, null, 2), 'utf-8');
  } catch { /* 清单元信息失败不影响导出 */ }

  return {
    files: written,
    htmlPath: written[0],
    copied,
    crossDrive,
    cleaned: previous.deleted,
    inlined: inlineByRef.size,
    projectPath: savedProject
  };
}