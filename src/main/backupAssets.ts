// ============================================================================
// BlockCanvas · 整站备份里的「素材」两端逻辑（v0.4.7 第 21 批）
// ----------------------------------------------------------------------------
// 从 ipc/backup.ts 拆出来的：那个文件被项目红线卡在 400 行（probe-arch），
// 而这一批往里加了两段素材逻辑（壁纸随备份走 / 网页版 JSON 工程落成容器时要带素材），
// 所以按"素材"这个职责切出来，和 backupSession.ts 的分工方式一致。
//
// 两条语义：
//   1. **桌面端一般不打包素材库** —— 工程容器里已经按 sha1 带了被引用的素材，
//      缓存目录那堆是"打开工程时解出来的"，可再生。
//      但**界面偏好里引用的素材**（首页背景壁纸 / 背景视频）不属于任何工程，
//      不打包就会在导入后变成空白 → 这里按偏好里的 `bc-img://asset/…` 补进包。
//   2. 导入端把包里的 `assets/` 写进素材缓存（同名跳过，内容哈希天然幂等）。
// ============================================================================
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetCacheDir, collectSceneAssets } from './assets';
import { zipReadEntry, type ZipEntry } from './zip';
import { D_ASSETS, type BackupAssetEntry } from '../shared/backup';

export { };

/** 从界面偏好里找出引用的容器内素材名（壁纸 / 视频等） */
export function prefAssetNames(prefs: Record<string, string>): string[] {
  const names = new Set<string>();
  for (const v of Object.values(prefs ?? {})) {
    for (const m of String(v ?? '').matchAll(/bc-img:\/\/asset\/([^"')\\\s?#]+)/g)) {
      let n = m[1];
      try { n = decodeURIComponent(n); } catch { /* 原样 */ }
      if (n && !n.includes('/') && !n.includes('\\') && !n.includes('..')) names.add(n);
    }
  }
  return [...names];
}

/** 收集偏好里引用到的素材字节（进 `assets/`，导入端会写回素材库） */
export function collectPreferenceAssets(prefs: Record<string, string>): { entries: ZipEntry[]; manifest: BackupAssetEntry[] } {
  const entries: ZipEntry[] = [];
  const manifest: BackupAssetEntry[] = [];
  for (const name of prefAssetNames(prefs)) {
    try {
      const full = join(assetCacheDir(), name);
      if (!existsSync(full)) continue;
      const data = readFileSync(full);
      const path = `${D_ASSETS}${name}`;
      entries.push({ name: path, data });
      manifest.push({ path, name, bytes: data.length });
    } catch { /* 单个读不出来就跳过 */ }
  }
  return { entries, manifest };
}

/**
 * 把备份里的 `assets/` 写进桌面端素材缓存（同名跳过）。
 *
 * ⚠ **必须在处理工程之前调用**：网页端导出的工程是"纯场景 JSON"，
 * 里面只存 `bc-img://asset/<名字>`，字节在这份 assets/ 里。先落盘，
 * 后面把 JSON 造成 .bcproj 时 `collectSceneAssets()` 才能把素材一起装进容器。
 */
export function restoreBackupAssets(buf: Buffer, assets: BackupAssetEntry[]): number {
  let n = 0;
  for (const asset of assets ?? []) {
    try {
      const raw = zipReadEntry(buf, asset.path);
      if (!raw) continue;
      const name = String(asset.name ?? '').replace(/[\\/]/g, '').trim();
      if (!name || name.includes('..')) continue;
      const file = join(assetCacheDir(), name);
      if (existsSync(file)) continue;
      writeFileSync(file, raw);
      n += 1;
    } catch { /* 单个坏掉不影响整包 */ }
  }
  return n;
}

/** 把一个"纯场景"工程连同它引用的素材整理成可写容器的形状（JSON → .bcproj 用） */
export function prepareSceneForContainer(
  scene: unknown,
  projectDir: string
): { scene: unknown; assets: { name: string; data: Buffer; mime?: string }[] } {
  const c = collectSceneAssets(scene, { projectDir });
  return { scene: c.scene, assets: c.assets };
}
