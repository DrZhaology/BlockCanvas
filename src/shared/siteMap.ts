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
export type AssetKind = 'image' | 'video' | 'audio' | 'file';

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
}

export const DEFAULT_SITE: SiteConfig = {
  assetDir: 'assets',
  assetByKind: false,
  exportDir: '',
  includeAssets: true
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
    includeAssets: typeof raw.includeAssets === 'boolean' ? raw.includeAssets : DEFAULT_SITE.includeAssets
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

/** 素材在导出根下的相对路径 */
export function assetRelPath(cfg: SiteConfig, kind: AssetKind, fileName: string): string {
  const dir = normalizeDirPath(cfg.assetDir || 'assets', 'assets');
  const sub = cfg.assetByKind
    ? ({ image: 'images', video: 'videos', audio: 'audio', file: 'files' } as const)[kind]
    : '';
  const file = normalizeRelPath(fileName, { fallback: 'file.bin' }).split('/').pop() || 'file.bin';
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