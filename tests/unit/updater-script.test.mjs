// 更新替换脚本单测（纯逻辑 + 真的跑一遍 PowerShell，秒级；不启动 Electron）
//
// 为什么要有它：
//   用户报过「能下载，但不会替换，也不会自动重启」。这条链路以前只能靠"打一个包、
//   发到 Release、装旧版、点更新"来验 —— 等于永远不验。现在把脚本文本生成抽成
//   零依赖的 `src/main/updateScript.ts`，可以在临时目录里真的执行一遍。
//
// 覆盖：
//   ① 脚本文件必须带 UTF-8 BOM（无 BOM 时 PS 5.1 按 GBK 解码 → 整段静默不执行，
//      实测退出码 0 却一行都没跑，正是"下载完成但什么都没发生"的根因）
//   ② 程序文件被新版本覆盖（robocopy 生效）
//   ③ 新增文件被带过来
//   ④ 旧版本独有文件被删掉（/PURGE）
//   ⑤ data/ 用户数据保留
//   ⑥ .update/ 被清掉
//   ⑦ 会自动重新拉起主程序（用 .cmd 替身验证确实被 Start-Process 调用）
//
//   node tests/unit/updater-script.test.mjs
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const TMP = join(tmpdir(), 'bc-updater-script-unit');

let pass = 0;
let fail = 0;
const ck = (name, ok, detail) => {
  if (ok) { pass += 1; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail += 1; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

/** Node 22 可以直接 import .ts（类型剥离）；这里把 TS 拷到临时目录再 import，避免仓库内写文件 */
async function loadModule(relPath, name) {
  const src = readFileSync(resolve(ROOT, relPath), 'utf8');
  // updateScript.ts 只 import 了 node:fs / node:path，无需替换
  const dest = join(TMP, name);
  writeFileSync(dest, src);
  return import(pathToFileURL(dest).href);
}

const main = async () => {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });

  const mod = await loadModule('src/main/updateScript.ts', 'updateScript.ts');
  ck('能加载 buildWindowsUpdateScript', typeof mod.buildWindowsUpdateScript === 'function');

  // ---- 沙盘：old/BlockCanvas 是"已装好的旧版"，staging/BlockCanvas 是"解压好的新版" ----
  const sand = join(TMP, 'sand');
  const installed = join(sand, 'old', 'BlockCanvas');
  const staged = join(sand, 'staging', 'BlockCanvas');
  mkdirSync(join(installed, 'data'), { recursive: true });
  mkdirSync(join(installed, '.update'), { recursive: true });
  mkdirSync(join(installed, 'resources'), { recursive: true });
  mkdirSync(staged, { recursive: true });
  mkdirSync(join(staged, 'resources'), { recursive: true });

  // 旧版文件
  //
  // ⚠ 新旧内容**故意长度不同**：robocopy 判断"文件没变"用的是「大小 + 时间戳」，
  //   两个同尺寸文件在同一个 2 秒窗口内写出来时，它可能判定为相同而跳过 ——
  //   那会让本测试偶发失败（实测过）。真实更新包当然不会撞上这个。
  writeFileSync(join(installed, 'BlockCanvas.exe'), 'OLD-EXE-0.4.6');
  writeFileSync(join(installed, 'resources', 'app.asar'), 'OLD-ASAR-PAYLOAD-0.4.6');
  writeFileSync(join(installed, 'obsolete.dll'), 'SHOULD-BE-PURGED');
  writeFileSync(join(installed, 'data', 'projects.json'), 'USER-DATA-MUST-SURVIVE');
  writeFileSync(join(installed, '.update', 'update.zip'), 'ZIP');

  // 新版文件
  writeFileSync(join(staged, 'BlockCanvas.exe'), 'NEW-EXE-0.4.7-with-newer-build');
  writeFileSync(join(staged, 'resources', 'app.asar'), 'NEW-ASAR-PAYLOAD-0.4.7-with-newer-build');
  writeFileSync(join(staged, 'brand-new.dll'), 'NEW-FILE');

  const logPath = join(sand, 'update.log');
  const scriptPath = join(sand, 'apply-update.ps1');

  const text = mod.buildWindowsUpdateScript({
    src: staged,
    dst: installed,
    updateDir: join(installed, '.update'),
    plan: { parent: join(sand, 'old'), oldName: 'BlockCanvas', newName: 'BlockCanvas' },
    // 用 .cmd 当主程序替身：脚本重启它时，它会写一个 marker 文件
    exeName: 'marker.cmd',
    logPath,
    waitSec: 0,
    restartDelayMs: 0
  });
  // 替身要提前放好（robocopy 会把 staging 里的内容覆盖过来，这里放到 staging 里）
  writeFileSync(join(staged, 'marker.cmd'), '@echo off\r\n> "%~dp0relaunched.marker" echo ok\r\n');

  const written = mod.writeScriptWithBom(scriptPath, text);
  ck('writeScriptWithBom 返回路径', written === scriptPath);

  const bytes = readFileSync(scriptPath);
  ck('脚本开头是 UTF-8 BOM（EF BB BF）',
    bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF,
    [...bytes.slice(0, 3)].map((b) => b.toString(16)).join(' '));

  // ---- 真的执行 ----
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
    encoding: 'utf8',
    timeout: 120000
  });
  ck('脚本执行结束（exit 0）', r.status === 0, `exit=${r.status}`);

  ck('程序文件被新版覆盖', readFileSync(join(installed, 'BlockCanvas.exe'), 'utf8') === 'NEW-EXE-0.4.7-with-newer-build',
    readFileSync(join(installed, 'BlockCanvas.exe'), 'utf8'));
  ck('resources/app.asar 也被覆盖', readFileSync(join(installed, 'resources', 'app.asar'), 'utf8') === 'NEW-ASAR-PAYLOAD-0.4.7-with-newer-build');
  ck('新增文件被复制过来', existsSync(join(installed, 'brand-new.dll')));
  ck('旧版独有文件被 /PURGE 删掉', !existsSync(join(installed, 'obsolete.dll')));
  ck('data/ 用户数据保留', existsSync(join(installed, 'data', 'projects.json'))
    && readFileSync(join(installed, 'data', 'projects.json'), 'utf8') === 'USER-DATA-MUST-SURVIVE');
  ck('.update/ 被清掉', !existsSync(join(installed, '.update')));

  // 自动重启：marker 由 .cmd 写在自己所在目录（%~dp0 = installed）
  // Start-Process 是异步的，稍等再查
  let relaunched = false;
  for (let i = 0; i < 40; i += 1) {
    if (existsSync(join(installed, 'relaunched.marker'))) { relaunched = true; break; }
    await new Promise((res) => setTimeout(res, 150));
  }
  ck('更新后自动重新拉起主程序（marker 出现）', relaunched,
    existsSync(installed) ? readdirSync(installed).join(',') : '(目录不在了)');

  // 日志里应当能看到"文件替换完成"与"重新启动"
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  ck('更新日志写入了替换结果', /robocopy 退出码/.test(log) && /文件替换完成/.test(log),
    log.split(/\r?\n/).slice(-3).join(' | '));

  console.log(`\n===== ${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exit(1);
};

main().catch((e) => { console.error(e); process.exit(1); });
