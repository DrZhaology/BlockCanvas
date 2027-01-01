// BlockCanvas · 导出相关 IPC（export:*）
//
// 集中处理"把编辑器做出来的东西写到磁盘"：单页 HTML / HTML+工程副本 / 网站文件夹 / 目录记忆。
//
// 四条必须原样保留的行为（改造前就有的，探针和用户都依赖）：
//   1. **自动化环境变量**：`BC_AUTO_EXPORT_PATH`（给文件路径）/ `BC_AUTO_EXPORT_DIR`（给目录）
//      直接跳过对话框 —— probe-table 等探针靠它无人值守导出。
//   2. **跨盘符**：图片在 D:、导出到 E: 时无法写相对路径 → 保留绝对路径并**计数**，
//      让界面能提示"有 N 个素材是绝对路径，换机器会丢"。
//   3. **重名不覆盖**：同目录导出两次变成 `a-2.png`。
//   4. **拷不过去就内联**：素材复制失败时退回 data URI（宁可文件大，也不破图）。
//
// 以及一条 v0.4.5 的：export:site 会顺手存一份 .bcproj 副本（HTML 逆向成本高，双写防丢）。
import { app, ipcMain, shell } from 'electron';
import { join, basename, dirname, isAbsolute as isAbsolutePath } from 'node:path';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dataRoot } from '../userData';
import { collectSceneAssets } from '../assets';
import { assetsOnlyKeptInDir } from '../assetRegistry';
import { writeProject } from '../projectFile';
import { startManualTask, updateManualTask, finishManualTask } from '../tasks';
import { showSaveDialog, showOpenDialog } from './context';
// v0.4.7 第 18 批：网站结构（页面进子目录 / 素材目录可配 / a 标签相对链接）
// —— 与渲染层、单测共用同一份纯逻辑（src/shared/siteMap.ts）
import { normalizeRelPath, normalizeSiteFiles, siteOf, type SiteConfig, type SiteFile } from '../../shared/siteMap';
// v0.4.7 第 18 批：写盘逻辑（清单式覆盖 / 素材落位 / 逐页相对路径）拆到 siteWriter.ts
import { writeSiteFolder, cleanExportedFiles } from '../siteWriter';

// ── 导出目录记忆（data/export-dirs.json） ────────────────────────────────
function exportDirsPath(): string {
  return join(dataRoot(), 'export-dirs.json');
}

function readExportDirs(): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(exportDirsPath(), 'utf-8'));
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function rememberExportDir(key: string, dir: string): void {
  if (!key || !dir) return;
  try {
    const all = readExportDirs();
    all[key] = dir;
    writeFileSync(exportDirsPath(), JSON.stringify(all, null, 2), 'utf-8');
  } catch { /* 记不住不影响导出 */ }
}

/** 取上次导出目录（没有就退到下载目录 / 数据根） */
function lastExportDir(key: string): string {
  const saved = key ? readExportDirs()[key] : '';
  if (saved && existsSync(saved)) return saved;
  try {
    const d = app.getPath('downloads');
    if (d && existsSync(d)) return d;
  } catch { /* 忽略 */ }
  return dataRoot();
}

function countNodes(node: unknown): number {
  let n = 0;
  const walk = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    n += 1;
    const kids = (x as { children?: unknown[] }).children;
    if (Array.isArray(kids)) for (const k of kids) walk(k);
  };
  walk(node);
  return Math.max(0, n - 1);
}

// ============================================================================
export function registerExportIpc(): void {
  /** 拿上次的导出目录（渲染层用在按钮上显示"上次导到 D:/site"） */
  ipcMain.handle('export:last-dir', (_evt, key: string) => lastExportDir(String(key || '')));

  /** 单页 HTML */
  ipcMain.handle('export:html', async (_evt, html: string, defaultName = 'index.html') => {
    const autoPath = process.env['BC_AUTO_EXPORT_PATH'];
    if (autoPath) {
      try {
        mkdirSync(dirname(autoPath), { recursive: true });
        writeFileSync(autoPath, html, 'utf-8');
        return { ok: true, path: autoPath };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }
    const defaultDir = app.getPath('downloads') || join(dataRoot(), 'projects');
    const res = await showSaveDialog({
      title: '导出 HTML 网页文件',
      defaultPath: join(defaultDir, defaultName),
      filters: [{ name: 'HTML 网页文件', extensions: ['html', 'htm'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      mkdirSync(join(res.filePath, '..'), { recursive: true });
      writeFileSync(res.filePath, html, 'utf-8');
      return { ok: true, path: res.filePath };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  /** HTML + 同目录 .bcproj（HTML 逆向成本高，双写防丢） */
  ipcMain.handle('export:html-with-project', async (
    _evt, html: string, scene: unknown, defaultName = 'index.html', projectName = '我的网页'
  ) => {
    try {
      const autoPath = process.env['BC_AUTO_EXPORT_PATH'];
      let htmlPath = '';
      if (autoPath) {
        mkdirSync(dirname(autoPath), { recursive: true });
        writeFileSync(autoPath, html, 'utf-8');
        htmlPath = autoPath;
      } else {
        const defaultDir = app.getPath('downloads') || join(dataRoot(), 'projects');
        const res = await showSaveDialog({
          title: '导出 HTML 网页文件（同时保存工程）',
          defaultPath: join(defaultDir, defaultName),
          filters: [{ name: 'HTML 网页文件', extensions: ['html', 'htm'] }]
        });
        if (res.canceled || !res.filePath) return { ok: false, canceled: true };
        mkdirSync(join(res.filePath, '..'), { recursive: true });
        writeFileSync(res.filePath, html, 'utf-8');
        htmlPath = res.filePath;
      }
      const projectPath = htmlPath.replace(/\.html?$/i, '.bcproj');
      try {
        // projectDir = 同目录：把 src 里的相对写法解析成绝对路径（绝对/权威路径不受影响）
        const c = collectSceneAssets(scene, { projectDir: dirname(projectPath) });
        writeProject(projectPath, {
          name: projectName,
          scene: c.scene,
          assets: c.assets,
          meta: { elementCount: countNodes((scene as { root?: unknown })?.root) }
        });
      } catch { /* 工程副本失败不影响网页导出 */ }
      return { ok: true, htmlPath, projectPath };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  /**
   * 导出"网站文件夹"：index.html + assets/*（直接扔到静态托管就能上线）。
   * 会挂一个可见任务，进度能在工具栏「任务」里看到。
   *
   * v0.4.7 第 4 批（多页工程）：payload 多一个可选的 `pages: [{ path, html }]`。
   *   · 不传 = 单页，行为和以前完全一样；
   *   · 传了 = 逐页写各自的 html（`about.html` / `index.html`…），**素材只拷一份**。
   *
   * v0.4.7 第 18 批（网站结构）改了四处：
   *   · `pages[].path` **允许子目录**（`pages/about.html`），写盘前 mkdir -p；
   *   · 素材目录可配（`site.assetDir` / `site.assetByKind`），不再写死 `assets/`；
   *   · 每个页面里的素材引用按**它自己的目录**算相对路径（子目录里的页面要写 `../assets/x.png`）；
   *   · `clean !== false` 时先按清单删掉上次导出的文件（只删自己写过的，见 SITE_MANIFEST）。
   */
  ipcMain.handle('export:site', async (_evt, payload: {
    html: string; scene: unknown; projectName?: string; projectPath?: string;
    pages?: { id?: string; path: string; html: string }[];
    /** 网站结构（不传 = 老行为：素材进 assets/、页面平铺） */
    site?: Partial<SiteConfig>;
    /**
     * 结构里的 css / js / 空文件夹（第 20 批）。
     *
     * 为什么不从 `site.files` 里就地读：`site` 在本文件里只被 `siteOf` 归一化后使用，
     * 而 files 的**写盘策略**（建空文件 / 建空目录 / 记进清单）属于 siteWriter 的领域，
     * 单独一条入参让"页面 payload"与"结构 payload"来自渲染层的同一次快照，
     * 也方便旧入口（探针 / 插件）只传 pages 而不带结构。
     */
    files?: SiteFile[];
    /** 覆盖旧导出（默认 true） */
    clean?: boolean;
    /** v0.4.8：上次导出清单（工程文件里存的）：只清这些相对路径 */
    previousFiles?: string[];
    /**
     * 已经绑定过的导出文件夹（v0.4.7 第 18 批）。
     * 给了就直接写这里、**不再弹目录对话框** —— 用户口径：「绑定一个文件夹以后导出就直接覆盖」。
     */
    outDir?: string;
  }) => {
    const { html, projectName = '我的网页', projectPath = '' } = payload || ({} as never);
    const key = String(projectPath || projectName || '').trim();

    // ① 先定导出目录：自动化环境变量优先，否则问用户
    let outDir = '';
    const autoFile = process.env['BC_AUTO_EXPORT_PATH'];
    let htmlFileName = 'index.html';
    const autoDir = process.env['BC_AUTO_EXPORT_DIR'];
    const bound = String(payload?.outDir ?? '').trim();
    if (bound && isAbsolutePath(bound)) {
      // 绑定的目录：直接用（不弹框）。不存在就建出来 —— "绑定了就一直是这个文件夹"。
      outDir = bound;
    } else if (autoFile) {
      outDir = dirname(autoFile);
      htmlFileName = basename(autoFile);
    } else if (autoDir) {
      outDir = autoDir;
    } else {
      const res = await showOpenDialog({
        title: '选择导出位置（会在这个文件夹里生成 index.html 与 assets/）',
        defaultPath: lastExportDir(key),
        properties: ['openDirectory', 'createDirectory']
      });
      if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
      outDir = res.filePaths[0];
    }

    const site: SiteConfig = siteOf({ site: payload?.site });
    /**
     * 多页：每页一个 html 文件；单页沿用 htmlFileName（可能是用户选的文件名）。
     * 第 18 批：path 允许子目录，这里统一归一化（吃掉 ../ 与盘符）+ 兜底去重 ——
     * 真撞名在 UI 里已经报 error 了，但导出来自别的入口（比如旧探针/插件）时不能互相覆盖。
     */
    const pageList: { id: string; path: string; html: string }[] = (() => {
      const raw = Array.isArray(payload?.pages) ? payload.pages.filter((p) => p && p.html) : [];
      if (raw.length <= 1) {
        return [{ id: String(raw[0]?.id ?? ''), path: normalizeRelPath(htmlFileName, { ensureHtml: true }), html }];
      }
      const used = new Set<string>();
      return raw.map((p, i) => {
        let rel = normalizeRelPath(String(p.path || `page-${i + 1}.html`), {
          ensureHtml: true, fallback: `page-${i + 1}.html`
        });
        if (used.has(rel.toLowerCase())) {
          const m = /^(.*?)(\.[^./]+)?$/.exec(rel);
          const stem = m?.[1] ?? rel;
          const ext = m?.[2] ?? '';
          let k = 2;
          while (used.has(`${stem}-${k}${ext}`.toLowerCase())) k += 1;
          rel = `${stem}-${k}${ext}`;
        }
        used.add(rel.toLowerCase());
        return { id: String(p.id ?? ''), path: rel, html: p.html };
      });
    })();

    const task = startManualTask({
      kind: 'export',
      title: `导出网站《${projectName}》`,
      detail: pageList.length > 1 ? `准备导出 ${pageList.length} 个页面…` : '准备导出…',
      dest: outDir
    });

    try {
      const r = await writeSiteFolder({
        outDir,
        projectDir: projectPath ? join(projectPath, '..') : '',
        projectName,
        site,
        clean: payload?.clean !== false,
        previousFiles: Array.isArray(payload?.previousFiles) ? payload.previousFiles.map(String) : undefined,
        pages: pageList,
        // 再归一化一次：IPC 的另一端可能是旧探针 / 插件，路径不能直接信（`..` 会写出根外）
        files: normalizeSiteFiles(payload?.files),
        onProgress: (patch) => updateManualTask(task.id, patch)
      });
      rememberExportDir(key, outDir);
      finishManualTask(task.id, {
        ok: true,
        detail: `已导出到 ${outDir}（${pageList.length > 1 ? `${pageList.length} 个页面，` : ''}`
          + (site.includeAssets
            ? `复制 ${r.copied} 个媒体文件${r.crossDrive > 0 ? `，${r.crossDrive} 个跨盘符保留绝对路径` : ''}`
            : '素材已内联（未导出素材文件）')
          + (r.cleaned > 0 ? `，清理旧文件 ${r.cleaned} 个` : '')
          + '）'
      });
      return {
        ok: true,
        outDir,
        htmlPath: r.htmlPath,
        files: r.files,
        copied: r.copied,
        crossDrive: r.crossDrive,
        manifestFiles: r.manifestFiles,
        cleaned: r.cleaned,
        inlined: r.inlined
      };
    } catch (e) {
      finishManualTask(task.id, { ok: false, error: (e as Error).message });
      return { ok: false, error: (e as Error).message };
    }
  });

  /** 在系统文件管理器里打开导出目录 */
  ipcMain.handle('export:open-dir', async (_evt, dir: string) => {
    try {
      const d = String(dir ?? '');
      if (d && existsSync(d)) await shell.openPath(d);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });

  /**
   * 只选一个文件夹（v0.4.7 第 18 批）：给"网站结构"面板的「绑定文件夹」按钮用。
   *
   * 为什么不复用 export:site：那个会**立刻导出**。绑定是"先把地址定下来"，
   * 用户可能还要接着改结构，不该顺手写一版文件出去。
   */
  ipcMain.handle('export:pick-dir', async (_evt, opts: { title?: string; defaultPath?: string } | undefined) => {
    const res = await showOpenDialog({
      title: String(opts?.title || '选择导出文件夹（绑定的项目以后就导到这里）'),
      defaultPath: String(opts?.defaultPath || '') || undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    return { ok: true, dir: res.filePaths[0] };
  });

  /** v0.4.8：切换导出文件夹时，按工程里的上次导出清单清理旧文件夹里的导出文件 */
  ipcMain.handle('export:clean-files', async (_evt, payload: { dir?: string; files?: string[] } | undefined) => {
    try {
      const dir = String(payload?.dir ?? '').trim();
      const files = Array.isArray(payload?.files) ? payload.files.map(String) : [];
      if (!dir || files.length === 0) return { ok: true, cleaned: 0 };
      // v0.4.7 第 23 批收尾：若某些素材的源文件已丢失、唯一找到的位置就在这个旧导出目录里，
      // 先把它们找出来 → 拒绝清理（不能把最后一份删掉）。用户应先冻结到项目或重新定位。
      const depend = assetsOnlyKeptInDir(dir);
      if (depend.length > 0) {
        return { ok: false, cleaned: 0, blocked: true, assets: depend, error: `有 ${depend.length} 个素材的源文件已丢失，只存在于旧导出目录里。请先到素材栏「冻结到项目」或「重新定位源文件」，再清理。` };
      }
      return { ok: true, cleaned: cleanExportedFiles(dir, files) };
    } catch (e) {
      return { ok: false, cleaned: 0, error: (e as Error).message };
    }
  });
}
