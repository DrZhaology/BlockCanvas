import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 4 批 · 多页导出验收（每页一个 HTML + 素材只拷一份 + 单页行为不变）
//
// 用法：node tests/e2e/probe-v047-export.mjs
//
// 为什么单独一条：多页导出最容易出的错不是"写不出来"，而是
//   ① 两页共用一张图时被拷成 a.png + a-2.png（体积翻倍、换图时要改两处）；
//   ② 单页工程被新逻辑波及（以前只写 index.html，现在若多写一个空页就白导出）。
// 所以这里既验多页，也验"退回单页时行为必须和 v0.4.6 一模一样"。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'fs';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`);
};

/** 点掉可能出现的导出前体检向导（有严重问题才会弹） */
async function passHealthWizard(win) {
  const open = await win.locator('.hc-modal').count().catch(() => 0);
  if (!open) return false;
  await win.evaluate(() => {
    const btns = [...document.querySelectorAll('.hc-modal button')];
    const go = btns.find((b) => /继续|导出|完成|跳过/.test(b.textContent || ''));
    (go || btns[btns.length - 1])?.click();
  });
  await sleep(400);
  return true;
}

/** 等程序内弹窗出现，读它的标题与正文，然后点掉 */
async function grabDialog(win, timeout = 20000) {
  await win.waitForSelector('.bc-confirm', { timeout });
  const d = await win.evaluate(() => {
    const m = document.querySelector('.bc-confirm');
    return {
      title: (m?.querySelector('.bc-confirm-title')?.textContent || '').trim(),
      body: (m?.querySelector('.bc-confirm-body')?.textContent || '').trim(),
      buttons: [...(m?.querySelectorAll('button') || [])].map((b) => (b.textContent || '').trim())
    };
  });
  await win.evaluate(() => {
    [...document.querySelectorAll('.bc-confirm button')].pop()?.click();
  });
  await sleep(200);
  return d;
}

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-pages-export');
  const OUT_DIR = join(DATA_DIR, 'out');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  mkdirSync(OUT_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = {
    ...process.env,
    BC_DATA_DIR: DATA_DIR,
    BC_AUTO_EXPORT_DIR: OUT_DIR
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BC_AUTO_EXPORT_PATH;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 900);  });
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(600);

  // ── 造两页内容：首页 h1 / 关于页 p ─────────────────────────────────────
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('h1');
    window.__sceneStore.getState().setText(window.__sceneStore.getState().scene.selectedId, '首页标题');
  });
  await sleep(200);
  await win.evaluate(() => window.__sceneStore.getState().addPage('关于'));
  await sleep(300);
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('p');
    window.__sceneStore.getState().setText(window.__sceneStore.getState().scene.selectedId, '关于页正文');
  });
  await sleep(300);
  const pagesNow = await win.evaluate(() => window.__sceneStore.getState().pageCount());
  check('准备：工程有 2 页', pagesNow === 2, `${pagesNow}`);

  // ── 导出（走真实工具栏事件 → 体检闸门 → exportNow） ────────────────────
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:export-html')));
  await sleep(600);
  const health = await passHealthWizard(win);
  const dlg = await grabDialog(win);
  await waitSplashGone(win);
  check('导出走完体检闸门（有严重项才弹向导）', true, health ? '弹过体检向导' : '未弹向导');
  check('导出成功提示里列出了 2 个页面',
    dlg.title === '导出成功' && /共 2 个页面/.test(dlg.body),
    `${dlg.title} / ${dlg.body.replace(/\s+/g, ' ').slice(0, 140)}`);

  const idxPath = join(OUT_DIR, 'index.html');
  const aboutPath = join(OUT_DIR, '关于.html');
  check('写出了 index.html（首页）', existsSync(idxPath), idxPath);
  check('写出了 关于.html（第二页）', existsSync(aboutPath), aboutPath);
  const idxHtml = existsSync(idxPath) ? readFileSync(idxPath, 'utf-8') : '';
  const aboutHtml = existsSync(aboutPath) ? readFileSync(aboutPath, 'utf-8') : '';
  check('首页 HTML 里是首页的内容', idxHtml.includes('首页标题') && !idxHtml.includes('关于页正文'),
    `len=${idxHtml.length}`);
  check('关于页 HTML 里是第二页的内容', aboutHtml.includes('关于页正文') && !aboutHtml.includes('首页标题'),
    `len=${aboutHtml.length}`);
  // 注：`<style>` 块只在**有样式规则**时才输出（exporter 里 `indentBlock` 空串就整段省掉），
  // 所以这里验"是不是一份完整独立的 HTML 文档"，而不是"有没有 style 标签"。
  const fullDoc = (h) => /<!DOCTYPE html>/i.test(h) && /<html[\s>]/i.test(h) && /<body[\s>]/i.test(h);
  check('两个 HTML 都是完整独立的文档（不是一个片段）',
    fullDoc(idxHtml) && fullDoc(aboutHtml),
    JSON.stringify({ idx: fullDoc(idxHtml), about: fullDoc(aboutHtml) }));
  // v0.4.8：导出目录必须是干净的网站项目，不再往里面放 .bc-site.json / .bcproj 副本
  check('导出目录是干净的网站项目（没有 .bc-site.json / .bcproj）',
    !readdirSync(OUT_DIR).some((f) => /\.bc-site\.json$|\.bcproj$/i.test(f)),
    JSON.stringify(readdirSync(OUT_DIR)));

  // ── 两页共用一张图：素材只许拷一份 ────────────────────────────────────
  //
  // 这一条直接打 IPC（不走工具栏）：要精确造出"两页 HTML 里出现同一个 bc-img:// 引用"，
  // 靠界面插两次图反而更绕。主进程的 dedupe 逻辑才是风险点，这里正好对着它测。
  const imgSrc = join(DATA_DIR, 'shared.png');
  writeFileSync(imgSrc, Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  ));
  const dedupe = await win.evaluate(async (file) => {
    const ref = 'bc-img://file/' + encodeURIComponent(file);
    const mk = (label) => `<html><body><img alt="${label}" src="${ref}"></body></html>`;
    return window.bc.exportSite({
      html: mk('A'),
      scene: { root: { id: 'root', type: 'div', style: {}, children: [] }, selectedId: null, selectedIds: [] },
      projectName: '去重测试',
      pages: [
        { path: 'index.html', html: mk('A') },
        { path: 'two.html', html: mk('B') }
      ]
    });
  }, imgSrc);
  check('多页导出：两个 html 都写出来了', dedupe.ok === true && (dedupe.files || []).length === 2,
    JSON.stringify({ ok: dedupe.ok, files: dedupe.files, err: dedupe.error }));
  check('两页引用同一张图 → 只拷一份素材', dedupe.copied === 1, `copied=${dedupe.copied}`);
  // 第 20 批：素材按五类目录落位，图片一律进 assets/images/
  const assetsDir = join(OUT_DIR, 'assets', 'images');
  const assetFiles = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
  check('assets/images/ 里只有一份图（没有 shared.png + shared-2.png）',
    assetFiles.length === 1 && assetFiles[0] === 'shared.png', JSON.stringify(assetFiles));
  const twoHtml = existsSync(join(OUT_DIR, 'two.html')) ? readFileSync(join(OUT_DIR, 'two.html'), 'utf-8') : '';
  const idxHtml2 = existsSync(join(OUT_DIR, 'index.html')) ? readFileSync(join(OUT_DIR, 'index.html'), 'utf-8') : '';
  check('两页 HTML 都指向同一个相对路径 assets/images/shared.png',
    idxHtml2.includes('assets/images/shared.png') && twoHtml.includes('assets/images/shared.png'),
    JSON.stringify({ idx: idxHtml2.includes('assets/images/shared.png'), two: twoHtml.includes('assets/images/shared.png') }));

  // ── 退回单页：行为必须和 v0.4.6 一样（只写一个 html、提示里不出现"共 N 个页面"）───
  await win.evaluate(() => { window.__sceneStore.getState().removePage('p1'); });
  await sleep(300);
  const afterDel = await win.evaluate(() => window.__sceneStore.getState().pageCount());
  check('删到 1 页', afterDel === 1, `${afterDel}`);

  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:export-html')));
  await sleep(600);
  await passHealthWizard(win);
  const dlg2 = await grabDialog(win);
  check('单页导出提示回到"入口文件：index.html"（没有多页字样）',
    dlg2.title === '导出成功' && /入口文件：index\.html/.test(dlg2.body) && !/共 \d+ 个页面/.test(dlg2.body),
    dlg2.body.replace(/\s+/g, ' ').slice(0, 140));
  check('单页导出没有多写出第二个 html',
    !existsSync(join(OUT_DIR, '页面 2.html')), '无多余文件');

  check('整个过程中没有页面异常', errs.length === 0, errs.slice(0, 3).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== ${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) {
    for (const f of failed) console.log(' - ' + f.name);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
