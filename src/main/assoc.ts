// ============================================================================
// BlockCanvas · 文件关联（.bcproj / .bcbak）的注册与状态（v0.4.7 第 13 批）
// ----------------------------------------------------------------------------
// 为什么要自己做，而不是只用 electron-builder 的 fileAssociations：
//   本程序发布的是**绿色便携文件夹/zip**（win.target = dir），没有安装器 ——
//   electron-builder 的 fileAssociations 只在**安装**时写注册表，便携版永远不会写。
//   所以"双击 .bcproj 直接打开"在便携版上必须由程序自己注册。
//
// 两个关键决定：
//   1. **只写 HKCU**（当前用户），不写 HKLM —— 便携版不该要管理员权限；
//      代价是"另一台机器/别的用户"要各自关联一次，这对绿色软件是正确的语义。
//   2. **可撤回**：状态里返回当前指向哪个 exe；如果不是我们（用户手动改过/别的程序装过），
//      设置页会显示"被其它程序占用"，按钮文案变成"改回由 BlockCanvas 打开"。
//
// 注册的键（Windows 资源管理器认这一套）：
//   HKCU\Software\Classes\.bcproj                     → 默认值 = BlockCanvas.bcproj
//   HKCU\Software\Classes\BlockCanvas.bcproj          → 默认值 = 类型名
//     \DefaultIcon                                    → "<exe>,0"
//     \shell\open\command                             → "<exe>" "%1"
//   .bcbak 同理（BlockCanvas.bcbak）
// ============================================================================
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

export interface AssocStatus {
  /** 平台是否支持（只有 Windows 有这套注册表） */
  supported: boolean;
  /** 当前 .bcproj 指向的可执行文件（'' = 没关联） */
  bcprojCommand: string;
  /** 当前 .bcbak 指向的可执行文件 */
  bcbakCommand: string;
  /** 是不是本程序（打包后是 BlockCanvas.exe；开发态是 node_modules 里的 electron.exe） */
  isOurs: boolean;
  /** 本程序的 exe 路径 */
  exePath: string;
  /** 描述这次为什么会是这个结论（失败原因 / unsupported） */
  note?: string;
}

const EXTS = [
  { ext: 'bcproj' as const, progId: 'BlockCanvas.bcproj', label: 'BlockCanvas 项目文件' },
  { ext: 'bcbak' as const, progId: 'BlockCanvas.bcbak', label: 'BlockCanvas 整站备份' }
];

/** 静默跑 reg.exe（不弹黑窗、不捕获输出 —— 便携版里没有控制台） */
function reg(args: string[]): boolean {
  try {
    const r = spawnSync('reg', args, { windowsHide: true, stdio: 'ignore' });
    return r.status === 0;
  } catch {
    return false;
  }
}

/** 读一个键的默认值（失败返回 null） */
function regQueryDefault(key: string): string | null {
  try {
    const r = spawnSync('reg', ['query', key, '/ve'], { windowsHide: true, encoding: 'utf8' });
    if (r.status !== 0 || !r.stdout) return null;
    // 输出形如：    (默认)    REG_SZ    "C:\...\BlockCanvas.exe" "%1"
    const m = r.stdout.match(/REG_SZ\s+(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

function exePath(): string {
  try {
    // 打包后 app.getPath('exe') = ...\BlockCanvas.exe；开发态是 electron.exe
    return app.getPath('exe');
  } catch {
    return process.execPath;
  }
}

/** 从 command 字符串里取出 exe 路径（去掉引号与 "%1"） */
function exeOfCommand(cmd: string | null): string {
  if (!cmd) return '';
  const m = cmd.match(/^"([^"]+)"/) || cmd.match(/^([^\s]+)/);
  return m ? m[1] : '';
}

/** 图标：打包后在 resources/bcbak.ico（extraResources），开发态用 build/ 里的 */
function iconOf(ext: 'bcproj' | 'bcbak'): string {
  const packed = join(process.resourcesPath || '', `${ext}.ico`);
  if (existsSync(packed)) return packed;
  const dev = join(app.getAppPath(), 'build', `${ext}.ico`);
  if (existsSync(dev)) return dev;
  return exePath();
}

export function associationStatus(): AssocStatus {
  const exe = exePath();
  if (process.platform !== 'win32') {
    return { supported: false, bcprojCommand: '', bcbakCommand: '', isOurs: false, exePath: exe, note: '只有 Windows 需要这套注册表' };
  }
  const cmdOf = (ext: 'bcproj' | 'bcbak') => {
    const hit = EXTS.find((e) => e.ext === ext);
    if (!hit) return { progId: '', cmd: null };
    // 扩展名到底交给谁 —— 这一步才是"有效关联"，ProgID 里的命令只是它的实现细节
    const progId = regQueryDefault(`HKCU\\Software\\Classes\\.${ext}`) ?? '';
    return { progId, cmd: regQueryDefault(`HKCU\\Software\\Classes\\${hit.progId}\\shell\\open\\command`) };
  };
  const pj = cmdOf('bcproj');
  const bk = cmdOf('bcbak');
  const a = pj.progId === EXTS[0].progId ? exeOfCommand(pj.cmd) : '';
  const b = bk.progId === EXTS[1].progId ? exeOfCommand(bk.cmd) : '';
  const same = (p: string) => Boolean(p) && p.toLowerCase() === exe.toLowerCase();
  return {
    supported: true,
    bcprojCommand: a,
    bcbakCommand: b,
    isOurs: same(a) && same(b),
    exePath: exe
  };
}

/** 把 .bcproj / .bcbak 指向本程序（HKCU，不需要管理员） */
export function registerFileAssociations(): { ok: boolean; error?: string; status: AssocStatus } {
  const exe = exePath();
  if (process.platform !== 'win32') {
    return { ok: false, error: '只有 Windows 支持文件关联', status: associationStatus() };
  }
  const quote = `"${exe}" "%1"`;
  for (const { ext, progId, label } of EXTS) {
    const base = `HKCU\\Software\\Classes`;
    // 扩展名 → ProgID
    if (!reg(['add', `${base}\\.${ext}`, '/ve', '/d', progId, '/f'])) {
      return { ok: false, error: `写入 .${ext} 失败`, status: associationStatus() };
    }
    // ProgID 本体
    if (!reg(['add', `${base}\\${progId}`, '/ve', '/d', label, '/f'])) {
      return { ok: false, error: `写入 ${progId} 失败`, status: associationStatus() };
    }
    reg(['add', `${base}\\${progId}`, '/v', 'FriendlyTypeName', '/d', label, '/f']);
    // 图标（资源管理器里显示专用图标）
    reg(['add', `${base}\\${progId}\\DefaultIcon`, '/ve', '/d', `"${iconOf(ext)}",0`, '/f']);
    // 打开命令
    if (!reg(['add', `${base}\\${progId}\\shell\\open\\command`, '/ve', '/d', quote, '/f'])) {
      return { ok: false, error: `写入打开命令失败（.${ext}）`, status: associationStatus() };
    }
  }
  // 让资源管理器立刻重新读关联（否则要注销一次才生效）
  try {
    const { execFile } = require('node:child_process') as typeof import('node:child_process');
    execFile('ie4uinit.exe', ['-show'], { windowsHide: true }, () => { /* 忽略 */ });
  } catch { /* 忽略 */ }
  const status = associationStatus();
  return { ok: status.isOurs, error: status.isOurs ? undefined : '写入后校验未通过', status };
}

/** 撤掉关联（把扩展名的默认值清空，不动别人的 ProgID） */
export function unregisterFileAssociations(): AssocStatus {
  if (process.platform === 'win32') {
    for (const { ext } of EXTS) {
      reg(['delete', `HKCU\\Software\\Classes\\.${ext}`, '/ve', '/f']);
    }
  }
  return associationStatus();
}