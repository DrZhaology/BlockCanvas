// BlockCanvas · 项目素材来源 IPC（v0.4.7 第 23 批 · 方案 R）
// 从 project.ts 拆出：project.ts 已超 probe-arch 的 400 行红线。
//   assets:register-sources  渲染层把项目素材「源引用」同步给主进程（file / html-inline / url / global）
//   assets:hash-b64          base64 → sha1（渲染层没有 crypto.subtle 时兜底）
//   assets:reveal-source     右键「打开所在文件夹（追踪源地址）」—— 优先打开用户原始源文件
import { ipcMain, shell } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { registerAssetSources, sha1Hex, getAssetSource, assetSourceStatus, lookupRegisteredAssetPath } from '../assetRegistry';
import { resolveCachedAsset, describeLocalAsset } from '../assets';
import { getGlobalAssetRecord, updateGlobalAssetSource, resolveGlobalAssetPath } from '../globalAssets';
import { showOpenDialog } from './context';

export function registerAssetSourceIpc(): void {
  ipcMain.handle('assets:register-sources', (_evt, list: unknown, ctx?: { projectDir?: string; exportDir?: string; projectPath?: string }) => {
    registerAssetSources(list, ctx);
    return { ok: true, count: Array.isArray(list) ? list.length : 0 };
  });
  // v0.4.7 第 23 批收尾：素材来源状态（是否存在 / 是否已从导出副本或自动搜索找回）
  // 渲染层在打开素材面板时调用；缺源会自动触发一次搜索重连。
  ipcMain.handle('assets:source-status', (_evt, names: unknown) => {
    const list = Array.isArray(names) ? names.map(String) : [];
    return { ok: true, items: list.map((n) => assetSourceStatus(n)) };
  });
  // 缺失素材的「重新定位…」：选一个新文件，只有内容 hash 一致才接受（不冒充别的图）
  ipcMain.handle('assets:pick-source', async (_evt, opts: { title?: string } | undefined) => {
    const res = await showOpenDialog({
      title: String(opts?.title || '重新定位素材源文件'),
      properties: ['openFile']
    });
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    return { ok: true, path: res.filePaths[0] };
  });
  // 「导入素材到当前项目」：只选文件 + 算指纹，**不登记全局素材库**（全局素材只能手动添加到全局库）
  ipcMain.handle('assets:pick-project-files', async () => {
    const res = await showOpenDialog({
      title: '导入素材到当前项目',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'] },
        { name: '视频', extensions: ['mp4', 'webm', 'ogv', 'ogg', 'mov', 'm4v'] },
        { name: '音频', extensions: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'opus'] },
        { name: '字体与其他文件', extensions: ['woff', 'woff2', 'ttf', 'otf', 'eot', 'pdf', 'zip', 'json', 'txt'] }
      ]
    });
    if (res.canceled || res.filePaths.length === 0) return { ok: false, canceled: true };
    const items = res.filePaths.map((p) => describeLocalAsset(p)).filter(Boolean);
    return { ok: true, items };
  });
  ipcMain.handle('assets:relocate-source', (_evt, payload: { name?: string; path?: string } | undefined) => {
    try {
      const nm = String(payload?.name || '').trim();
      const p = String(payload?.path || '').trim();
      if (!nm || !p || !existsSync(p)) return { ok: false, error: '文件不存在' };
      const g = getGlobalAssetRecord(nm);
      const gsrc = g ? resolveGlobalAssetPath(nm) : null;
      // 全局素材：改全局注册表的源路径
      if (g && !getAssetSource(nm)) {
        const up = updateGlobalAssetSource(nm, p);
        return up ? { ok: true, path: p, kind: 'global' } : { ok: false, error: '选的文件和原素材内容不一致' };
      }
      const rec = getAssetSource(nm);
      if (rec) {
        const buf = readFileSync(p);
        const want = String(rec.hash || nm.split('.')[0]);
        if (!sha1Hex(buf).startsWith(want)) return { ok: false, error: '选的文件和原素材内容不一致' };
        rec.originalPath = p;
        rec.sourceKind = 'file';
        delete rec.resolvedPath;
        delete rec.recoveredFrom;
        return { ok: true, path: p, kind: 'file' };
      }
      // 只在全局库里的项目引用
      if (g) {
        const up = updateGlobalAssetSource(nm, p);
        return up ? { ok: true, path: p, kind: 'global' } : { ok: false, error: '选的文件和原素材内容不一致' };
      }
      if (gsrc) return { ok: true, path: gsrc };
      return { ok: false, error: '这个素材没有可重连的来源登记' };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
  ipcMain.handle('assets:hash-b64', (_evt, base64: string) => {
    try { return { ok: true, hash: sha1Hex(Buffer.from(String(base64 || ''), 'base64')) }; }
    catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
  ipcMain.handle('assets:reveal-source', (_evt, name: string) => {
    try {
      const nm = String(name || '').trim();
      if (!nm) return { ok: false, error: '缺少素材名' };
      const rec = getAssetSource(nm);
      const original = rec?.originalPath || rec?.inlineSourcePath || '';
      if (original && existsSync(original)) { shell.showItemInFolder(original); return { ok: true, path: original, kind: rec?.sourceKind || 'file' }; }
      const recovered = rec?.resolvedPath && existsSync(rec.resolvedPath) ? rec.resolvedPath : '';
      if (recovered) { shell.showItemInFolder(recovered); return { ok: true, path: recovered, kind: rec?.sourceKind || 'file' }; }
      const g = resolveGlobalAssetPath(nm);
      if (g) { shell.showItemInFolder(g); return { ok: true, path: g, kind: 'global' }; }
      const looked = lookupRegisteredAssetPath(nm);
      if (looked && existsSync(looked)) { shell.showItemInFolder(looked); return { ok: true, path: looked, kind: 'file' }; }
      const hit = resolveCachedAsset(nm);
      if (hit && existsSync(hit)) { shell.showItemInFolder(hit); return { ok: true, path: hit, kind: 'global' }; }
      return { ok: false, error: '找不到源文件（可能已移动或删除）' };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
}
