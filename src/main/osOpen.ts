// ============================================================================
// BlockCanvas · "系统让本程序打开某个文件"的待办槽（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 为什么单独一个模块：`main.ts` 与 `ipc/project.ts` 都要读写它，而 main.ts 已经
// import 了 ipc 域（再反向 import 就成了循环依赖）。抽成零依赖的小模块最省事。
//
// 一条经验（踩过）：启动那一刻 `did-finish-load`（主进程推）与 React 的 useEffect
// （渲染进程挂监听）是**竞速**的，晚一帧推出去的消息永久丢失 —— 表现就是
// "双击 .bcbak 没反应"。所以这里同时支持"推"（应用已开着再双击）和"拉"
// （渲染进程挂载好后主动取一次），两条路都清空槽位，不会重复打开。
// ============================================================================

export type OsOpenTarget = { kind: 'project' | 'backup'; path: string };

let pendingProject: string | null = null;
let pendingBackup: string | null = null;

export function rememberOsOpen(target: OsOpenTarget): void {
  if (target.kind === 'backup') pendingBackup = target.path;
  else pendingProject = target.path;
}

export function hasPendingOsOpen(): boolean {
  return Boolean(pendingProject || pendingBackup);
}

/**
 * 取走待办（取完即清空）。
 *
 * v0.4.7 第 13 批（第二个坑）：一开始只有"全取走"一个动作，结果 **App 与 BackupModal
 * 谁先调谁就吃掉另一个的待办** —— 启动时双击 .bcbak 没反应、.bcproj 偶尔也不打开。
 * 现在按 kind 分开取：App 只取工程，BackupModal 只取备份，两边互不干扰。
 */
export function takePendingOsOpen(kind?: 'project' | 'backup'): { project: string | null; backup: string | null } {
  if (kind === 'project') {
    const out = { project: pendingProject, backup: null as string | null };
    pendingProject = null;
    return out;
  }
  if (kind === 'backup') {
    const out = { project: null as string | null, backup: pendingBackup };
    pendingBackup = null;
    return out;
  }
  const out = { project: pendingProject, backup: pendingBackup };
  pendingProject = null;
  pendingBackup = null;
  return out;
}