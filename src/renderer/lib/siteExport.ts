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
import { appAlert, appChoose } from '@lib/appConfirm';
import { exportHTML } from '@lib/exporter';
import { showToast } from '@lib/toast';
import { useScene } from '@store/sceneStore';
import { useTabStore } from '@store/tabStore';
import { collectPages, pageCount } from '@shared/scenePages';
import { siteOf, rewritePageLinks, pageExportPath, type SiteConfig, type SitePageLike } from '@shared/siteMap';

export interface SiteExportResult {
  ok: boolean;
  canceled?: boolean;
  outDir?: string;
  files?: string[];
  copied?: number;
  inlined?: number;
  cleaned?: number;
  projectPath?: string;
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

/** 这一页最终的导出 HTML（含 a 标签重写） */
function pageHtml(scene: ReturnType<typeof useScene.getState>['scene'], pageRoot: unknown, pageId: string, pages: SitePageLike[]): string {
  const base = exportHTML({ ...scene, root: pageRoot as never }).html;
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
  const pages: SitePageLike[] = collectPages(scene).map((p) => ({
    id: p.id,
    name: p.name,
    path: pageExportPath(p)
  }));

  // ① 素材策略：三选一（导出 / 不导出（内联）/ 取消）
  //    · 自动化导出（探针）不弹这一问 —— 没人点它，会一直卡在等确认框；
  //    · 网页版也不弹：它导出的是一个 zip，"素材文件"始终在里面（见 adapter/browser.ts），
  //      问了也没得选。
  const isWebHost = typeof window.bc.pickExportDir !== 'function';
  let includeAssets = typeof opts.includeAssets === 'boolean' ? opts.includeAssets : site.includeAssets;
  if (!opts.skipAssetPrompt && !window.bc.autoExport && !isWebHost) {
    const choice = await appChoose({
      title: '导出网站文件夹',
      body:
        `会把 ${pages.length > 1 ? `${pages.length} 个页面` : '这个页面'}写到导出的文件夹里`
        + `（素材目录：${site.assetDir}${site.assetByKind ? '（按类型分子目录）' : ''}）。\n\n`
        + '要不要一起导出素材文件（图片 / 视频 / 音频）？\n'
        + '· 导出素材文件：网页引用「素材目录」里的文件，网页本身很小，适合部署到网站；\n'
        + '· 不导出（内联）：素材直接写进网页里，文件数量少，但网页会变得很大。',
      okText: '导出素材文件',
      altText: '不导出（内联）',
      cancelText: '取消',
      danger: false
    });
    if (choice === 'cancel') return { ok: false, canceled: true };
    includeAssets = choice === 'ok';
  }

  // ② 逐页渲染 + a 标签按结构重写
  const list = collectPages(scene);
  const payloadPages = list.length > 1
    ? list.map((p, i) => ({
      id: p.id,
      path: pages[i]?.path ?? pageExportPath(p),
      html: pageHtml(scene, p.root, p.id, pages)
    }))
    : undefined;
  const first = exportHTML(scene);

  const res = await window.bc.exportSite({
    html: payloadPages ? payloadPages[0].html : pageHtml(scene, scene.root, pages[0]?.id ?? '', pages),
    scene,
    projectName: tab?.name || '我的网页',
    projectPath: tab?.filePath || '',
    site: { ...site, includeAssets },
    clean: true,
    ...(opts.outDir || site.exportDir ? { outDir: opts.outDir || site.exportDir } : {}),
    ...(payloadPages ? { pages: payloadPages } : {})
  });

  if (res.canceled) return { ok: false, canceled: true };
  if (!res.ok) {
    await appAlert('导出失败：' + (res.error ?? '未知错误'), '导出失败');
    return { ok: false, error: res.error };
  }

  // ③ 记回工程：绑定目录 + 素材策略（下次直接覆盖导出）
  useScene.getState().setSite({
    ...(res.outDir ? { exportDir: res.outDir } : {}),
    includeAssets
  });

  // ④ 收尾提示（与前几批一致的"导出成功"卡片）
  const warn = first.warnings.length ? `\n\n有 ${first.warnings.length} 条样式告警，可在导出前体检里看。` : '';
  showToast(
    `已导出到 ${res.outDir}（${res.files?.length ?? 0} 个页面`
    + (includeAssets ? `，复制 ${res.copied ?? 0} 个素材` : '，素材已内联')
    + '）'
  );
  const relFiles = (res.files ?? []).map((f) => f.replace(res.outDir ?? '', '').replace(/^[\\/]/, ''));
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
    + (res.projectPath ? `\n工程副本：${res.projectPath}` : '')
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
