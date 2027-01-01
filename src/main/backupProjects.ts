// ============================================================================
// BlockCanvas · 整站备份里的「工程」收集（v0.4.7 第 21 批）
// ----------------------------------------------------------------------------
// 从 ipc/backup.ts 拆出来的（那个文件被 probe-arch 卡在 400 行）。
// 桌面端的工程本来就是完整容器（素材按 sha1 装在 assets/ 里），所以导出=原样拷贝，
// 不需要再读场景、也不需要额外带素材。
// ============================================================================
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readManifestOnly } from './projectFile';
import type { ZipEntry } from './zip';
import { D_PROJECTS, type BackupProjectEntry } from '../shared/backup';

export { };

/** 列出现有工程文件名（导入冲突判定 / 导出收集都用它） */
export function existingProjectFiles(projectsDir: string): string[] {
  if (!existsSync(projectsDir)) return [];
  try {
    return readdirSync(projectsDir).filter((f) => f.toLowerCase().endsWith('.bcproj') && !f.includes('.tmp'));
  } catch { return []; }
}

/** 收集工程条目：桌面端原样拷贝 .bcproj 字节 */
export function collectProjects(projectsDir: string): { entries: ZipEntry[]; manifest: BackupProjectEntry[] } {
  const entries: ZipEntry[] = [];
  const manifest: BackupProjectEntry[] = [];
  if (!existsSync(projectsDir)) return { entries, manifest };
  for (const fileName of existingProjectFiles(projectsDir).sort()) {
    const full = join(projectsDir, fileName);
    try {
      const buf = readFileSync(full);
      const m = readManifestOnly(full);
      const name = m.ok && m.manifest?.name ? m.manifest.name : fileName.replace(/\.bcproj$/i, '');
      const path = `${D_PROJECTS}${fileName}`;
      entries.push({ name: path, data: buf });
      manifest.push({
        path,
        name,
        fileName,
        container: 'zip',
        bytes: buf.length,
        updatedAt: m.ok ? m.manifest?.updatedAt : undefined,
        pageCount: typeof m.manifest?.meta?.pageCount === 'number' ? m.manifest.meta.pageCount as number : 1
      });
    } catch { /* 单个工程读不出来就跳过，不影响整包 */ }
  }
  return { entries, manifest };
}
