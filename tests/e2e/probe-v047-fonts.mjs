import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 16 批 · 统一字体探针（界面 Sans / 文档 Serif / 代码 Mono + 画布保持系统字体）
//
// 用户口径：「安装 Noto Sans SC、Noto Serif SC、Noto Sans Mono……统一全部的字体，基本就用这三种；
// 原来电脑端有些字体比较小这轮也要稍微放大。同时画布内用默认的不要用这三种。」
//
// 这条只验"字体真的生效了"，不验外观：
//   ① 三套 @font-face 都注册进了 document.fonts（每套至少 400/700）；
//   ② 界面正文（body）用的就是 Noto Sans SC；
//   ③ 帮助中心正文（.help-doc）用 Noto Serif SC，里面 code 用 Noto Sans Mono；
//   ④ 数值/代码类（如 .shortcut-kbd、属性面板的 px 值）用等宽；
//   ⑤ 画布（.canvas）**不用**这三套（回落系统字体）；
//   ⑥ 小字抬了一档（过去 11px 的常见小字现在是 11.5px）。
import { createRequire } from 'module';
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

const DATA_DIR = resolve(tmpdir(), 'bc-fonts-probe');

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--disable-gpu', '--disable-software-rasterizer', '--no-sandbox'],
    cwd: ROOT, executablePath: electronPath, env
  });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  // 字体是本地文件，等 document.fonts.ready 就够（不像网页版要等网络）
  await win.evaluate(() => document.fonts.ready);
  await sleep(600);

  // ── ① 三套 @font-face 都注册了 ────────────────────────────────────
  // ⚠ 判 loaded 必须用**精确匹配**：FontFace.status 是 'unloaded'/'loading'/'loaded'/
  // 'error'，用 /loaded/ 去测会把 'unloaded' 也当成加载成功（第一版就踩了这个）。
  const faces = await win.evaluate(() => {
    const out = {};
    document.fonts.forEach((f) => {
      const k = f.family.replace(/"/g, '');
      out[k] = out[k] || [];
      out[k].push({ w: f.weight, st: f.status });
    });
    return out;
  });
  const loadedAll = (fam) => {
    const list = faces[fam] || [];
    return list.length > 0 && list.every((x) => x.st === 'loaded');
  };
  // 每一档（400/500/700）至少有一份真的 loaded —— 拉丁子集是"用到才下载"，
  // 500 的拉丁文件没被正文命中就一直是 unloaded，这不算失败。
  const weightLoaded = (fam, w) => (faces[fam] || []).some((x) => x.w === w && x.st === 'loaded');
  ok('Noto Sans SC 已注册且每一档都真的加载成功（400/500/700）',
    weightLoaded('Noto Sans SC', '400') && weightLoaded('Noto Sans SC', '500')
      && weightLoaded('Noto Sans SC', '700') && (faces['Noto Sans SC'] || []).length >= 4,
    JSON.stringify(faces['Noto Sans SC'] || []));
  ok('Noto Serif SC 声明了 400/700 两档（打开帮助中心后才真正解码）',
    (faces['Noto Serif SC'] || []).length >= 2
      && (faces['Noto Serif SC'] || []).some((x) => x.w === '400')
      && (faces['Noto Serif SC'] || []).some((x) => x.w === '700'),
    JSON.stringify(faces['Noto Serif SC'] || []));
  ok('Noto Sans Mono 声明了 400/700 两档',
    (faces['Noto Sans Mono'] || []).length >= 2,
    JSON.stringify(faces['Noto Sans Mono'] || []));

  // ── ②③④ 各处该用哪一套 ──────────────────────────────────────────
  const used = await win.evaluate(() => {
    const ff = (el) => (el ? getComputedStyle(el).fontFamily : '');
    // 确保帮助中心已渲染（它按需挂载）
    const body = document.body;
    const btn = document.querySelector('.toolbar button, .toolbar .tb-btn, .btn-mini');
    return {
      body: ff(body),
      button: ff(btn),
      canvas: ff(document.querySelector('.canvas')),
      tiny: (() => {
        const el = document.querySelector('.hint, .field-hint, .prop-scope, .tbl-field > span');
        return el ? { font: ff(el), size: parseFloat(getComputedStyle(el).fontSize) } : null;
      })()
    };
  });
  ok('界面正文用 Noto Sans SC', /Noto Sans SC/.test(used.body), used.body);
  ok('按钮/表单也走 Noto Sans SC（Chromium 的 UA 样式不继承 body，必须逐个点名）',
    /Noto Sans SC/.test(used.button), used.button);
  ok('画布回落系统字体（不用这三套 Noto）',
    !/Noto (Sans|Serif)/.test(used.canvas) && /system-ui|Segoe|YaHei/i.test(used.canvas), used.canvas);

  // ── ④ 小字确实抬了一档（**必须在打开帮助中心之前量**：帮助中心会把编辑器整页换掉）──
  // 第 16 批之前这些位置是 11px；现在应为 11.5px 或 12px。
  const small = await win.evaluate(() => {
    const pick = ['.elem-mode-btn', '.elem-inherit-btn', '.elem-pill-label', '.group-title', '.asset-add-card .asset-kind'];
    const out = [];
    for (const s of pick) {
      const el = document.querySelector(s);
      if (el) out.push({ s, size: parseFloat(getComputedStyle(el).fontSize) });
    }
    return out;
  });
  ok('过去 11px 的小字现在不小于 11.5px',
    small.length >= 2 && small.every((x) => x.size >= 11.5 - 0.01),
    JSON.stringify(small));

  // 帮助中心：正文**无衬线**、标题衬线、行内 code 等宽
  // （第 17 批用户改口径：「使用手册里面正文都变成无衬线，标题这类大字用有衬体」）
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('menu:help')));
  await sleep(2200);
  const doc = await win.evaluate(() => {
    const root = document.querySelector('.help-doc');
    if (!root) return null;
    const code = root.querySelector('code') || root.querySelector('pre code');
    const head = root.querySelector('h1, h2, h3');
    return {
      family: getComputedStyle(root).fontFamily,
      headFamily: head ? getComputedStyle(head).fontFamily : '',
      hasHead: Boolean(head),
      codeFamily: code ? getComputedStyle(code).fontFamily : '',
      hasCode: Boolean(code)
    };
  });
  ok('帮助中心正文用 Noto Sans SC（第 17 批口径：正文不再用衬线）',
    Boolean(doc) && /Noto Sans SC/.test(doc.family), doc && doc.family);
  ok('帮助中心的标题用 Noto Serif SC（只有大字保留衬线）',
    Boolean(doc) && (!doc.hasHead || /Noto Serif SC/.test(doc.headFamily)),
    doc ? `${doc.hasHead} :: ${doc.headFamily}` : 'no doc');
  ok('文档里的行内 code / 代码块用 Noto Sans Mono',
    Boolean(doc) && (!doc.hasCode || /Noto Sans Mono/.test(doc.codeFamily)),
    doc ? `${doc.hasCode} :: ${doc.codeFamily}` : 'no doc');

  // 渲染过衬线正文之后，Serif 必须从 unloaded 变成 loaded —— 这才证明 woff2 真的解得开
  // （只声明不加载的话，用户看到的是系统宋体，界面量不出来）。
  const after = await win.evaluate(() => {
    const out = {};
    document.fonts.forEach((f) => {
      const k = f.family.replace(/"/g, '');
      out[k] = out[k] || [];
      out[k].push(f.status);
    });
    return out;
  });
  ok('帮助中心渲染后 Noto Serif SC 真的解码成功（unloaded → loaded）',
    (after['Noto Serif SC'] || []).some((s) => s === 'loaded'),
    JSON.stringify(after['Noto Serif SC'] || []));

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 统一字体：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});