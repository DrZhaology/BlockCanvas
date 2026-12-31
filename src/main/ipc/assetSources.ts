// BlockCanvas · 项目素材来源 IPC（v0.4.7 第 23 批 · 方案 R）
// 从 project.ts 拆出：project.ts 已超 probe-arch 的 400 行红线。
//   assets:register-sources  渲染层把项目素材「源引用」同步给主进程（file / html-inline / url / global）
//   assets:hash-b64          base64 → sha1（渲染层没有 crypto.subtle 时兜底）
//   assets:reveal-source     右键「打开所在文件夹（追踪源地址）」—— 优先打开用户原始源文件
import { ipcMain, shell } from 'electron';
import { existsSync } from 'node:fs';
import { registerAssetSources, sha1Hex, getAssetSource } from '../assetRegistry';
import { resolveCachedAsset } from '../assets';

export function registerAssetSourceIpc(): void {
  ipcMain.handle('assets:register-sources', (_evt, list: unknown) => {
    registerAssetSources(list);
    return { ok: true, count: Array.isArray(list) ? list.length : 0 };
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
      const hit = resolveCachedAsset(nm);
      if (hit && existsSync(hit)) { shell.showItemInFolder(hit); return { ok: true, path: hit, kind: 'global' }; }
      return { ok: false, error: '找不到源文件（可能已移动或删除）' };
    } catch (e) { return { ok: false, error: String((e as Error)?.message ?? e) }; }
  });
}
