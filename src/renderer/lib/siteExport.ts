// ============================================================================
// BlockCanvas · 「导出网站文件夹」的统一入口（v0.4.7 第 18 批）
// ----------------------------------------------------------------------------
// 为什么单独一个模块：这条流程要同时被**工具栏的「导出 HTML」**和**网站结构面板的
// 「导出到文件夹」**调用。以前导出逻辑写在 Toolbar 里，任何第二个入口都会复制一遍，
// 而这里最容易漂移的恰恰是"链接重写 / 素材策略 / 绑定目录"三件事。
//
// 流程（每一步都对应一条用户口述）：
//   ① 先把每页的 a 标签按结构重写（`rewritePageLinks`）——「用 a 标签关联页面时相对位置不要错」；
//   ② **先问要不要导出素材文件**（三选一：导出 / 不导出（内联）/ 取消）——
//      「导出的时候不要直接把素材文件放进去，先有一个提示问要不要导出素材文件」；
//   ③ 调主进程写盘（页面进子目录、素材进配置的目录、覆盖旧清单）——
//      「绑定一个文件夹以后导出就直接覆盖，旧内容直接删除」；
//   ④ 成功后把 `site.exportDir` / `site.includeAssets` 记回工程 —— 下次导出直接覆盖，
//      不再问目录（见主进程 payload.outDir）。
// ============================================================================
// 第 20 批：`appChoose` 的三选一（导出素材 / 内联 / 取消）已删 —— 素材一律强制带出去，
// 这个 import 也就只剩 `appAlert`（成功 / 失败提示）。
import { appAlert } from '@lib/appConfirm';
import { bcImgRef } from '@lib/bcImgRef';
import { exportHTML, type ExportHead } from '@lib/exporter';
import { showToast } from '@lib/toast';
import { useExportProgress } from './exportProgress';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { collectPages, pageCount, activePageOf } from '@shared/scenePages';
import { siteOf, rewritePageLinks, pageExportPath, type SiteConfig, type SitePageLike } from '@shared/siteMap';

export interface SiteExportResult {
  ok: boolean;
  canceled?: boolean;
  outDir?: string;
  files?: string[];
  copied?: number;
  inlined?: number;
  cleaned?: number;
  manifestFiles?: string[];
  /** 本次导出的页面数（提示文案用） */
  pageCount?: number;
  error?: string;
}

export interface SiteExportOptions {
  /** 跳过"要不要导出素材"的提问（探针 / 已由面板里的开关决定） */
  skipAssetPrompt?: boolean;
  /** 强制带上/不带素材（不给就用 site.includeAssets） */
  includeAssets?: boolean;
  /** 强制导出目录（不给就用 site.exportDir；再没有就让主进程弹目录对话框） */
  outDir?: string;
}

/**
 * favicon 的来源（本页 `page.icon` 或全局 `site.globalIcon`）→ `<link rel="icon" href>` 的值。
 *
 * 两种情况（用户口径：「空 = 用全局」，所以调用方已经把两条来源合并好了再进来）：
 *   · http(s) 外链 → 原样写进去（托管在别处的图标，浏览器直接请求）；
 *   · 本机绝对路径 → 换成 `bc-img://file/<百分号编码>`。为什么要过协议：
 *       ① 画布 / 素材面板本来就靠这个协议显示本机文件，行为一致；
 *       ② **导出侧自包含**的关键：siteWriter 会扫每页 HTML 里的 `bc-img://(asset|file)/…`，
 *          把指向的文件拷进素材目录、再把 href 重写成相对路径 —— 用户不用手动放 favicon。
 *     先 `replace(/\\/g, '/')` 再整段 encodeURIComponent：Windows 用户选出来的是反斜杠，
 *     而主进程的 `resolveMediaFile` 只认 `/`；整段编码顺带把空格 / 中文 / `#` / `?`
 *     原样送达（不编码的话浏览器会把 `#` 之后当锚点截掉，路径就断了）。
 */
function iconRefOf(icon: string | undefined | null): string | undefined {
  const s = String(icon ?? '').trim();
  if (!s) return undefined;
  /**
   * 具体转换复用 `lib/bcImgRef` 的 `bcImgRef()`：http(s) / data: / blob: / 已是我们自己的
   * 协议 → 原样；本机绝对路径（含 `file://` 头、UNC、反斜杠）→ `bc-img://file/<百分号编码>`。
   * 为什么不在这里再写一遍 `'bc-img://file/' + encodeURIComponent(...)`：这条规则
   * 第 20 批已经收敛到那个文件了（各写一份的下场见它文件头的注释 —— 边界只改到一处，
   * 其余地方静默坏掉）。
   *
   * 再把 `)` 补编码：`encodeURIComponent` **不编码** `!'()*-._~`，而 siteWriter 扫素材引用的
   * 正则是 `bc-img://(asset|file)/[^"'\\\s)]+` —— 文件名带右括号（`logo (1).png`
   * 这种下载来的名字很常见）会被截断成一个不存在的路径，favicon 就悄悄没被拷进导出目录。
   * 编码成 `%29` 之后主进程 `decodeURIComponent` 得到的仍是原来的 `)`，路径不受影响。
   */
  return (bcImgRef(s) || '').replace(/\)/g, '%29') || undefined;
}

/**
 * 某一页的导出 `<head>`（v0.4.8 抽出，供网站结构预览与 Ctrl+P 预览共用）。
 * 口径与整站导出一致：title 缺省用页名、description 空则不写、favicon 本页优先再全局。
 */
export function exportHeadOfPage(
  scene: ReturnType<typeof useScene.getState>['scene'],
  pageId?: string
): ExportHead {
  const site = siteOf(scene);
  const pages = collectPages(scene);
  const p = (pageId ? pages.find((x) => x.id === pageId) : undefined) || activePageOf(scene) || pages[0];
  return {
    // v0.4.7 第 6 轮：HTML 导入项目以原始 <title> 为准（页面名可能被用户改成"首页"）
    title: scene.importedDoc?.title || p?.title || p?.name,
    description: p?.desc,
    iconHref: iconRefOf(p?.icon || site.globalIcon)
  };
}

/** 两个目录是否同一个（Windows 大小写 / 斜杠都不敏感） */
export function sameExportDir(a: string | undefined, b: string | undefined): boolean {
  const norm = (s: string | undefined) => String(s ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const x = norm(a);
  return x !== '' && x === norm(b);
}

/** 这一页最终的导出 HTML（含 `<head>` 三件套 + a 标签重写） */
function pageHtml(
  scene: ReturnType<typeof useScene.getState>['scene'],
  pageRoot: unknown,
  pageId: string,
  pages: SitePageLike[],
  head?: ExportHead
): string {
  const base = exportHTML({ ...scene, root: pageRoot as never }, head).html;
  return rewritePageLinks(base, pageId, pages);
}

/**
 * 导出当前会话为"网站文件夹"。
 *
 * ⚠ 一定在**当前标签**上调用：`scene` 是当前文档，多页导出靠它逐页渲染。
 */
export async function exportSiteFolder(opts: SiteExportOptions = {}): Promise<SiteExportResult> {
  const scene = useScene.getState().scene;
  const tab = useTabStore.getState().tabs.find((t) => t.id === useTabStore.getState().activeTabId);
  const site: SiteConfig = siteOf(scene);
  const progress = useExportProgress.getState();
  progress.begin(`正在导出《${tab?.name || '我的网页'}》`);
  let offTasks: (() => void) | null = null;
  if (typeof window !== 'undefined' && typeof window.bc?.onTasksChanged === 'function') {
    offTasks = window.bc.onTasksChanged((list) => {
      const t = list.find((x) => x.kind === 'export' && x.status === 'running');
      if (t) {
        useExportProgress.getState().patch({
          detail: String(t.detail || '正在写入文件…'),
          pct: 30 + Math.round((Number(t.pct) || 0) * 0.65)
        });
      }
    });
  }
  const closeProgress = async (delay = 0) => {
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    if (offTasks) { try { offTasks(); } catch { /* ignore */ } offTasks = null; }
    useExportProgress.getState().close();
  };
  const pages: SitePageLike[] = collectPages(scene).map((p) => ({
    id: p.id,
    name: p.name,
    path: pageExportPath(p)
  }));

  // ① 素材策略：**不再问**，一律把素材文件写进导出目录的「素材目录」里
  //   v0.4.7 第 20 批（用户原话）：「现在不要有是否确认导出素材了，直接强制把所有素材塞到那个文件夹。」
  //   以前这里是个三选一确认框（导出素材 / 不导出（内联）/ 取消），理由写在需求清单第 18 批；
  //   现在取消提问，理由也变了：
  //     · 内联会把网页撑大得离谱（一首视频几十 MB 直接写进 html），对"网站项目"来说是歪路；
  //     · 导出目录里的素材由主进程按清单写入（只覆盖同名、绝不删用户自己的文件），
  //       所以"强制带上"不会破坏用户文件夹；
  //     · 少一次点击，自动化导出（探针 / BC_AUTO_EXPORT）也不用再特判。
  //   ⚠ 保留 `opts.includeAssets === false` 这一个显式旁路：单测/探针要能构造"没有素材"
  //     的导出场景；界面上的任何入口都不再传它。
  const includeAssets = opts.includeAssets === false ? false : true;
  // ② 逐页渲染 + a 标签按结构重写
  const list = collectPages(scene);
  /**
   * 每页 `<head>` 的三件套（第 20 批：标题 / 描述 / favicon）。
   *
   * 取值口径（每一行都对应一条用户口述）：
   *   · `title`：本页没设就用**页名** —— 用户口径「空 = 用 name」；页名也没有时导出器
   *     自己会退回旧的固定文案，所以这里不必再判空；
   *   · `description`：空就空着（不写 meta）。写一条空的 description 会把浏览器/搜索引擎
   *     的自动摘要顶掉，比没有更糟；
   *   · favicon：本页 `page.icon` 优先、否则全局 `site.globalIcon` —— 「空 = 用全局」。
   *
   * 为什么用 Map 而不是塞进 `pages` 数组：`pages` 是 `SitePageLike[]`，同时被
   * `rewritePageLinks` 用来算相对链接，它的形状必须保持"只有 id/name/path"（那是纯逻辑层的契约）。
   */
  const heads = new Map<string, ExportHead>();
  for (const p of list) {
    heads.set(p.id, {
      title: p.title || p.name,
      description: p.desc,
      iconHref: iconRefOf(p.icon || site.globalIcon)
    });
  }
  const headOf = (pageId: string | undefined): ExportHead | undefined => heads.get(pageId ?? '');

  let payloadPages: { id: string; path: string; html: string }[] | undefined;
  if (list.length > 1) {
    payloadPages = [];
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      payloadPages.push({
        id: p.id,
        path: pages[i]?.path ?? pageExportPath(p),
        html: pageHtml(scene, p.root, p.id, pages, headOf(p.id))
      });
      useExportProgress.getState().patch({
        detail: `正在生成页面 ${i + 1}/${list.length}：${p.name}`,
        pct: 4 + Math.round(((i + 1) / list.length) * 26)
      });
      // 让出一帧，进度弹窗才能真的动起来（大项目逐页生成不会把界面冻住）
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const first = exportHTML(scene, exportHeadOfPage(scene));
  useExportProgress.getState().patch({ detail: '正在写入文件…', pct: 32 });

  const res = await window.bc.exportSite({
    html: payloadPages
      ? payloadPages[0].html
      : pageHtml(scene, scene.root, pages[0]?.id ?? '', pages, headOf(pages[0]?.id)),
    scene,
    projectName: tab?.name || '我的网页',
    projectPath: tab?.filePath || '',
    site: { ...site, includeAssets },
    clean: true,
    // 上次导出清单存在工程里（不再写 .bc-site.json）；只有目录没换才按它清旧文件
    ...((opts.outDir || site.exportDir) && sameExportDir(site.lastExportDir, opts.outDir || site.exportDir)
      ? { previousFiles: site.lastExportFiles }
      : {}),
    // 结构里的 css / js / 空文件夹（第 20 批）：主进程照这份清单建文件 / 建目录，
    // 并记进 `.bc-site.json`，下次导出能按清单清掉（见 siteWriter 的 recordDir）
    files: site.files,
    ...(opts.outDir || site.exportDir ? { outDir: opts.outDir || site.exportDir } : {}),
    ...(payloadPages ? { pages: payloadPages } : {})
  });

  if (res.canceled) {
    await closeProgress();
    return { ok: false, canceled: true };
  }
  if (!res.ok) {
    useExportProgress.getState().patch({ phase: 'error', error: res.error || '未知错误', detail: '导出失败：' + (res.error ?? '未知错误') });
    await closeProgress(500);
    await appAlert('导出失败：' + (res.error ?? '未知错误'), '导出失败');
    return { ok: false, error: res.error };
  }

  useExportProgress.getState().patch({
    phase: 'done',
    pct: 100,
    detail: `已导出到 ${res.outDir ?? ''}`
  });
  // 完成态停留一下：小项目导得很快，不留一会儿用户什么都看不见
  await closeProgress(420);

  // ③ 记回工程：绑定目录 + 素材策略（下次直接覆盖导出）
  useScene.getState().setSite({
    ...(res.outDir ? { exportDir: res.outDir } : {}),
    includeAssets,
    ...(res.outDir ? { lastExportDir: res.outDir } : {}),
    lastExportFiles: res.manifestFiles ?? []
  });

  // ④ 收尾提示（与前几批一致的"导出成功"卡片）
  const warn = first.warnings.length ? `\n\n有 ${first.warnings.length} 条样式告警，可在导出前体检里看。` : '';
  /**
   * ⚠ 第 20 批：`res.files` 现在**不只有页面** —— 结构里的 css / js / 空文件夹也会列进来
   * （主进程按同一份清单写盘、写 `.bc-site.json`）。下面两句里的 "N 个页面" 是探针断言过的
   * 口径（`probe-v047-export` 断言「共 2 个页面」），所以只数 `.html`：
   * 页面数 = html 文件数，css / js / 目录既不计数也不进"页面"列表。
   */
  const relFiles = (res.files ?? [])
    .filter((f) => /\.html$/i.test(f))
    .map((f) => f.replace(res.outDir ?? '', '').replace(/^[\\/]/, ''));
  showToast(
    `已导出到 ${res.outDir}（${relFiles.length} 个页面`
    + (includeAssets ? `，复制 ${res.copied ?? 0} 个素材` : '，素材已内联')
    + '）'
  );
  void appAlert(
    '网站已导出到：\n' + (res.outDir ?? '')
    // 前面这句保留旧的写法（"共 N 个页面：a、b"）—— 探针按它断言，别随手改文案
    + (relFiles.length > 1
      // 多页与单页的文案分开：单页沿用旧口径（探针与用户都习惯"入口文件：index.html"）
      ? `\n\n共 ${relFiles.length} 个页面：${relFiles.join('、')}`
      : '\n\n入口文件：index.html')
    + (includeAssets
      ? `\n素材：${res.copied ?? 0} 个，放在 ${site.assetDir}/`
      : `\n素材：已内联进网页（${res.inlined ?? 0} 个）`)
    + (res.cleaned ? `\n\n已清理上次导出的 ${res.cleaned} 个旧文件。` : '')
    + '\n\n这个工程以后导出会直接覆盖这个文件夹。' + warn,
    '导出成功'
  );
  return { ...res, pageCount: pageCount(scene) };
}

/** 「绑定文件夹」：只选目录、不导出（网页版没有这个能力 → 返回空） */
export async function pickSiteFolder(defaultPath?: string): Promise<string> {
  if (typeof window.bc.pickExportDir !== 'function') return '';
  const res = await window.bc.pickExportDir({ defaultPath });
  return res.ok ? String(res.dir ?? '') : '';
}
