import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 文件关联探针（v0.4.7 第 13 批 · 需求 15）
//
// 要验的是"便携版自己写注册表"这条路真的通：
//   ① assocRegister 写完后，**用 reg.exe 从外部读回来**确实指向本程序
//      （不能只信接口自己返回的 ok —— 那是同一条代码路径自说自话）；
//   ② 状态接口能区分"是我的 / 别人的"；
//   ③ assocUnregister 之后外部再读：扩展名上不再指向本程序。
//
// ⚠ 这台机器上可能会覆盖用户已有的关联，所以**先备份、测完还原**：
//     · 备份 .bcproj / .bcbak 两个扩展名的默认值（HKCU\Software\Classes\.<ext>）
//     · 结束时按原样写回（原来没有就删掉）
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, existsSync, cpSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  PASS ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail += 1; console.log('  FAIL ' + name + '  [' + (extra ?? '') + ']'); }
};

const DATA_DIR = resolve(tmpdir(), 'bc-assoc-probe');
const EXTS = ['bcproj', 'bcbak'];

/** 从注册表读某个扩展名的默认值（外部视角，不经过我们的接口） */
function readExtDefault(ext) {
  try {
    const out = execFileSync('reg', ['query', `HKCU\\Software\\Classes\\.${ext}`, '/ve'], {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    });
    const m = out.match(/REG_SZ\s+(.+)$/m);
    if (!m) return '';
    const v = m[1].trim();
    // 中文 Windows 的 reg.exe 按 GBK 输出，"值未设置"在这里是乱码（含替换字符 U+FFFD）
    if (v.includes('\uFFFD')) return '';
    return v;
  } catch {
    return '';   // 键不存在
  }
}

function writeExtDefault(ext, value) {
  try {
    if (value) {
      execFileSync('reg', ['add', `HKCU\\Software\\Classes\\.${ext}`, '/ve', '/d', value, '/f'],
        { windowsHide: true, stdio: 'ignore' });
    } else {
      // 原来没有这个键 → 整个键删掉（只删 "(默认)" 会留下一个空壳，还原不彻底）
      execFileSync('reg', ['delete', `HKCU\\Software\\Classes\\.${ext}`, '/f'],
        { windowsHide: true, stdio: 'ignore' });
    }
  } catch { /* 还原失败不影响判定，但要打印 */ }
}

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  // 备份用户原有设置
  const backup = Object.fromEntries(EXTS.map((e) => [e, readExtDefault(e)]));
  console.log('  原关联：', JSON.stringify(backup));

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--disable-gpu', '--disable-software-rasterizer', '--no-sandbox'],
    cwd: ROOT, executablePath: electronPath, env
  });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1000);

  try {
    const st0 = await win.evaluate(() => window.bc.assocStatus());
    ok('状态接口可用，并报出本程序 exe 路径',
      Boolean(st0) && st0.supported === true && /electron\.exe$/i.test(st0.exePath || ''),
      JSON.stringify(st0).slice(0, 140));

    const reg = await win.evaluate(() => window.bc.assocRegister());
    ok('注册接口返回成功', reg?.ok === true, JSON.stringify(reg && { ok: reg.ok, error: reg.error }).slice(0, 140));

    // 外部视角：注册表里真的写进去了
    const extProj = readExtDefault('bcproj');
    const extBak = readExtDefault('bcbak');
    ok('注册表里 .bcproj 指向我们的 ProgID', extProj === 'BlockCanvas.bcproj', extProj);
    ok('注册表里 .bcbak 指向我们的 ProgID', extBak === 'BlockCanvas.bcbak', extBak);

    const cmd = (() => {
      try {
        return execFileSync('reg', ['query', 'HKCU\\Software\\Classes\\BlockCanvas.bcproj\\shell\\open\\command', '/ve'],
          { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).match(/REG_SZ\s+(.+)$/m)?.[1] ?? '';
      } catch { return ''; }
    })();
    ok('打开命令指向本程序 exe 且带 "%1"',
      /electron\.exe"/i.test(cmd) && cmd.includes('"%1"'), cmd.slice(0, 120));

    const st1 = await win.evaluate(() => window.bc.assocStatus());
    ok('状态接口回读后认为"已关联到本程序"', st1?.isOurs === true, JSON.stringify(st1).slice(0, 140));

    // 再注册一次不报错（幂等）
    const reg2 = await win.evaluate(() => window.bc.assocRegister());
    ok('重复注册是幂等的（不报错、状态仍为已关联）', reg2?.ok === true && reg2.status?.isOurs === true);

    // 撤销
    const un = await win.evaluate(() => window.bc.assocUnregister());
    ok('撤销接口调用后 isOurs 变假', un?.isOurs === false, JSON.stringify(un).slice(0, 120));
    ok('撤销后注册表里 .bcproj 不再指向我们的 ProgID',
      readExtDefault('bcproj') !== 'BlockCanvas.bcproj', readExtDefault('bcproj'));
  } finally {
    // 还原用户原来的关联
    for (const e of EXTS) writeExtDefault(e, backup[e]);
    const restored = Object.fromEntries(EXTS.map((e) => [e, readExtDefault(e)]));
    ok('测试后已还原原有文件关联', JSON.stringify(restored) === JSON.stringify(backup), JSON.stringify(restored));
    ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));
    await app.close();
  }

  console.log(`\n===== 文件关联：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });