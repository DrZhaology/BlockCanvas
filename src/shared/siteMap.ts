// ============================================================================
// BlockCanvas · 「网站结构」的纯逻辑（v0.4.7 第 18 批）
// ----------------------------------------------------------------------------
// 用户口述（本批的唯一需求源）：
//   「这个功能实际上就是将多页面项目中的各个页面形成一个网站的文件夹结构……
//     所以我需要一个统一的地方来管理这整个文件夹结构……
//     注意设置完了这个结构后续用 a 标签来关联页面的话，相对位置不要错了。
//     同时素材库的文件也能控制放在哪个文件夹。」
//
// 为什么放 `src/shared/`（和 scenePages.ts 同一个理由）：
//   · 渲染层要用它算「结构树」与「a 标签重写」；
//   · 主进程要用它算「每个文件写到磁盘的哪个相对路径」；
//   · 单元测试用 Node 直接跑（纯函数、零依赖）。
//   放到任一侧都会让另一侧反向 import，破坏 main / renderer 的分界。
//
// 三条不变式（改这里之前先读）：
//   1. **页面路径以 `pages[].path` 为唯一真源**，本模块不另存一份。
//      结构面板改的是那个字段（经 sceneStore.renamePage，可撤销、跟着工程文件走）。
//   2. **相对路径只允许「切分后每段都是普通名字」**：不允许 `..`、绝对路径、盘符、
//      以及 Windows 非法字符。导出前的校验和磁盘写入都走同一个 `normalizeRelPath`。
//   3. **a 标签重写只碰"指向本工程其它页面"的链接**：http(s) / mailto / tel / #锚点 /
//      javascript: 一律原样。匹配口径见 `rewritePageLinks` 的注释（用户手写的是文件名）。
// ============================================================================

/** 素材类型（决定默认子目录名） */
export type AssetKind = 'image' | 'video' | 'audio' | 'font' | 'file';

/** 非页面文件（css / js / 空文件夹）—— 第 20 批新增 */
export type SiteFileKind = 'css' | 'js' | 'folder';

/**
 * 结构里的"非页面文件"。
 *
 * 为什么页面不在这里：**页面路径的唯一真源永远是 `pages[].path`**（不变式 1），
 * 这里只放 css / js / 空文件夹 —— 它们没有元素树，只有路径与（以后可能有的）文本内容。
 */
export interface SiteFile {
  /** 相对导出根的路径（文件夹不带尾斜杠） */
  path: string;
  kind: SiteFileKind;
  /** css / js 的文本内容。本期一律空串（用户要求"暂时先不管编辑"），导出时写出空文件 */
  content?: string;
  /** 修改时间（ms 时间戳）。新建 / 改名 / 粘贴 / 移动时刷新 */
  mtime?: number;
}

/** 第 20 批：静态资源的放置位置；第 23 批补 font / file 两类 */
export interface SiteDirs {
  image: string;
  video: string;
  audio: string;
  font: string;
  file: string;
  js: string;
  css: string;
}

export const DEFAULT_DIRS: SiteDirs = {
  image: 'assets/images',
  video: 'assets/video',
  audio: 'assets/audio',
  font: 'assets/fonts',
  file: 'assets/files',
  js: 'assets/js',
  css: 'assets/css'
};

/** 固定约定、不可改的目录（js/css 可由用户选） */
export const LOCKED_DIR_KEYS: (keyof SiteDirs)[] = ['image', 'video', 'audio', 'font', 'file'];

/** 文件大小单位口径：bin = KiB/MiB/GiB（默认，Windows 口径）；dec = KB/MB/GB */
export type SizeUnit = 'bin' | 'dec';

/** 详细视图四列的默认宽度（名称 / 标签页名 / 修改日期 / 大小） */
export const DEFAULT_COLS = [260, 130, 150, 96];

/**
 * 工程级的「网站结构」设置（存在 scene.site 里，跟着单文件 .bcproj 走）。
 *
 * ⚠ 页面路径**不在这里**：那是 `pages[].path`（见不变式 1）。
 */
export interface SiteConfig {
  /** 素材目录（相对导出根），默认 `assets`；允许子目录，如 `static/media` */
  assetDir: string;
  /** 素材是否再按类型分 `images / videos / audio / files` 子目录 */
  assetByKind: boolean;
  /** 绑定过的导出文件夹（绝对路径）。空串 = 还没绑过 */
  exportDir: string;
  /** 上次导出时用户对「要不要导出素材文件」的选择（下次弹框默认选它） */
  includeAssets: boolean;
  /** 五类静态资源的落点（第 20 批；给了它就以它为准，assetDir/assetByKind 只为兼容老工程保留） */
  dirs: SiteDirs;
  /** 非页面文件：css / js / 空文件夹（第 20 批） */
  files: SiteFile[];
  /** 全局 favicon（绝对路径或 http(s) URL）。各页单独设置的那个优先级更高 */
  globalIcon: string;
  /** 开启「自由放置资源」：新导入素材一律落根目录 temp/，用户可自由搬（第 20 批） */
  freePlace: boolean;
  /** 详细视图列宽（所有目录共用） */
  cols: number[];
  /** 文件大小单位口径 */
  sizeUnit: SizeUnit;
  /** 网站结构页左右分栏的比例（百分比 28~78，存在工程里跟着走） */
  splitPct: number;
  /**
   * v0.4.8：上次导出写进绑定文件夹里的相对路径清单（文件 + 目录）。
   * 存在工程文件里，**不再往导出目录塞 `.bc-site.json`**（用户要干净的网站项目）。
   * 下次导出只按这份清单清理“自己上次写过的”，并且只有目录相同才生效。
   */
  lastExportDir: string;
  lastExportFiles: string[];
}

export const DEFAULT_SITE: SiteConfig = {
  assetDir: 'assets',
  assetByKind: false,
  exportDir: '',
  includeAssets: true,
  dirs: DEFAULT_DIRS,
  files: [],
  globalIcon: '',
  freePlace: false,
  cols: DEFAULT_COLS,
  sizeUnit: 'bin',
  splitPct: 52,
  lastExportDir: '',
  lastExportFiles: []
};

/**
 * 从场景里读出「网站结构」设置（缺字段一律补默认值、非法值就地修）。
 *
 * 为什么不让调用方自己 `scene.site ?? DEFAULT_SITE`：老工程没有这个字段，
 * 界面一旦拿到"半个对象"（比如只有 exportDir），滑块/开关就会读到 undefined。
 */
export function siteOf(scene: { site?: Partial<SiteConfig> | null } | null | undefined): SiteConfig {
  const raw = (scene?.site ?? {}) as Partial<SiteConfig>;
  return {
    assetDir: typeof raw.assetDir === 'string' && raw.assetDir.trim()
      ? normalizeDirPath(raw.assetDir, DEFAULT_SITE.assetDir)
      : DEFAULT_SITE.assetDir,
    assetByKind: typeof raw.assetByKind === 'boolean' ? raw.assetByKind : DEFAULT_SITE.assetByKind,
    exportDir: typeof raw.exportDir === 'string' ? raw.exportDir : DEFAULT_SITE.exportDir,
    // 第 20 批起：素材一律导出（不再问用户），界面上的开关已删；字段留着只为读老工程
    includeAssets: typeof raw.includeAssets === 'boolean' ? raw.includeAssets : DEFAULT_SITE.includeAssets,
    dirs: normalizeDirs(raw.dirs),
    files: normalizeSiteFiles(raw.files),
    globalIcon: typeof raw.globalIcon === 'string' ? raw.globalIcon : DEFAULT_SITE.globalIcon,
    freePlace: typeof raw.freePlace === 'boolean' ? raw.freePlace : DEFAULT_SITE.freePlace,
    cols: normalizeCols(raw.cols),
    sizeUnit: raw.sizeUnit === 'dec' ? 'dec' : 'bin',
    splitPct: typeof raw.splitPct === 'number' && raw.splitPct >= 28 && raw.splitPct <= 78 ? Math.round(raw.splitPct) : DEFAULT_SITE.splitPct,
    lastExportDir: typeof raw.lastExportDir === 'string' ? raw.lastExportDir : '',
    lastExportFiles: Array.isArray(raw.lastExportFiles)
      ? raw.lastExportFiles.map((x) => String(x)).filter(Boolean)
      : []
  };
}

/** 页面在导出目录里的相对路径（老工程没有 site 也照样能算出 index.html） */
export interface SitePageLike {
  id: string;
  name: string;
  path: string;
}

/** Windows 文件名禁用字符（`/` 是分隔符，单独处理） */
const BAD_CHARS = /[\\:*?"<>|]/g;

/**
 * 归一化"导出用的相对路径"。
 *
 * 规则（每条都对应一个真实坑）：
 *   · 先去掉首尾空白、把 `\` 统一成 `/`（用户可能照 Windows 习惯写反斜杠）；
 *   · 去掉开头的 `/` 与盘符（`C:` 那种）—— 绝对路径写进相对结构里会直接写到别处；
 *   · 逐段清洗：`..` / `.` / 空段一律丢掉（**不做**向上跳级，网站根就是根的边界）；
 *   · 段内非法字符换成 `-`；连续空白换成 `-`；
 *   · `ensureHtml` 时保证以 `.html` 结尾（用户只写 `about` 也认）。
 */
export function normalizeRelPath(input: string, opts: { ensureHtml?: boolean; fallback?: string } = {}): string {
  const { ensureHtml = false, fallback = 'index.html' } = opts;
  let s = String(input ?? '').trim().replace(/\\/g, '/');
  // 盘符 / 协议头：`C:/x`、`file:///x` 都剥掉
  s = s.replace(/^[a-zA-Z]+:\/*/, '').replace(/^\/+/, '');
  const segs: string[] = [];
  for (const raw of s.split('/')) {
    let seg = raw.replace(BAD_CHARS, '-').replace(/\s+/g, '-').trim();
    if (!seg || seg === '.' || seg === '..') continue;
    seg = seg.replace(/^-+|-+$/g, '');
    if (!seg) continue;
    segs.push(seg);
  }
  let out = segs.join('/');
  if (ensureHtml && out) {
    // 末段可能是 `about` 或 `about.htm`，统一成 `.html`
    const parts = out.split('/');
    const last = parts[parts.length - 1];
    if (!/\.html?$/i.test(last)) parts[parts.length - 1] = `${last}.html`;
    else parts[parts.length - 1] = last.replace(/\.htm$/i, '.html');
    out = parts.join('/');
  }
  return out || fallback;
}

/** 目录路径归一化（允许空 = 根目录；不校验后缀） */
export function normalizeDirPath(input: string, fallback = ''): string {
  const norm = normalizeRelPath(input, { fallback: '__root__' });
  return norm === '__root__' ? fallback : norm;
}

/** 某一页的导出相对路径（`pages[].path` 归一化后；空 = index.html） */
export function pageExportPath(p: SitePageLike | null | undefined): string {
  const raw = String(p?.path ?? '').trim();
  return normalizeRelPath(raw || 'index.html', { ensureHtml: true, fallback: 'index.html' });
}

/**
 * 从"当前页"指向"目标页"的相对链接（含 `./` / `../`）。
 *
 * 例：当前 `pages/about.html`、目标 `contact.html` → `../contact.html`；
 * 同目录 → 直接给文件名（浏览器里 `about.html` 与 `./about.html` 等价，
 * 但**相对根**就不等价了，所以只要跨目录就必须算 `../`）。
 */
export function relLink(fromPath: string, toPath: string): string {
  const a = normalizeRelPath(fromPath, { fallback: 'index.html' }).split('/');
  const b = normalizeRelPath(toPath, { fallback: 'index.html' }).split('/');
  a.pop(); // 去掉文件名，只剩目录段
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i += 1;
  const up = a.length - i;
  const down = b.slice(i).join('/');
  if (up === 0) return down;
  return `${'../'.repeat(up)}${down}`;
}

/** 一页在链接改写时要认的"别名"（用户手写 href 的口径） */
function aliasesOf(p: SitePageLike): string[] {
  const path = pageExportPath(p);
  const base = path.split('/').pop() || path;
  const stem = base.replace(/\.html?$/i, '');
  const out = new Set<string>([
    path,
    `./${path}`,
    `/${path}`,
    base,
    `./${base}`,
    `/${base}`,
    stem,
    `${stem}.html`
  ]);
  /**
   * 页名也认（两条真实场景，都是本轮实测出来的）：
   *   · 用户手写 `href="关于"`；
   *   · 用户写的是**建页那一刻默认生成的导出名**（`defaultPathForPage('关于') = 关于.html`）——
   *     后来在「网站结构」里把它挪进 `pages/`，那句 `关于.html` 就再没有对应文件了。
   *     这正是用户说的「结构改完 a 标签的相对位置不要错」，所以页名 + 页名.html 都要认。
   */
  const nm = String(p.name ?? '').trim();
  if (nm) {
    out.add(nm);
    out.add(`${nm}.html`);
    // 空格在默认导出名里会换成 `-`（defaultPathForPage 的口径），两种写法都收
    const slug = nm.replace(/\s+/g, '-');
    out.add(slug);
    out.add(`${slug}.html`);
  }
  return [...out];
}

/**
 * 改写一页 HTML 里"指向本工程其它页面"的 `href`，让它们在实际目录结构下仍然正确。
 *
 * 为什么需要（用户原话「用 a 标签来关联页面的话，相对位置不要错了」）：
 *   用户在画布上给某个 `<a>` 手写 `href="about.html"` 时，心里想的是"跳到关于页"；
 *   一旦结构面板把关于页放到 `pages/about.html`，这句 `about.html` 就指向当前目录下的
 *   一个不存在的文件 —— 页面结构一改就 404，而用户完全不知道"是结构动了"。
 *   所以在**导出时**按结构把这类链接重算一遍（不改用户的工程数据，画布上看到的仍是原文）。
 *
 * 匹配口径（顺序）：完整路径 > 带 `./` `/` 前缀 > 文件名 > 去后缀的名字 > 页名。
 * 不匹配的一律原样保留（外链、锚点、`tel:`、`mailto:`、`javascript:` 都在这条路上）。
 */
export function rewritePageLinks(html: string, currentPageId: string, pages: SitePageLike[]): string {
  if (!html || pages.length < 2) return html;
  const cur = pages.find((p) => p.id === currentPageId);
  if (!cur) return html;
  const curPath = pageExportPath(cur);

  // 别名 → 目标页的相对路径（同别名若撞了，**后出现的那个按原顺序**不覆盖前面，
  // 免得"两页同名"时链接乱跳；真正的重名由 validateSite 报 error）
  const map = new Map<string, string>();
  for (const p of pages) {
    if (p.id === cur.id) continue;
    const target = pageExportPath(p);
    for (const a of aliasesOf(p)) {
      if (!map.has(a)) map.set(a, target);
    }
    // 自己的名字也映射一次（跳到自己的情况保留原样即可，这里跳过）
  }

  return html.replace(/(\shref\s*=\s*)(["'])([^"']*)\2/g, (whole, pre: string, q: string, value: string) => {
    const raw = value.trim();
    if (!raw) return whole;
    // 外链 / 锚点 / 协议头 / 绝对路径：一律不碰
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#|\?)/i.test(raw)) return whole;
    // 去掉查询串与锚点后再匹配（`about.html#team` 也要跟着走）
    const m = /^([^?#]*)([?#].*)?$/.exec(raw);
    const bare = (m?.[1] ?? raw).replace(/^\.\//, '');
    const suffix = m?.[2] ?? '';
    const target = map.get(bare) || map.get(`./${bare}`);
    if (!target) return whole;
    const next = relLink(curPath, target) + suffix;
    return `${pre}${q}${next}${q}`;
  });
}

/** 素材在某页导出 HTML 里的相对引用（`../assets/x.png` 这种，素材目录可能不是根下的 assets） */
export function relAssetFrom(pagePath: string, assetRel: string): string {
  return relLink(pagePath || 'index.html', assetRel);
}

/**
 * 素材在导出根下的相对路径。
 *
 * 第 20 批改口径：**五类资源各有自己的目录**（`cfg.dirs`）——
 * 图片 assets/images、视频 assets/video、音频 assets/audio（这三个锁死），
 * js / css 由用户在「代办」菜单里选（默认 assets/js、assets/css）。
 * `assetDir` / `assetByKind` 只为读老工程保留：没有 `dirs` 的老配置仍走旧算法。
 */
export function assetRelPath(cfg: SiteConfig, kind: AssetKind, fileName: string): string {
  const file = normalizeRelPath(fileName, { fallback: 'file.bin' }).split('/').pop() || 'file.bin';
  // 「开启自由放置资源」：一律落根目录 temp/，位置由用户自己搬
  // （「搬完之后自动改写引用路径」按用户拍板留到下一批）
  if (cfg.freePlace) return `temp/${file}`;
  const dirs = (cfg as Partial<SiteConfig>).dirs;
  if (dirs) {
    const d = normalizeDirs(dirs);
    // 图片/视频/音频/字体/其它附件各归各目录（第 23 批：字体不再混进 assets/images）
    const dir = kind === 'image' ? d.image : kind === 'video' ? d.video : kind === 'audio' ? d.audio
      : kind === 'font' ? d.font : d.file;
    return `${normalizeDirPath(dir || 'assets', 'assets')}/${file}`;
  }
  const dir = normalizeDirPath(cfg.assetDir || 'assets', 'assets');
  const sub = cfg.assetByKind
    ? ({ image: 'images', video: 'videos', audio: 'audio', font: 'fonts', file: 'files' } as const)[kind]
    : '';
  return sub ? `${dir}/${sub}/${file}` : `${dir}/${file}`;
}

/** 结构里的一行（给 UI 的树与探针用） */
export interface SiteRow {
  kind: 'dir' | 'page' | 'asset';
  /** 相对导出根的路径（目录不带尾斜杠） */
  path: string;
  /** 显示名（目录/文件末段） */
  name: string;
  /** 页面 id（kind=page 才有） */
  pageId?: string;
  /** 素材名（kind=asset 才有） */
  assetName?: string;
  /** 缩进层级（根下第一层 = 0） */
  depth: number;
}

/** 把"页面路径 + 素材路径"合成一棵扁平化的树（按路径排序，目录自动补出来） */
export function buildSiteRows(pages: SitePageLike[], assets: { name: string; rel: string }[]): SiteRow[] {
  const rows = new Map<string, SiteRow>();
  const addDir = (path: string) => {
    const segs = path.split('/');
    for (let i = 1; i <= segs.length; i += 1) {
      const dir = segs.slice(0, i).join('/');
      if (!dir) continue;
      if (!rows.has('d:' + dir)) {
        rows.set('d:' + dir, { kind: 'dir', path: dir, name: segs[i - 1], depth: i - 1 });
      }
    }
  };
  for (const p of pages) {
    const path = pageExportPath(p);
    const dir = path.split('/').slice(0, -1).join('/');
    if (dir) addDir(dir);
    rows.set('p:' + p.id, {
      kind: 'page',
      path,
      name: path.split('/').pop() || path,
      pageId: p.id,
      depth: path.split('/').length - 1
    });
  }
  for (const a of assets) {
    const rel = normalizeRelPath(a.rel, { fallback: a.name });
    const dir = rel.split('/').slice(0, -1).join('/');
    if (dir) addDir(dir);
    rows.set('a:' + a.name, {
      kind: 'asset',
      path: rel,
      name: rel.split('/').pop() || rel,
      assetName: a.name,
      depth: rel.split('/').length - 1
    });
  }
  return [...rows.values()].sort((x, y) => {
    // 目录在其子项之前；同层按名字
    if (x.path === y.path) return x.kind === 'dir' ? -1 : 1;
    return x.path.localeCompare(y.path, 'zh-CN');
  });
}

/** 结构体检：重名 / 非法 / 缺后缀 / 素材目录与页面目录互相覆盖 */
export function validateSite(
  pages: SitePageLike[],
  assets: { name: string; rel: string }[],
  cfg: SiteConfig
): { level: 'error' | 'warn'; msg: string; pageId?: string }[] {
  const out: { level: 'error' | 'warn'; msg: string; pageId?: string }[] = [];
  const seen = new Map<string, SitePageLike>();
  for (const p of pages) {
    const path = pageExportPath(p);
    const key = path.toLowerCase();
    const prev = seen.get(key);
    if (prev) {
      out.push({
        level: 'error',
        msg: `「${p.name}」与「${prev.name}」都导出到 ${path} —— 同名文件会互相覆盖`,
        pageId: p.id
      });
    } else {
      seen.set(key, p);
    }
    if (!/\.html$/i.test(path)) {
      out.push({ level: 'warn', msg: `「${p.name}」的导出名不是 .html：${path}`, pageId: p.id });
    }
  }
  const assetDir = normalizeDirPath(cfg.assetDir || 'assets', 'assets');
  for (const p of pages) {
    const path = pageExportPath(p);
    if (path === assetDir || path.startsWith(assetDir + '/')) {
      out.push({ level: 'error', msg: `页面「${p.name}」放进了素材目录 ${assetDir}/`, pageId: p.id });
    }
  }
  const asetSeen = new Map<string, string>();
  for (const a of assets) {
    const rel = normalizeRelPath(a.rel, { fallback: a.name });
    const key = rel.toLowerCase();
    const prev = asetSeen.get(key);
    if (prev && prev !== a.name) {
      out.push({ level: 'warn', msg: `两个素材会写到同一个文件：${rel}（${prev} / ${a.name}）` });
    } else {
      asetSeen.set(key, a.name);
    }
    if (seen.has(key)) {
      out.push({ level: 'error', msg: `素材 ${rel} 与某个页面撞名了（一个是网页一个是文件）` });
    }
  }
  return out;
}


// ===========================================================================
// 第 20 批 · 虚拟文件系统层（css / js / 空文件夹 + 目录列举）
// ---------------------------------------------------------------------------
// 用户这一轮把「网站结构」升级成了**完整的文件管理器**，所以这里补齐纯逻辑：
//   · 路径切分 / 拼接 / 子树判定（`parentOf` / `joinFs` / `isUnder`）；
//   · 目录列举（`siteRowsIn`）—— 文件夹在前、其余按 a-z（Windows 的资源管理器口径）；
//   · 大小格式化（`fmtBytes`）—— 默认 KiB/MiB/GiB（Windows 口径），可切 KB/MB/GB；
//   · 改名去重、子树搬移、子树删除（剪切/粘贴/重命名全靠这三个）。
//
// 依然是**零依赖纯函数**（单测直接用 Node 跑），并且不碰 zustand / DOM / 磁盘。
// ===========================================================================

/** 目录部分（根目录 = 空串） */
export function parentOf(path: string): string {
  const s = String(path ?? '');
  const i = s.lastIndexOf('/');
  return i <= 0 ? '' : s.slice(0, i);
}

/** 末段名字 */
export function nameOf(path: string): string {
  const s = String(path ?? '');
  return s.slice(s.lastIndexOf('/') + 1);
}

/** 拼路径（空目录 = 根） */
export function joinFs(dir: string, name: string): string {
  const d = String(dir ?? '').replace(/^\/+|\/+$/g, '');
  const n = String(name ?? '').replace(/^\/+|\/+$/g, '');
  if (!d) return n;
  if (!n) return d;
  return `${d}/${n}`;
}

/** path 是否就是 dir 或在 dir 里面（dir 为空 = 根，包含一切） */
export function isUnder(path: string, dir: string): boolean {
  const p = String(path ?? '').toLowerCase();
  const d = String(dir ?? '').toLowerCase();
  if (!d) return Boolean(p);
  return p === d || p.startsWith(d + '/');
}

/** 归一化五类资源目录（前三项锁死默认值，用户改了也无效 —— 由 UI 层面禁用） */
export function normalizeDirs(input: Partial<SiteDirs> | null | undefined): SiteDirs {
  const raw = (input ?? {}) as Partial<SiteDirs>;
  const pick = (key: keyof SiteDirs, fallback: string): string => {
    const v = raw[key];
    return typeof v === 'string' && v.trim() ? normalizeDirPath(v, fallback) : fallback;
  };
  return {
    image: pick('image', DEFAULT_DIRS.image),
    video: pick('video', DEFAULT_DIRS.video),
    audio: pick('audio', DEFAULT_DIRS.audio),
    font: pick('font', DEFAULT_DIRS.font),
    file: pick('file', DEFAULT_DIRS.file),
    js: pick('js', DEFAULT_DIRS.js),
    css: pick('css', DEFAULT_DIRS.css)
  };
}

/** 归一化 site.files：丢坏数据、路径去重（大小写不敏感）、补默认值 */
export function normalizeSiteFiles(input: SiteFile[] | null | undefined): SiteFile[] {
  if (!Array.isArray(input)) return [];
  const out: SiteFile[] = [];
  const seen = new Set<string>();
  for (const f of input) {
    if (!f || typeof f !== 'object' || typeof f.path !== 'string') continue;
    const kind: SiteFileKind = f.kind === 'css' || f.kind === 'js' || f.kind === 'folder' ? f.kind : 'folder';
    const path = kind === 'folder' ? normalizeDirPath(f.path, '') : normalizeRelPath(f.path, { fallback: '' });
    if (!path) continue;
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      path,
      kind,
      content: typeof f.content === 'string' ? f.content : '',
      mtime: typeof f.mtime === 'number' && Number.isFinite(f.mtime) ? f.mtime : 0
    });
  }
  return out;
}

/** 归一化列宽（四列，超范围的值退回默认，避免拖坏后整张表没法看） */
export function normalizeCols(input: number[] | null | undefined): number[] {
  const base = DEFAULT_COLS.slice();
  if (!Array.isArray(input)) return base;
  return base.map((d, i) => {
    const v = Number(input[i]);
    return Number.isFinite(v) && v >= 60 && v <= 900 ? Math.round(v) : d;
  });
}

/** 文件大小格式化：bin → B/KiB/MiB/GiB；dec → B/KB/MB/GB */
export function fmtBytes(bytes: number | undefined | null, unit: SizeUnit = 'bin'): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  const base = unit === 'dec' ? 1000 : 1024;
  const units = unit === 'dec' ? ['KB', 'MB', 'GB', 'TB'] : ['KiB', 'MiB', 'GiB', 'TiB'];
  if (n < base) return `${Math.round(n)} B`;
  let v = n;
  let i = -1;
  while (v >= base && i < units.length - 1) {
    v /= base;
    i += 1;
  }
  const text = v >= 100 ? String(Math.round(v)) : v.toFixed(1);
  return `${text} ${units[i]}`;
}

/** 目录列举用的一行 */
export interface SiteDirRow {
  kind: 'dir' | 'page' | 'file';
  /** 相对导出根 */
  path: string;
  /** 显示名（文件带后缀） */
  name: string;
  pageId?: string;
  fileKind?: SiteFileKind;
  /** 修改时间（ms）；0 = 不知道 */
  mtime?: number;
  /** 字节数；页面是"导出后 HTML 的估算体积" */
  bytes?: number;
  /** 页面的「标签页显示名」（编辑器里那颗标签叫什么） */
  label?: string;
}

/**
 * 列举某个目录下的一层内容（不做递归，双击文件夹才进去）。
 *
 * 排序照 Windows 资源管理器：**文件夹在前**，其余按名字 a-z（中文用 zh-CN 排序、
 * 数字按数值大小 —— `page2` 在 `page10` 前面，不然十页工程看起来是乱的）。
 */
export function siteRowsIn(
  pages: (SitePageLike & { label?: string; bytes?: number; mtime?: number })[],
  files: SiteFile[],
  dir: string
): SiteDirRow[] {
  const cur = normalizeDirPath(dir, '');
  const rows: SiteDirRow[] = [];
  const dirSeen = new Set<string>();

  const addAncestorDirs = (path: string) => {
    // 从 path 往上收集，只保留"父目录正好是 cur"的那一层
    const segs = path.split('/').slice(0, -1);
    for (let i = 1; i <= segs.length; i += 1) {
      const p = segs.slice(0, i).join('/');
      if (parentOf(p) !== cur) continue;
      const key = p.toLowerCase();
      if (dirSeen.has(key)) continue;
      dirSeen.add(key);
      rows.push({ kind: 'dir', path: p, name: nameOf(p) });
    }
  };

  for (const p of pages) {
    const path = pageExportPath(p);
    if (parentOf(path) !== cur) {
      addAncestorDirs(path);
      continue;
    }
    rows.push({
      kind: 'page',
      path,
      name: nameOf(path),
      pageId: p.id,
      label: p.label ?? p.name,
      bytes: p.bytes,
      mtime: p.mtime
    });
  }

  for (const f of files) {
    if (f.kind === 'folder') {
      const p = normalizeDirPath(f.path, '');
      if (!p) continue;
      if (parentOf(p) !== cur) { addAncestorDirs(p); continue; }
      const key = p.toLowerCase();
      if (dirSeen.has(key)) continue;
      dirSeen.add(key);
      rows.push({ kind: 'dir', path: p, name: nameOf(p), mtime: f.mtime });
      continue;
    }
    if (parentOf(f.path) !== cur) { addAncestorDirs(f.path); continue; }
    // 与页面撞名（同一个 .html/CSS 路径）时以页面为准
    if (rows.some((r) => r.kind === 'page' && r.path.toLowerCase() === f.path.toLowerCase())) continue;
    rows.push({
      kind: 'file',
      path: f.path,
      name: nameOf(f.path),
      fileKind: f.kind,
      mtime: f.mtime,
      bytes: (f.content ?? '').length
    });
  }

  return rows.sort((a, b) => {
    if (a.kind === 'dir' && b.kind !== 'dir') return -1;
    if (b.kind === 'dir' && a.kind !== 'dir') return 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });
}

/** 删除一个路径（文件，或文件夹连整棵子树） */
export function removeSitePath(files: SiteFile[], path: string): SiteFile[] {
  const t = normalizeDirPath(path, '');
  if (!t) return files;
  return files.filter((f) => !isUnder(f.path, t));
}

/**
 * 把 from（文件或整棵子树）搬到 toDir 下。
 * 返回新数组与最终路径 —— 同一目录撞名时会自动加「 - 副本」，所以调用方必须用 `to`。
 */
export function moveSitePath(
  files: SiteFile[],
  from: string,
  toDir: string
): { files: SiteFile[]; to: string; renamed: boolean } {
  const src = normalizeDirPath(from, '');
  if (!src) return { files, to: from, renamed: false };
  const dir = normalizeDirPath(toDir, '');
  // 不许把文件夹搬进它自己里面
  if (dir && isUnder(dir, src)) return { files, to: from, renamed: false };
  const base = nameOf(src);
  const kind: SiteFileKind = files.find((f) => f.path.toLowerCase() === src.toLowerCase())?.kind ?? 'folder';
  const siblings = files.filter((f) => parentOf(f.path).toLowerCase() === dir.toLowerCase()).map((f) => nameOf(f.path));
  const want = dedupeName(base, kind, siblings);
  const to = joinFs(dir, want);
  const now = Date.now();
  const out = files.map((f) => (isUnder(f.path, src)
    ? { ...f, path: to + f.path.slice(src.length), mtime: now }
    : f));
  return { files: out, to, renamed: want !== base };
}
/** 同一目录里重名时给个 Windows 风格的新名字：`a.css` → `a - 副本.css` → `a - 副本 (2).css` */
export function dedupeName(name: string, kind: SiteFileKind, taken: string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(name.toLowerCase())) return name;
  const isDir = kind === 'folder';
  const dot = isDir ? -1 : name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const first = `${stem} - 副本${ext}`;
  if (!lower.has(first.toLowerCase())) return first;
  for (let i = 2; i < 1000; i += 1) {
    const cand = `${stem} - 副本 (${i})${ext}`;
    if (!lower.has(cand.toLowerCase())) return cand;
  }
  return `${stem} - 副本 ${Date.now()}${ext}`;
}
