// ============================================================================
// BlockCanvas · 「网站文件夹」的写盘逻辑（v0.4.7 第 18 批，从 ipc/export.ts 拆出）
// ----------------------------------------------------------------------------
// 为什么拆：`ipc/export.ts` 涨到 570+ 行，`probe-arch` 的「ipc/ 下每个文件 ≤400 行」
// 当场变红。而且这块逻辑（清单式覆盖 / 素材落位 / 逐页相对路径）是**独立的领域**，
// 和"弹目录对话框 + 记导出目录 + 起任务"是两件事，拆开后各自都好读。
//
// 三条行为（对应需求清单第 18 批 2.4~2.6，改之前先读）：
//   1. **覆盖 = 按工程里的清单删**（v0.4.8）：导出清单存进工程文件（scene.site.lastExportFiles），
//      导出目录本身保持干净（不再写 `.bc-site.json` / `.bcproj`）；
//      下次导出只删清单里的文件，再清掉因此变空的目录 —— 用户自己放的文件绝不动。
//   2. **素材按页算相对路径**：页面进了子目录，引用要写 `../assets/x.png`。
//   3. **同名文件区分归属**：上一次导出写过的同名文件直接覆盖；清单里没有的（= 用户自己的）
//      加序号，绝不覆盖。
// ============================================================================
import { join, basename, dirname, relative as relativePath, isAbsolute as isAbsolutePath } from 'node:path';
import { writeFileSync, readFileSync, existsSync, mkdirSync, copyFileSync, rmSync, readdirSync, rmdirSync, statSync } from 'node:fs';
import { resolveCachedAsset } from './assets';
import { readRegisteredAssetBytes, assetNameOfRef } from './assetRegistry';
import {
  normalizeRelPath, normalizeDirPath, relLink, assetRelPath,
  type AssetKind, type SiteConfig, type SiteFile
} from '../shared/siteMap';

/** 旧版本留在导出目录里的"我方文件清单"文件名（只读兼容，新版不再写；遇到会顺手清掉） */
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
function cleanPreviousExport(outDir: string, files: string[]): { deleted: number; known: Set<string> } {
  const known = new Set(files);
  let deleted = 0;
  for (const rel of files) {
    const clean = normalizeRelPath(rel, { fallback: '' });
    if (!clean) continue;
    const abs = join(outDir, clean);
    if (!abs.startsWith(outDir)) continue; // 防手改清单删到外部文件
    try {
      if (!existsSync(abs)) continue;
      /**
       * 第 20 批：清单里也会出现**目录**（结构里的空文件夹、css/js 的父目录）。
       *   · 目录只能 `rmdirSync`（空才删得掉）；
       *   · **绝不 `rmSync({recursive:true})`** —— 里面可能有用户自己放进来的文件，
       *     导出器「只删自己写过的东西」这条不变式（见文件头第 1 条）不能被目录条目破坏；
       *   · 非空目录删不掉 → catch 里放过去，本轮导出的写盘会接着往里面写。
       */
      if (statSync(abs).isDirectory()) rmdirSync(abs);
      else rmSync(abs, { force: true });
      deleted += 1;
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

/**
 * v0.4.8：按清单清理某个目录里"上次导出写过的文件"。
 * 给「切换导出文件夹 → 是否清除旧文件夹内容」用：只删清单里的相对路径，
 * 绝不整目录删除（用户自己放进去的文件必须完好）。
 */
export function cleanExportedFiles(outDir: string, files: string[]): number {
  const { deleted } = cleanPreviousExport(outDir, files);
  if (deleted > 0) {
    try { pruneEmptyDirs(outDir); } catch { /* 忽略 */ }
  }
  return deleted;
}

/** 扩展名 → 素材种类（决定 `assetByKind` 时的子目录） */
function kindOfExt(p: string): AssetKind {
  const ext = (p.match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
  if (/^\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/.test(ext)) return 'image';
  if (/^\.(mp4|webm|ogv|mov|mkv|m4v)$/.test(ext)) return 'video';
  if (/^\.(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(ext)) return 'audio';
  if (/^\.(woff2?|ttf|otf|eot)$/.test(ext)) return 'font';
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

/**
 * 「自由放置素材」的兜底查找（v0.4.7 打磨批）：
 * 用户在工程目录里把素材文件搬来搬去后，场景里的绝对/相对路径可能就失效了。
 * 这里按**文件名**在工程目录里递归找一圈（限深 6 层、跳过 node_modules 之类），
 * 找到唯一同名文件就用它 —— 让"放哪都随意"真的成立，而不是一搬就全是破图。
 */
function findByBasename(projectDir: string, base: string): string {
  if (!projectDir || !base) return '';
  const want = base.toLowerCase();
  const skip = new Set(['node_modules', '.git', '.bc', 'dist', 'out']);
  const walk = (dir: string, depth: number): string => {
    if (depth > 6) return '';
    let entries: import('node:fs').Dirent[] = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return ''; }
    // 先看本层同名文件，再递归子目录（广度优先的直觉：文件通常就在附近）
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase() === want) return join(dir, e.name);
    }
    for (const e of entries) {
      if (!e.isDirectory() || skip.has(e.name) || e.name.startsWith('.')) continue;
      const hit = walk(join(dir, e.name), depth + 1);
      if (hit) return hit;
    }
    return '';
  };
  return walk(projectDir, 0);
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
  /**
   * 上次导出写过的相对路径（文件 + 目录）。由渲染层从工程 `scene.site.lastExportFiles`
   * 传进来；没传时兼容读旧导出目录里的 `.bc-site.json`（读完顺手删掉它）。
   */
  previousFiles?: string[];
  pages: SiteOutPage[];
  /**
   * 结构里的非页面文件（第 20 批）：css / js / 空文件夹。
   *
   * 为什么由渲染层传进来而不是主进程自己读 `site.files`：`site` 里也有它，
   * 但它**必须和页面 payload 同源**（同一次导出快照）；渲染层已经把 `site` 归一化过一遍
   * （`siteOf`），这里只用不再猜。路径已经过 `normalizeRelPath` / `normalizeDirPath`，
   * 但本模块仍**再归一化一次** —— 导出入口不止一个（旧探针 / 插件可能直接发 IPC）。
   */
  files?: SiteFile[];
  /** 进度回调（接到主进程任务条上） */
  onProgress?: (p: { detail?: string; pct?: number; total?: number }) => void;
}

export interface SiteWriteResult {
  /**
   * 本次写出的**绝对路径**：页面 html 在前，然后是结构里的 css / js / 空文件夹
   * （第 20 批；界面只把 `.html` 当"页面"数，见 siteExport 的收尾提示）。
   */
  files: string[];
  htmlPath: string;
  copied: number;
  crossDrive: number;
  cleaned: number;
  inlined: number;
  /** 本次写出（并记进工程）的相对路径清单 —— 下次导出靠它清理 */
  manifestFiles: string[];
}

export async function writeSiteFolder(args: SiteWriteArgs): Promise<SiteWriteResult> {
  const { outDir, projectDir, site, clean, pages, files, onProgress } = args;
  mkdirSync(outDir, { recursive: true });

  /** 上次导出写过的相对路径（"覆盖旧内容"只删这些） */
  let prevFiles = Array.isArray(args.previousFiles) ? args.previousFiles.slice() : [];
  if (prevFiles.length === 0) prevFiles = readSiteManifest(outDir);
  if (existsSync(join(outDir, SITE_MANIFEST))) {
    try { rmSync(join(outDir, SITE_MANIFEST), { force: true }); } catch { /* 清不掉不挡导出 */ }
  }
  const previous = clean ? cleanPreviousExport(outDir, prevFiles) : { deleted: 0, known: new Set<string>() };
  if (previous.deleted > 0) onProgress?.({ detail: `已清理上次导出的 ${previous.deleted} 个文件…`, pct: 3 });

  /** 本次写出的相对路径（最后写成清单） */
  const writtenRel: string[] = [];
  /**
   * 记一个"本次写出的目录"：建出来 + 进清单。
   *
   * 为什么目录也要记：第 20 批的结构里有**空文件夹**（一个文件都没有），
   * 清单里若只有文件条目，下次导出既不知道它是我建的、也 prune 不掉它，
   * 用户删掉这个文件夹后旧目录会一直复活。`cleanPreviousExport` 已按条目类型分别处理。
   *
   * 根目录（路径归一化后为空）不记 —— 清单里写 `""` 没有意义，且不许删导出根。
   */
  const recordDir = (rel: string): string => {
    const cleanDir = normalizeDirPath(rel, '');
    if (!cleanDir) return '';
    mkdirSync(join(outDir, cleanDir), { recursive: true });
    if (!writtenRel.includes(cleanDir)) writtenRel.push(cleanDir);
    return cleanDir;
  };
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
  /**
   * 自由放置（v0.4.7 打磨批）：场景里媒体是**裸相对路径**时（`src="myfolder/pic.png"`），
   * 上面那条正则一条都扫不到 —— 于是素材既不会被拷、也不会记进清单。
   * 这里把页面 HTML 里指向本地媒体文件的 src/href 也收进来（只收相对写法；
   * http(s) / data: / 绝对路径 / 已经是 bc-img:// 的一律跳过）。
   * 关掉 freePlace 时这些引用本来就是"用户在工程里自己放的"，同样按相对位置导出，
   * 所以这条不受 freePlace 开关限制。
   */
  const LOCAL_MEDIA_RE = /(?:src|href)\s*=\s*["']([^"']+\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif|mp4|webm|ogv|mov|mkv|m4v|mp3|wav|ogg|flac|m4a|aac|opus))["']/gi;
  for (const p of pages) {
    for (const m of p.html.matchAll(LOCAL_MEDIA_RE)) {
      const v = String(m[1] || '').trim();
      if (!v) continue;
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#|\?)/i.test(v)) continue; // 外链 / data: / 绝对 / 锚点
      if (/^bc-img:/i.test(v)) continue;
      refs.add(v);
    }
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
    let file = resolveMediaFile(ref, projectDir);
    // v0.4.7 第 23 批（方案 R）：html-inline / url 源没有本地文件路径 —— 按需取字节（导出时落成真实文件就是第二份）
    let regBuf: Buffer | null = null;
    let regName = '';
    if ((!file || !existsSync(file)) && /^bc-img:\/\/asset\//i.test(ref)) {
      regName = assetNameOfRef(ref);
      const reg = await readRegisteredAssetBytes(regName);
      if (reg && reg.buf) regBuf = reg.buf;
    }
    /**
     * 自由放置：引用失效时按文件名在工程目录里找回来（见 findByBasename）。
     * 只在开了 freePlace 时做 —— 关闭时素材由程序统一收进缓存/固定目录，不该乱猜。
     */
    if ((!file || !existsSync(file)) && site.freePlace && projectDir) {
      const base = basename(String(ref).replace(/[?#].*$/, ''));
      const guess = findByBasename(projectDir, base);
      if (guess) file = guess;
    }
    if ((!file || !existsSync(file)) && !regBuf) continue;
    if (!site.includeAssets) {
      try {
        const buf = regBuf || readFileSync(file);
        inlineByRef.set(ref, `data:${mediaMimeOf(file || regName)};base64,${buf.toString('base64')}`);
      } catch { /* 读不到就算了 */ }
      continue;
    }
    const copyKey = file && existsSync(file) ? file : `reg:${regName}`;
    let destRel = copiedByFile.get(copyKey) || '';
    if (!destRel) {
      const nameForKind = file || regName;
      let want = assetRelPath(site, kindOfExt(nameForKind), basename(nameForKind));
      /**
       * 自由放置：文件本来就在工程目录里 → **保留它相对工程目录的位置**（temp/ 或用户自己
       * 建的任意子目录都行），而不是再按类型拍到 assets/images。这样用户在资源管理器里
       * 挪文件，导出后的相对路径和工程里一致。
       */
      if (site.freePlace && projectDir && file && existsSync(file)) {
        const inside = toRelFromPath(file, projectDir);
        if (!inside.crossDrive && inside.rel && !inside.rel.startsWith('..')) {
          want = normalizeRelPath(inside.rel, { fallback: want });
        }
      }
      const abs = join(outDir, want);
      mkdirSync(dirname(abs), { recursive: true });
      if (existsSync(abs) && !previous.known.has(want)) {
        want = `${want.slice(0, want.lastIndexOf('/') + 1)}${uniqueFileName(dirname(abs), basename(nameForKind))}`;
      }
      try {
        const dest = join(outDir, want);
        mkdirSync(dirname(dest), { recursive: true });
        if (regBuf) writeFileSync(dest, regBuf);
        else copyFileSync(file, dest);
        destRel = want;
        copiedByFile.set(copyKey, destRel);
        if (!writtenRel.includes(want)) writtenRel.push(want);
        copied += 1;
      } catch {
        // 拷不过去就退回内联（宁可文件大，也不破图）
        try {
          const buf = regBuf || readFileSync(file);
          inlineByRef.set(ref, `data:${mediaMimeOf(file || nameForKind)};base64,${buf.toString('base64')}`);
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
    // v0.4.7 第 23 批：导出成静态站点时去掉导入时补的 <base href="file:///原目录/">，
    // 否则页面里的相对素材/脚本仍按原机器目录解析，换机/本机移动导出目录后全部失效。
    h = h.replace(/<base\b[^>]*>/gi, '');
    written.push(writeRel(p.path, h));
  });

  /**
   * ②b 结构里的非页面文件（第 20 批）：css / js 写成（可能是空的）文本文件，文件夹建成空目录。
   *
   * 为什么排在页面之后、清单之前：
   *   · 它们不参与素材引用统计（没有 src/href 要重写），所以不能插在 ① 的素材循环里；
   *   · 但必须在**清单**之前写 —— 清单是下次导出 prune 的唯一依据，少记一个就清不掉；
   *   · `content` 为空串是**正常状态**（第 20 批暂不做 css/js 编辑），
   *     写一个 0 字节文件不是丢了用户数据。
   *
   * 为什么先 `recordDir(父目录)` 再写文件：用户在结构面板里新建 `styles/main.css` 时，
   * `styles` 这个目录本身未必在 `files` 里（面板只存文件路径）。不把父目录记进清单的话，
   * 用户之后把 main.css 删掉，`styles/` 会作为"无主空目录"永远留在导出目录里。
   */
  const extraWritten: string[] = [];
  const structFiles = Array.isArray(files) ? files : [];
  if (structFiles.length > 0) {
    onProgress?.({ detail: `正在写入 ${structFiles.length} 个结构文件…`, pct: 92 });
    for (const f of structFiles) {
      if (f.kind === 'folder') {
        recordDir(f.path);
        continue;
      }
      const cleanRel = normalizeRelPath(f.path, { fallback: '' });
      if (!cleanRel) continue;
      const idx = cleanRel.lastIndexOf('/');
      if (idx > 0) recordDir(cleanRel.slice(0, idx));
      extraWritten.push(writeRel(cleanRel, f.content ?? ''));
    }
  }

  // ③ prune（清单由渲染层写回工程，不再往导出目录写 .bc-site.json）
  try {
    if (previous.deleted > 0) pruneEmptyDirs(outDir);
  } catch { /* 忽略 */ }

  return {
    // 页面在前、结构文件在后：界面的 "N 个页面" 只数 `.html`（见 siteExport 的收尾提示）
    files: [...written, ...extraWritten],
    htmlPath: written[0],
    copied,
    crossDrive,
    cleaned: previous.deleted,
    inlined: inlineByRef.size,
    manifestFiles: [...new Set(writtenRel)].sort()
  };
}
