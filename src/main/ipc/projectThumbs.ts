// BlockCanvas · 项目库缩略图 IPC（v0.4.7 第 23 批收尾）
//   project:thumb-get     取当前版本缓存的缩略图（data URL）
//   project:thumb-source  读取工程场景（不改变工程，仅用于渲染层生成导出 HTML；并登记素材来源）
//   project:thumb-render  用渲染层生成的 HTML 渲染并缓存缩略图
import { ipcMain } from 'electron';
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { listProjects } from '../userData';
import { readProject } from '../projectFile';
import { registerAssetSources, getAssetSource } from '../assetRegistry';
import { getProjectThumbDataUrl, renderProjectThumb } from '../projectThumbs';

function projectPathOf(filePath: string): string | null {
  const p = String(filePath || '').trim();
  if (!p || !existsSync(p)) return null;
  try {
    const hit = listProjects().find((x) => x.filePath.replace(/\\/g, '/').toLowerCase() === p.replace(/\\/g, '/').toLowerCase());
    return hit && !hit.missing ? hit.filePath : null;
  } catch { return null; }
}

export function registerProjectThumbsIpc(): void {
  ipcMain.handle('project:thumb-get', (_evt, filePath: string) => {
    const p = projectPathOf(filePath);
    if (!p) return { ok: false };
    const dataUrl = getProjectThumbDataUrl(p);
    return dataUrl ? { ok: true, dataUrl } : { ok: false };
  });

  ipcMain.handle('project:thumb-source', (_evt, filePath: string) => {
    try {
      const p = projectPathOf(filePath);
      if (!p) return { ok: false, error: '找不到这个工程文件' };
      const r = readProject(p);
      if (!r.ok || !r.payload) return { ok: false, error: r.error || '工程读取失败' };
      const sc = (r.payload as unknown as { scene?: any }).scene;
      if (!sc) return { ok: false, error: '工程里没有场景' };
      const ctx = { projectDir: dirname(p), exportDir: String(sc?.site?.lastExportDir || ''), projectPath: p };
      registerAssetSources(sc?.projectAssets, ctx);
      registerAssetSources(sc?.embeddedAssets, ctx);
      // 容器里的素材（旧工程内嵌 / 方案 R 的冻结素材）也登记成「按容器读取」的来源，
      // 这样不用为了缩略图把素材解包/复制到缓存目录。
      const assets = (r.payload as unknown as { assets?: { name?: string }[] }).assets || [];
      for (const a of assets) {
        const nm = String(a?.name || '').trim();
        if (!nm || getAssetSource(nm)) continue;
        registerAssetSources([{ name: nm, sourceKind: 'frozen', projectPath: p }], ctx);
      }
      return { ok: true, scene: sc, name: (r.payload as unknown as { name?: string }).name || '' };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });

  ipcMain.handle('project:thumb-render', async (_evt, payload: { filePath?: string; html?: string } | undefined) => {
    try {
      const p = projectPathOf(String(payload?.filePath || ''));
      if (!p) return { ok: false, error: '找不到这个工程文件' };
      const html = String(payload?.html || '');
      if (!html) return { ok: false, error: '缺少页面内容' };
      const dataUrl = await renderProjectThumb(p, html);
      return dataUrl ? { ok: true, dataUrl } : { ok: false };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
}
