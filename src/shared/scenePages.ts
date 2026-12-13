// ============================================================================
// BlockCanvas · 多页工程（pages）的纯逻辑（v0.4.7 第 4 批）
// ----------------------------------------------------------------------------
// 为什么放 `src/shared/`：主进程（读写 .bcproj）和渲染层（页栏 / 切页 / 导出）
// 都要用同一套规则，放到任一侧都会变成"另一侧 import 我"，破坏 main / renderer 分界。
//
// 设计要点（对应 docs/v0.4.5-待实施-多页与深色插件化.md 第二节，有两点按实测调整）：
//
//   1. **单页工程的文件形状一个字节都不变**。
//      只有「≥2 页」或「用户改过唯一那页的名字 / 路径」时才往 scene.json 里写 `pages`。
//      否则每次保存都会把 root 存两遍（root + pages[0].root），体积直接翻倍，
//      而且 `probe-projectfile` 那条「读回场景一致」的往返断言会当场变红。
//
//   2. **不动 manifest 的 schemaVersion（仍是 2）**。
//      容器结构（manifest.json + scene.json + assets/）没有任何变化，`pages` 只是
//      scene.json 里**新增的可选字段** —— 老版本程序读到它直接忽略，用 `root` 渲染首页；
//      新版本读到没有 `pages` 的文件就当成单页。真要升到 3，等出现了**不兼容**的改动再说
//      （现在升会让 `migrateProjectFile` 对每个老文件报"暂无升级路径"，纯噪音）。
//
//   3. **`root` 永远是"当前页的权威副本"**（前向兼容镜像）。
//      页内所有编辑只改 `scene.root`；切页 / 保存 / 导出前才用 `collectPages()`
//      把它写回 `pages[activePageId].root`。这样渲染层那几百处 `scene.root` 一行都不用改。
//
//   4. 纯函数、零依赖 —— `tests/unit/scene-pages.test.mjs` 直接用 Node 的类型剥离跑。
// ============================================================================

/** 单页工程里那一页的固定 id（老文件升级上来就是它，保证迁移结果稳定可断言） */
export const DEFAULT_PAGE_ID = 'p_default';
export const DEFAULT_PAGE_NAME = '首页';
export const DEFAULT_PAGE_PATH = 'index.html';
/** 新页默认文件名前缀（真正落盘前会用序号去重） */
export const PAGE_PATH_SUFFIX = '.html';

/** 一页：名字给人看，path 是导出时的文件名，root 是这页的元素树 */
export interface ScenePage<R = unknown> {
  id: string;
  name: string;
  path: string;
  /**
   * 页面标题（导出成 `<title>`）。空 = 用 `name`（第 20 批）。
   *
   * 为什么要跟 `name` 分开：`name` 是**页栏上给人看的名字**（「首页」「关于我们」），
   * `<title>` 是**浏览器标签上显示的那句话**（「某某公司 · 官网首页」）——
   * 用户原话是要"加入可以修改 title"，如果直接改 name，页栏和标签栏会跟着一起变。
   */
  title?: string;
  /** 页面描述（导出成 `<meta name="description">`）。空 = 不输出这一行 */
  desc?: string;
  /**
   * favicon：**本机绝对路径**（正斜杠）或 `http(s)://` URL。空 = 用全局 `site.globalIcon`。
   *
   * 为什么不拆成 path/url 两个字段：这两者只有一个"显示 / 拷文件"的分支要判断，
   * 而判断规则就是"像不像 URL"（`lib/mediaPath.ts` 的 `isUrlLike`），一个字符串足够。
   */
  icon?: string;
  root: R;
}

/** 带页表的最小场景形状（真实的 SceneGraph 比这多字段，多出来的原样透传） */
export interface PagedSceneLike<R = unknown> {
  root: R;
  pages?: ScenePage<R>[];
  activePageId?: string;
}

export function makeDefaultPage<R>(root: R, name = DEFAULT_PAGE_NAME, path = DEFAULT_PAGE_PATH): ScenePage<R> {
  return { id: DEFAULT_PAGE_ID, name, path, root };
}

/** 这个场景是不是一页（老文件 / 从来没加过页） */
export function isSinglePage(scene: PagedSceneLike<unknown> | null | undefined): boolean {
  return !Array.isArray(scene?.pages) || scene!.pages!.length === 0;
}

/** 页数（老文件算 1 页） */
export function pageCount(scene: PagedSceneLike<unknown> | null | undefined): number {
  if (!scene) return 0;
  return Array.isArray(scene.pages) && scene.pages.length ? scene.pages.length : 1;
}

/** 当前页 id（老文件 = 默认页）；`pages` 里的 activePageId 失效时退到第一页 */
export function activePageIdOf(scene: PagedSceneLike<unknown> | null | undefined): string {
  if (!scene || isSinglePage(scene)) return DEFAULT_PAGE_ID;
  const pages = scene.pages!;
  const hit = pages.find((p) => p.id === scene.activePageId);
  return (hit || pages[0]).id;
}

/** 当前页的 id / name / path（页栏高亮与导出文件名要用） */
export function activePageOf<R>(scene: PagedSceneLike<R>): ScenePage<R> {
  if (isSinglePage(scene)) return makeDefaultPage(scene.root);
  const pages = scene.pages!;
  const hit = pages.find((p) => p.id === scene.activePageId) || pages[0];
  return hit;
}

/**
 * 把 `scene.root`（权威副本）写回当前页，返回**完整的页数组**。
 * 老文件（无 pages）会凭空造出默认页 —— 所以它同时是"加第二页前的准备动作"。
 */
export function collectPages<R>(scene: PagedSceneLike<R>): ScenePage<R>[] {
  if (isSinglePage(scene)) return [makeDefaultPage(scene.root)];
  const activeId = activePageIdOf(scene);
  return scene.pages!.map((p) => (p.id === activeId ? { ...p, root: scene.root } : p));
}

/** 生成一个新页 id：`p1` / `p2` …（按现有 id 的最大序号 +1，纯函数、可断言） */
export function nextPageId(pages: ScenePage<unknown>[]): string {
  let max = 0;
  for (const p of pages) {
    const m = /^p(\d+)$/.exec(p.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `p${max + 1}`;
}

/**
 * `about.html` / `about` / `关于` → 保证带上 `.html` 且不含非法字符。
 *
 * v0.4.7 第 18 批（网站结构）改口径：**允许子目录**（`pages/about.html`）。
 * 以前这里把 `/` 也当非法字符换成 `-`，于是结构面板里输入 `pages/about.html`
 * 会被存成 `pages-about.html` —— 用户看着自己写的路径"被改了还不知道为什么"。
 * 现在整条规则收敛到 `shared/siteMap.ts` 的 `normalizeRelPath`：
 *   · 允许 `/` 分目录，但 `..` / 盘符 / 绝对路径一律吃掉（不许跳出导出根）；
 *   · 每一段里的 Windows 非法字符换成 `-`；
 *   · 保证 `.html` 后缀。
 */
export function normalizePagePath(input: string, fallback = DEFAULT_PAGE_PATH): string {
  /**
   * ⚠ 本文件**必须零依赖**（`tests/unit/scene-pages.test.mjs` 用 Node 的类型剥离直接 import 它，
   *   Node 的 ESM 解析不认"无扩展名的同目录模块"，一 import 就 ERR_MODULE_NOT_FOUND）。
   *   所以这里把 `shared/siteMap.ts` 的 `normalizeRelPath` 规则**复刻一份**，
   *   并由 `tests/unit/site-map.test.mjs` 逐项对照两边输出是否一致（防漂移）。
   */
  const BAD = /[\\:*?"<>|]/g;
  let s = String(input || '').trim().replace(/\\/g, '/');
  s = s.replace(/^[a-zA-Z]+:\/*/, '').replace(/^\/+/, '');
  const segs: string[] = [];
  for (const raw of s.split('/')) {
    let seg = raw.replace(BAD, '-').replace(/\s+/g, '-').trim();
    if (!seg || seg === '.' || seg === '..') continue;
    seg = seg.replace(/^-+|-+$/g, '');
    if (seg) segs.push(seg);
  }
  let out = segs.join('/');
  if (!out) return fallback;
  const parts = out.split('/');
  const last = parts[parts.length - 1];
  if (!/\.html?$/i.test(last)) parts[parts.length - 1] = `${last}${PAGE_PATH_SUFFIX}`;
  else parts[parts.length - 1] = last.replace(/\.htm$/i, '.html');
  out = parts.join('/');
  return out;
}

/** 同目录下不重复的文件名（导出多页时用；`index.html` 被占就 `index-2.html`） */
export function uniquePagePath(want: string, taken: string[]): string {
  const base = normalizePagePath(want);
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(base.toLowerCase())) return base;
  const stem = base.replace(/\.html?$/i, '');
  for (let i = 2; i < 1000; i++) {
    const cand = `${stem}-${i}${PAGE_PATH_SUFFIX}`;
    if (!lower.has(cand.toLowerCase())) return cand;
  }
  return `${stem}-${Date.now()}${PAGE_PATH_SUFFIX}`;
}

/**
 * 读入归一化（**不改形状**）：
 *   · 没有 pages 的老文件 → 原样返回（单页工程的文件与内存形状完全保持 v2）；
 *   · 有 pages → 修好重复 / 缺失的 id、补 name/path、校正 activePageId，
 *     并把 `root` 对齐到当前页（镜像与页表冲突时**以页表为准**，因为页表才是多页的真源）。
 */
/**
 * 页面元信息字段的归一化：非字符串 / 纯空白一律当"没设置"。
 *
 * 为什么统一走这里而不是各处 `String(x || '')`：这三个字段的正规形状是
 * "要么不存在，要么是有内容的字符串"——空串留在对象里会让 `toStoredScene`
 * 的 pristine 判定、深比较与单测全都被"多出来的键"影响（见 normalizePages 里的注释）。
 */
function metaText(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

export function normalizePages<S extends PagedSceneLike<unknown>>(scene: S): S {
  if (!scene || typeof scene !== 'object') return scene;
  if (isSinglePage(scene)) return scene;

  const seen = new Set<string>();
  const pages: ScenePage<unknown>[] = [];
  for (const raw of scene.pages as ScenePage<unknown>[]) {
    if (!raw || typeof raw !== 'object' || !raw.root) continue;
    let id = String(raw.id || '');
    if (!id || seen.has(id)) id = nextPageId(pages);
    seen.add(id);
    const page: ScenePage<unknown> = {
      id,
      name: String(raw.name || `页面 ${pages.length + 1}`),
      path: normalizePagePath(raw.path || DEFAULT_PAGE_PATH),
      root: raw.root
    };
    /**
     * 第 20 批：`title` / `desc` / `icon` 必须手动搬过来 ——
     * 这个函数是**逐个字段重建** page 对象的，不显式带上就等于"读工程时把用户设的标题扔掉"。
     *
     * ⚠ 但只在**有值**时才写：老工程的 page 里没有这三个键，无条件写
     * `title: undefined` 会让对象凭空多出三个键（JSON 落盘虽会丢掉 undefined，
     * 但内存里的深比较 / tabStore 的脏判断 / 单测断言都会被这层"看不见的形状漂移"影响，
     * 第 4 批为此排查过很久）。
     */
    const title = metaText(raw.title);
    const desc = metaText(raw.desc);
    const icon = metaText(raw.icon).replace(/\\/g, '/');
    if (title) page.title = title;
    if (desc) page.desc = desc;
    if (icon) page.icon = icon;
    pages.push(page);
  }
  if (!pages.length) return scene;

  const activeId = pages.find((p) => p.id === scene.activePageId)?.id ?? pages[0].id;
  const activeRoot = pages.find((p) => p.id === activeId)!.root;
  return { ...scene, pages, activePageId: activeId, root: activeRoot };
}

/** 落盘前：单页且没改过名字/路径 → 剥掉 pages 字段，保持 v2 形状；否则写全页表 */
export function toStoredScene<S extends PagedSceneLike<unknown>>(scene: S): S {
  if (!scene || typeof scene !== 'object') return scene;
  const pages = collectPages(scene);
  const only = pages[0];
  /**
   * "没改过"= 名字 / 路径还是默认值、root 没有分叉、**并且没设过页面元信息**。
   *
   * 第 20 批为什么要补 `!title && !desc && !icon`：这三项只存在于 `pages[]` 里，
   * 单页工程如果不算进"改过"，用户设好标题一保存 → 落盘时 pages 被剥掉 → 重开工程
   * 标题凭空消失（最糟的那种"看起来存了其实没存"）。反过来，只要三项全空，
   * 判定结果就与第 4 批完全一致：老 .bcproj 的文件形状一个字节都不变。
   */
  const pristine =
    pages.length === 1 &&
    only.name === DEFAULT_PAGE_NAME &&
    only.path === DEFAULT_PAGE_PATH &&
    !only.title &&
    !only.desc &&
    !only.icon &&
    only.root === scene.root;

  if (pristine) {
    const out = { ...scene } as Record<string, unknown>;
    delete out.pages;
    delete out.activePageId;
    return out as S;
  }

  const activeId = activePageIdOf(scene);
  return { ...scene, pages, activePageId: activeId, root: pages.find((p) => p.id === activeId)!.root };
}

// ---------------------------------------------------------------------------
// 场景级操作（纯函数：进一个 scene，出一个新 scene；不碰 zustand、不碰 DOM）
// ---------------------------------------------------------------------------

/** 加一页**并切过去**（新页的 root 由调用方给 —— 渲染层用 createEmptyScene().root） */
export function addPage<R>(scene: PagedSceneLike<R>, opts: { name?: string; root: R; path?: string }): { scene: PagedSceneLike<R>; pageId: string } {
  const pages = collectPages(scene);
  const id = nextPageId(pages);
  const name = String(opts.name || `页面 ${pages.length + 1}`);
  const path = uniquePagePath(opts.path || defaultPathForPage(name), pages.map((p) => p.path));
  const page: ScenePage<R> = { id, name, path, root: opts.root };
  return {
    // 当前页直接换成新页：用户点「＋」就是要开始写这一页
    scene: { ...scene, pages: [...pages, page], activePageId: id, root: opts.root },
    pageId: id
  };
}

/** 中文名 → 默认文件名（导出时能直接当文件名用；不合法的字符交给 normalizePagePath 处理） */
export function defaultPathForPage(name: string): string {
  const s = String(name || '').trim();
  if (!s) return DEFAULT_PAGE_PATH;
  // 纯 ASCII 名字直接小写当文件名（About → about.html），中文名保留原字（导出时是合法文件名）
  const ascii = s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return normalizePagePath(ascii || s);
}

/** 删一页：只剩一页时返回 null（页栏要禁用删除键） */
export function removePage<R>(scene: PagedSceneLike<R>, pageId: string): PagedSceneLike<R> | null {
  const pages = collectPages(scene);
  if (pages.length <= 1) return null;
  const left = pages.filter((p) => p.id !== pageId);
  if (left.length === pages.length) return scene;
  const activeId = pageId === activePageIdOf(scene) ? left[0].id : activePageIdOf(scene);
  return { ...scene, pages: left, activePageId: activeId, root: left.find((p) => p.id === activeId)!.root };
}

/** 改名 / 改路径（两者都动，路径跟着名字走，除非显式给了 path） */
export function renamePage<R>(scene: PagedSceneLike<R>, pageId: string, patch: { name?: string; path?: string }): PagedSceneLike<R> {
  const pages = collectPages(scene);
  const next = pages.map((p) => {
    if (p.id !== pageId) return p;
    const name = patch.name !== undefined ? String(patch.name) : p.name;
    return { ...p, name, path: patch.path !== undefined ? normalizePagePath(patch.path) : p.path };
  });
  return { ...scene, pages: next, activePageId: activePageIdOf(scene) };
}

/** 页面元信息补丁：给了空串 = 删掉字段（回到"用页名 / 不输出 / 用全局图标"） */
export interface ScenePageMetaPatch {
  title?: string;
  desc?: string;
  icon?: string;
}

/**
 * 改一页的页面元信息（第 20 批）：`title` / `desc` / `icon`。
 *
 * 和 `renamePage` 是同一套约定（collectPages → 只改目标页 → 整张页表写回），
 * 只是补丁里的**空串等于删除字段**：留空串在文件里会让 `toStoredScene` 的 pristine
 * 判定永远失败 —— 用户明明没设标题，工程却被强制存了一份 pages（文件形状白白变化）。
 *
 * `root` 保持原样 —— collectPages 已经把当前页的最新内容写回页表了。
 */
export function setPageMeta<R>(scene: PagedSceneLike<R>, pageId: string, patch: ScenePageMetaPatch): PagedSceneLike<R> {
  const pages = collectPages(scene);
  const next = pages.map((p) => {
    if (p.id !== pageId) return p;
    const out: ScenePage<R> = { ...p };
    // 图标：本机路径统一成正斜杠（反斜杠在 <img src> / HTML 属性里会被当成转义）
    const title = patch.title === undefined ? out.title : metaText(patch.title);
    const desc = patch.desc === undefined ? out.desc : metaText(patch.desc);
    const icon = patch.icon === undefined ? out.icon : metaText(patch.icon).replace(/\\/g, '/');
    if (title) out.title = title;
    else delete out.title;
    if (desc) out.desc = desc;
    else delete out.desc;
    if (icon) out.icon = icon;
    else delete out.icon;
    return out;
  });
  return { ...scene, pages: next, activePageId: activePageIdOf(scene) };
}

/**
 * 把某一页移到第 `toIndex` 位（拖动排序用，v0.4.7 第 13 批）。
 * `root` 保持原样 —— collectPages 已经把当前页的最新内容写回页表了。
 */
export function reorderPage<R>(scene: PagedSceneLike<R>, pageId: string, toIndex: number): PagedSceneLike<R> {
  const pages = collectPages(scene);
  const from = pages.findIndex((p) => p.id === pageId);
  if (from < 0) return scene;
  const to = Math.max(0, Math.min(pages.length - 1, Math.round(toIndex)));
  if (to === from) return scene;
  const next = pages.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return { ...scene, pages: next, activePageId: activePageIdOf(scene), root: scene.root };
}

/**
 * 切到某一页：返回 { scene, changed }。
 * `changed === false` 表示 id 无效 / 已经是当前页（调用方别白清撤销栈）。
 * **撤销栈由调用方清**（`sceneStore.setScene` 会清），这里只管数据。
 */
export function activatePage<R>(scene: PagedSceneLike<R>, pageId: string): { scene: PagedSceneLike<R>; changed: boolean } {
  const pages = collectPages(scene);
  const target = pages.find((p) => p.id === pageId);
  if (!target) return { scene, changed: false };
  if (!isSinglePage(scene) && activePageIdOf(scene) === pageId) return { scene, changed: false };
  return {
    scene: { ...scene, pages, activePageId: target.id, root: target.root },
    changed: true
  };
}

/** 页表摘要（页栏 / manifest / 导出目录用）：只有 id/name/path，不含树 */
export function pageSummary(scene: PagedSceneLike<unknown>): { id: string; name: string; path: string }[] {
  return collectPages(scene).map((p) => ({ id: p.id, name: p.name, path: p.path }));
}
