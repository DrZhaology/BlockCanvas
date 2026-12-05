// BlockCanvas · 更新替换脚本的**文本生成**（纯函数，不依赖 electron）
//
// 为什么要单独一个文件：
//   `updater.ts` 顶部 `import { app } from 'electron'`，任何单测都 import 不进来，
//   于是"替换脚本到底写对没写对"这件事只能靠真机打包装一次 —— 结果就是它坏了很久没人发现
//   （用户报：「能下载，但不会替换，也不会自动重启」）。
//   把脚本文本生成抽成零依赖的纯函数后，`tests/unit/updater-script.test.mjs` 可以
//   在临时目录里真的把脚本跑一遍，验"文件被替换 / data 保留 / .update 清掉 / 自动重启"。
//
// ⚠ 血泪结论（v0.4.7 实测）：**生成的 .ps1 必须带 UTF-8 BOM**。
//   Windows PowerShell 5.1 对无 BOM 文件按系统 ANSI(GBK) 解码，脚本里的中文会让
//   解析结果整体错乱 —— 实测现象是 `powershell -File script.ps1` **退出码 0、但一行都没执行**：
//   既不 robocopy 也不重启，用户看到的正是"下载好了、什么都没发生"。
//   所以 `writeScriptWithBom()` 是唯一允许的落盘方式，别改成普通 writeFileSync。
//
// 设计边界（这个文件只负责"生成文本"，不负责"什么时候跑"）：
//   · 只处理 Windows（robocopy + PowerShell）；macOS/Linux 走 updater.ts 的 rsync 分支。
//   · 所有外部输入都由参数传入，不在里面读 app / process（除了显式传入的 exeName）。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface RenamePlan {
  parent: string;
  oldName: string;
  newName: string;
}

export interface WindowsUpdateScriptOptions {
  /** 解压出来的新程序目录（robocopy 的源） */
  src: string;
  /** 当前安装目录（robocopy 的目标，`data` / `.update` 会被排除） */
  dst: string;
  /** 安装目录下的 `.update`，成功后被删掉 */
  updateDir: string;
  plan: RenamePlan;
  /** 主程序文件名，例如 `BlockCanvas.exe` */
  exeName: string;
  /** 追加写入的日志文件路径（`data/logs/update-YYYYMMDD.log`） */
  logPath: string;
  /** 等主进程退出的秒数（默认 3；单测传 0） */
  waitSec?: number;
  /** 重启前的等待毫秒（默认 600；单测传 0） */
  restartDelayMs?: number;
}

/** PowerShell 单引号字符串转义（路径里可能有单引号） */
export function psStr(s: string): string {
  return `'${String(s ?? '').replace(/'/g, "''")}'`;
}

/**
 * 生成 Windows 替换脚本的文本（CRLF）。
 * 步骤：等主进程退出 → robocopy 覆盖（排除 data/.update）→ 清 .update →
 *      需要时把目录改成固定名 → 重新拉起主程序 → 独立进程删掉自己的工作目录。
 */
export function buildWindowsUpdateScript(o: WindowsUpdateScriptOptions): string {
  const needRename = o.plan.oldName !== o.plan.newName;
  const targetNew = join(o.plan.parent, o.plan.newName);
  const waitSec = o.waitSec ?? 3;
  const restartDelayMs = o.restartDelayMs ?? 600;

  return [
    'param()',
    '$ErrorActionPreference = "Continue"',
    `$Log = ${psStr(o.logPath)}`,
    '',
    'function Log([string]$m) {',
    '  $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")',
    '  $line = "[$ts] $m"',
    '  try { Add-Content -LiteralPath $Log -Value $line -Encoding UTF8 } catch { }',
    '}',
    '',
    'function TryRemove([string]$p, [int]$tries = 8) {',
    '  for ($i = 0; $i -lt $tries; $i++) {',
    '    if (-not (Test-Path -LiteralPath $p)) { return $true }',
    '    try {',
    '      Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop',
    '      return $true',
    '    } catch {',
    '      Start-Sleep -Milliseconds 400',
    '    }',
    '  }',
    '  Log "警告：清理失败 $p"',
    '  return $false',
    '}',
    '',
    'Log "=========== 开始应用更新 ==========="',
    `Log "源目录: ${psStr(o.src)}"`,
    `Log "目标目录: ${psStr(o.dst)}"`,
    `Log "改名计划: ${psStr(o.plan.oldName)} -> ${psStr(o.plan.newName)}（父目录 ${psStr(o.plan.parent)}）"`,
    '',
    'try {',
    '  # ①-b 先把自己从"被改名的那个目录"里摘出来（v0.4.7 第 5 批）',
    '  #  Windows 不允许改名任何"有进程的工作目录在其中"的文件夹 —— 而本脚本正是被',
    '  #  Electron 用 `spawn(..., { cwd: installDir })` 拉起的（继承父进程 CWD）。',
    '  #  于是 ④ 里那句 Rename-Item 会失败（日志写"改名失败（不影响程序运行）"），',
    '  #  用户看到的就是"更新装好了，但文件夹名还带版本号"。这里先切到系统目录。',
    '  #  ⚠ 不能用 $env:TEMP：它可能是 8.3 短路径（C:\\Users\\DR6AD2~1.ZHA\\...），',
    '  #    在部分环境里 Set-Location 会失败 —— 而这里一失败，整个 try 块就跳过了，',
    '  #    表现是"脚本退出码 0、但 robocopy 一行没跑"（正在踩第二次同样的坑）。',
    '  $safeCwd = $env:SystemRoot',
    '  if (-not $safeCwd -or -not (Test-Path -LiteralPath $safeCwd)) { $safeCwd = (Split-Path -Parent $PSHOME) }',
    '  if (-not $safeCwd -or -not (Test-Path -LiteralPath $safeCwd)) { $safeCwd = \'C:\\\' }',
    '  Set-Location -LiteralPath $safeCwd -ErrorAction SilentlyContinue',
    '  Log "工作目录已切到 $safeCwd（否则改不了程序文件夹名）"',
    '',
    '  # ① 等主进程完全退出、释放文件锁',
    `  Log "等待主进程退出（${waitSec} 秒）…"`,
    `  Start-Sleep -Seconds ${waitSec}`,
    '',
    '  # ② 覆盖式复制（排除 data / .update —— 用户数据与更新包本身都不能被冲掉）',
    '  Log "正在复制程序文件…"',
    '  $robo = Start-Process -FilePath "robocopy.exe" -ArgumentList @(',
    `    ${psStr(o.src)}, ${psStr(o.dst)},`,
    '    "/E", "/PURGE", "/XD", "data", ".update",',
    '    "/R:3", "/W:2", "/NFL", "/NDL", "/NJH", "/NJS", "/NP"',
    '  ) -Wait -PassThru -WindowStyle Hidden',
    '  $code = $robo.ExitCode',
    '  Log "robocopy 退出码: $code（0-7 为成功）"',
    '  if ($code -ge 8) {',
    '    Log "错误：文件替换失败，程序保持原样。"',
    '  } else {',
    '    Log "文件替换完成。"',
    '  }',
    '',
    '  # ③ 清掉 .update（用户要求"完成后自动删除"）',
    '  Log "正在清理 .update …"',
    `  TryRemove ${psStr(o.updateDir)} | Out-Null`,
    '',
    ...(needRename ? [
      '  # ④ 把程序文件夹改名成固定名字（用户要求）',
      '  Log "正在改名程序文件夹…"',
      `  $srcDir = ${psStr(join(o.plan.parent, o.plan.oldName))}`,
      `  $dstDir = ${psStr(targetNew)}`,
      '  if (Test-Path -LiteralPath $srcDir) {',
      '    if (Test-Path -LiteralPath $dstDir) {',
      '      # 目标已存在（上一次更新已经改过名了）→ 不再改名，避免把两个目录搞混',
      '      Log "目标文件夹已存在，跳过改名：$dstDir"',
      '    } else {',
      '      try {',
      `        Rename-Item -LiteralPath $srcDir -NewName ${psStr(o.plan.newName)} -ErrorAction Stop`,
      '        Log "改名成功 → $dstDir"',
      '      } catch {',
      '        Log "改名失败（不影响程序运行）：$($_.Exception.Message)"',
      '      }',
      '    }',
      '  } else {',
      '    Log "源文件夹不存在，跳过改名。"',
      '  }',
      ''
    ] : ['  Log "目录名已经是目标名字，不需要改名。"', '']),
    '} catch {',
    '  Log "异常：$($_.Exception.Message)"',
    '}',
    '',
    'Log "=========== 更新流程结束，准备重新启动 ==========="',
    `Start-Sleep -Milliseconds ${restartDelayMs}`,
    '',
    '  # ⑤ 重新启动（老版本失败时不重启，用户以为程序没了）',
    '  $target = $null',
    ...(needRename ? [`  if (Test-Path -LiteralPath (Join-Path ${psStr(targetNew)} ${psStr(o.exeName)})) { $target = ${psStr(targetNew)} }`] : []),
    `  if (-not $target -and (Test-Path -LiteralPath (Join-Path ${psStr(o.dst)} ${psStr(o.exeName)}))) { $target = ${psStr(o.dst)} }`,
    '  if ($target) {',
    '    Log "重新启动：$target"',
    `    Start-Process -FilePath (Join-Path $target ${psStr(o.exeName)}) -WorkingDirectory $target`,
    '  } else {',
    '    Log "错误：找不到主程序，无法自动重启。"',
    '  }',
    '',
    '  # ⑥ 收尾：删掉自己的工作目录（自己删自己 → 起一个独立进程延迟删）',
    '  $wd = $PSScriptRoot',
    '  Start-Process -FilePath "powershell" -ArgumentList @("-NoProfile","-WindowStyle","Hidden","-Command",',
    '    "Start-Sleep -Seconds 3; Remove-Item -LiteralPath \'$wd\' -Recurse -Force -ErrorAction SilentlyContinue") `',
    '    -WindowStyle Hidden',
    '',
    'exit 0'
  ].join('\r\n');
}

/** UTF-8 BOM（PowerShell 5.1 没有它就会按 GBK 解码 → 整段脚本静默不执行） */
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * 把脚本写到磁盘 —— **唯一允许的落盘入口**（见文件头的血泪结论）。
 * 返回写出的路径。
 */
export function writeScriptWithBom(path: string, text: string): string {
  writeFileSync(path, Buffer.concat([BOM, Buffer.from(text, 'utf8')]));
  return path;
}
