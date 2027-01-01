import './quiet-window.mjs';
// v0.4.7 第 7 轮 · 「导入 HTML」根相对路径回归探针（Vite 构建页典型结构）
//
// 用户反馈：「导入的页面找它的 css 和 js 根本找不到，css 和 js 写的是相对路径，
//   但全部好像被当成绝对路径了，导入失败。导入的网页没有一个是有样式属性的，一个都没有。」
//
// 这里构造一个和 Vite 构建产物一样的 dist：
//   dist/index.html         ← <base href="/"> + /assets/index-xxx.css + module /assets/index-xxx.js
//   dist/assets/*.css|js    ← CSS @import / url(/img/…) / JS 再 import /assets/chunk-helper.js（根相对）
//   dist/img/bg.png
//   目录名带中文和空格         ← 主进程 pathToFileURL() 已编码，导入器不能再 encode 一次（%2520）
//
// 断言：CSS/JS/图片全部读取成功；<base href="/"> 落到 HTML 所在目录；iframe 里样式/脚本真生效；
//   导入元素的行内 style 解析进了元素自己的 style（右侧「CSS 样式属性」能看到、能改）。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = resolve(ROOT, 'tests/e2e/shots-b23');
mkdirSync(OUT, { recursive: true });

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

// 1x1 PNG
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
function bmpBase64(r, g, b) {
  const bmp = Buffer.alloc(58);
  bmp.write('BM', 0); bmp.writeUInt32LE(58, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18); bmp.writeInt32LE(1, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(4, 34); bmp.writeInt32LE(2835, 38); bmp.writeInt32LE(2835, 42);
  bmp[54] = b; bmp[55] = g; bmp[56] = r;
  return bmp.toString('base64');
}

function makeViteFixture(dir) {
  // 目录名带中文 + 空格：回归「baseUrl 被二次 encodeURI → %2520 → 什么都读不到」
  const site = join(dir, '我的 网站', 'dist');
  mkdirSync(join(site, 'assets'), { recursive: true });
  mkdirSync(join(site, 'img'), { recursive: true });
  writeFileSync(join(site, 'img', 'bg.png'), Buffer.from(PNG_B64, 'base64'));
  writeFileSync(join(site, 'img', 'js-a.bmp'), Buffer.from(bmpBase64(30, 160, 90), 'base64'));
  writeFileSync(join(site, 'img', 'js-b.bmp'), Buffer.from(bmpBase64(200, 60, 140), 'base64'));
  writeFileSync(join(site, 'data.json'), JSON.stringify({ ok: true, img: '/img/js-b.bmp' }));
  writeFileSync(join(site, 'assets', 'logo.bmp'), Buffer.from(bmpBase64(10, 120, 220), 'base64'));
  writeFileSync(join(site, 'assets', 'pic.bmp'), Buffer.from(bmpBase64(220, 120, 10), 'base64'));
  writeFileSync(join(site, 'assets', 'extra.css'), [
    '/* vite-extra-css */',
    '.lead { font-weight: 700; color: rgb(10, 120, 90); }',
    '.btn { background-color: rgb(40, 100, 220); color: white; }'
  ].join('\n'));
  writeFileSync(join(site, 'assets', 'index-test.css'), [
    '@charset "UTF-8";',
    '/* vite-root-css */',
    '@import "/assets/extra.css";',
    '.app { background-color: rgb(246, 247, 251); }',
    '.title { color: rgb(20, 30, 60); font-size: 32px; font-weight: 800; }',
    '.hero { width: 160px; height: 60px; background-image: url("/img/bg.png"); background-size: cover; }',
    '@media (max-width: 500px) { .title { color: rgb(200, 0, 0); } }'
  ].join('\n'));
  writeFileSync(join(site, 'assets', 'chunk-helper.js'), [
    'export function boot() {',
    '  window.__bootCount = (window.__bootCount || 0) + 1;',
    "  document.documentElement.setAttribute('data-vite-js', 'ok');",
    "  document.documentElement.setAttribute('data-vite-chunk', 'ok');",
    "  var app = document.getElementById('app'); if (app) app.setAttribute('data-js-mark', 'yes');",
    '  var u = new URL("/assets/pic.bmp", import.meta.url).href;',
    "  document.documentElement.setAttribute('data-js-asset', u.indexOf('data:image/bmp') === 0 ? 'ok' : 'bad:' + u.slice(0, 40));",
    "  var jm = document.getElementById('js-img'); if (jm) jm.src = '/img/js-a.bmp';",
    "  fetch('/data.json').then(function(r){ return r.json(); }).then(function(d){",
    "    var ji = document.getElementById('json-img'); if (ji) ji.src = d.img; window.__jsonOk = d.ok === true;",
    '  }).catch(function(e){ window.__jsonOk = false; window.__jsonErr = String(e); });',
    '}'
  ].join('\n'));
  writeFileSync(join(site, 'assets', 'index-test.js'), [
    'import { boot } from "/assets/chunk-helper.js";',
    'boot();'
  ].join('\n'));
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>Vite 根路径导入测试</title>
<base href="/">
<link rel="stylesheet" href="/assets/index-test.css">
<link rel="modulepreload" crossorigin href="/assets/chunk-helper.js">
<link rel="preload" as="image" href="/img/bg.png">
<script type="module" crossorigin src="/assets/index-test.js"></script>
</head>
<body class="app">
<div id="app" class="shell">
<h1 class="title">Vite 构建页标题</h1>
<p id="lead" class="lead" style="letter-spacing: 4px; padding: 6px 10px">根路径CSS与JS都要生效</p>
<img id="logo" src="/assets/logo.bmp" alt="logo">
<img id="js-img" alt="js">
<img id="json-img" alt="json">
<div id="hero" class="hero">hero</div>
<button id="btn" class="btn" type="button">普通按钮</button>
</div>
</body>
</html>`;
  writeFileSync(join(site, 'index.html'), html);
  return { site, file: join(site, 'index.html'), siteUrl: pathToFileURL(site + '/').href };
}

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-htmlimport-vite');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const fx = makeViteFixture(DATA_DIR);

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 940); });
  await win.waitForSelector('.empty-home', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(500);

  // 入口
  await win.locator('.bc-titlebar-menu-btn', { hasText: '功能' }).click();
  await sleep(250);
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, fx.file);
  await win.locator('.web-menu-pop .web-menu-item', { hasText: '导入 HTML' }).click();
  await win.waitForSelector('.import-dlg', { timeout: 10000 });
  await sleep(300);
  await win.locator('.import-pick').click();
  await win.waitForSelector('.import-done-head', { timeout: 120000 });
  await win.waitForSelector('.bc-imported-runtime', { timeout: 20000 });
  await sleep(900);

  const done = await win.evaluate(() => ({
    title: document.querySelector('.import-done-head .import-hero-title')?.textContent?.trim() || '',
    stats: [...document.querySelectorAll('.import-stats span')].map((x) => x.textContent.trim()),
    errs: [...document.querySelectorAll('.import-failed li')].map((x) => x.textContent.trim())
  }));
  check('① 导入完成且没有任何资源读取失败（CSS/JS/图片全部读到）',
    done.title.includes('Vite 根路径导入测试') && done.errs.length === 0, JSON.stringify(done).slice(0, 600));

  // 关闭结果弹窗
  await win.locator('.import-done-actions .btn-mini', { hasText: '关闭' }).click();
  await sleep(600);

  const sceneInfo = await win.evaluate((siteUrl) => {
    const st = window.__sceneStore.getState();
    const sc = st.scene;
    const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
    const all = walk(sc.root);
    const head = sc.importedDoc?.headHtml || '';
    const byId = (id) => all.find((n) => n.attrs?.id === id);
    const lead = byId('lead');
    const json = JSON.stringify(sc);
    return {
      hasDoc: Boolean(sc.importedDoc),
      baseUrl: sc.importedDoc?.baseUrl || '',
      headHasRootCss: head.includes('/* vite-root-css */'),
      headHasImportedExtra: head.includes('/* vite-extra-css */') && head.includes('.lead { font-weight: 700; color: rgb(10, 120, 90); }'),
      headHasBaseSiteRoot: head.includes(`<base href="${siteUrl}">`),
      headHasOldBaseSlash: /<base\s+href="\/"/i.test(head),
      // module 依赖图被转成 data: URL 内联（chunk 源码在 base64 里，不在明文 JSON 里）
      headHasJsInline: json.includes('data:text/javascript;base64,') && !/<script[^>]*\ssrc="?\/assets/.test(head),
      headHasRootUrlLeft: /\s(?:href|src)=["']\/assets\//.test(head),
      headHasPreloadLeft: /modulepreload|\srel=["']preload["']/.test(head),
      assetNames: (sc.embeddedAssets || []).map((a) => a.label || a.name),
      assetCount: (sc.embeddedAssets || []).length,
      lead: lead ? { class: lead.attrs?.className, style: lead.style, keepInline: lead.attrs?.keepInline, rawStyle: lead.attrs?.rawStyle, type: lead.type } : null,
      allCount: all.length
    };
  }, fx.siteUrl);

  check('② 根相对 CSS 被读进 <head>（含 @import "/assets/extra.css" 展开）',
    sceneInfo.headHasRootCss && sceneInfo.headHasImportedExtra && !sceneInfo.headHasRootUrlLeft && !sceneInfo.headHasPreloadLeft,
    JSON.stringify({ css: sceneInfo.headHasRootCss, extra: sceneInfo.headHasImportedExtra, left: sceneInfo.headHasRootUrlLeft, preload: sceneInfo.headHasPreloadLeft }));
  check('② 根相对 module JS 与 /assets/chunk-helper.js 都被内联',
    sceneInfo.headHasJsInline, JSON.stringify({ js: sceneInfo.headHasJsInline }));
  check('③ <base href="/"> 被改写成 HTML 所在目录（带中文/空格的路径没有 %2520）',
    sceneInfo.headHasBaseSiteRoot && !sceneInfo.headHasOldBaseSlash && !/%2520/i.test(sceneInfo.baseUrl || ''),
    JSON.stringify({ baseUrl: sceneInfo.baseUrl, siteUrl: fx.siteUrl, headHasBaseSiteRoot: sceneInfo.headHasBaseSiteRoot }));
  check('③ 根相对的图片 /img/bg.png 与 /assets/logo.bmp 都进素材名单', sceneInfo.assetCount >= 2, JSON.stringify(sceneInfo.assetNames));
  check('④ 行内 style 解析进元素自己的 style（letterSpacing / padding 展开），不再只有 rawStyle',
    sceneInfo.lead && sceneInfo.lead.style?.letterSpacing === '4px' && sceneInfo.lead.style?.paddingTop === '6px'
      && sceneInfo.lead.style?.paddingLeft === '10px' && sceneInfo.lead.keepInline === '1' && !sceneInfo.lead.rawStyle,
    JSON.stringify(sceneInfo.lead));

  // 画布 iframe 运行时
  let frame = null;
  try {
    const fh = await win.locator('.bc-imported-frame').elementHandle({ timeout: 5000 });
    frame = await fh?.contentFrame();
  } catch { /* 下面报 fail */ }
  check('⑤ 画布出现导入项目的 iframe 运行时', Boolean(frame), win.frames().map((f) => f.url()).join(' | '));
  if (frame) {
    await frame.waitForFunction(() => document.documentElement.getAttribute('data-vite-js') === 'ok', null, { timeout: 15000 }).catch(() => {});
    await frame.waitForFunction(() => window.__jsonOk === true, null, { timeout: 8000 }).catch(() => {});
    const inFrame = await frame.evaluate(() => {
      const g = (id) => document.getElementById(id);
      const lead = g('lead'), title = document.querySelector('.title'), hero = g('hero'), logo = g('logo'), app = g('app');
      const c = (el) => (el ? getComputedStyle(el) : null);
      return {
        jsRan: document.documentElement.getAttribute('data-vite-js'),
        chunk: document.documentElement.getAttribute('data-vite-chunk'),
        bootCount: window.__bootCount || 0,
        jsAsset: document.documentElement.getAttribute('data-js-asset'),
        jsMark: app?.getAttribute('data-js-mark') || '',
        titleColor: title ? c(title).color : '',
        titleWeight: title ? c(title).fontWeight : '',
        bodyBg: c(document.body)?.backgroundColor || '',
        leadWeight: lead ? c(lead).fontWeight : '',
        leadColor: lead ? c(lead).color : '',
        leadSpacing: lead ? c(lead).letterSpacing : '',
        leadPad: lead ? c(lead).padding : '',
        heroBg: hero ? c(hero).backgroundImage : '',
        logoW: logo?.naturalWidth || 0,
        jsImgW: g('js-img')?.naturalWidth || 0,
        jsonImgW: g('json-img')?.naturalWidth || 0,
        jsonOk: window.__jsonOk === true,
        jsonErr: window.__jsonErr || '',
        btnBg: g('btn') ? c(g('btn')).backgroundColor : '',
        styleAttr: g('btn')?.getAttribute('style') || '',
        scripts: document.querySelectorAll('script[src]').length,
        links: document.querySelectorAll('link[rel="stylesheet"]').length
      };
    });
    check('⑥ iframe 里根相对 CSS 真生效（标题颜色/字重、正文背景、@import 来的 .lead 权重与颜色）',
      inFrame.titleColor === 'rgb(20, 30, 60)' && inFrame.titleWeight === '800'
        && inFrame.bodyBg === 'rgb(246, 247, 251)'
        && inFrame.leadWeight === '700' && inFrame.leadColor === 'rgb(10, 120, 90)',
      JSON.stringify(inFrame));
    check('⑥ iframe 里根相对图片/背景图真加载（logo naturalWidth>0、hero background 是 bc-img 素材）',
      inFrame.logoW > 0 && /bc-img:\/\/asset\//.test(inFrame.heroBg), JSON.stringify({ logoW: inFrame.logoW, heroBg: inFrame.heroBg }));
    check('⑥ iframe 里根相对 module JS（含 /assets/chunk-helper.js）真执行',
      inFrame.jsRan === 'ok' && inFrame.chunk === 'ok' && inFrame.jsMark === 'yes', JSON.stringify({ js: inFrame.jsRan, chunk: inFrame.chunk, mark: inFrame.jsMark }));
    check('⑥ 脚本里的 new URL("/assets/pic.bmp", import.meta.url) 被内联成 data: URL（Vite 资源引用）',
      inFrame.jsAsset === 'ok', JSON.stringify({ jsAsset: inFrame.jsAsset }));
    check('⑥ JS 动态引用的图片（img.src = "/img/js-a.bmp"）载入成功',
      inFrame.jsImgW > 0, JSON.stringify({ jsImgW: inFrame.jsImgW }));
    check('⑥ JS fetch("/data.json") 读到 JSON，JSON 里的图片路径 /img/js-b.bmp 也被追踪并载入',
      inFrame.jsonOk && inFrame.jsonImgW > 0, JSON.stringify({ jsonOk: inFrame.jsonOk, jsonImgW: inFrame.jsonImgW, err: inFrame.jsonErr }));
    check('⑥ 行内 style 生效（letter-spacing 4px + padding 6px 10px）',
      inFrame.leadSpacing === '4px' && inFrame.leadPad === '6px 10px', JSON.stringify({ sp: inFrame.leadSpacing, pad: inFrame.leadPad }));
  }
  await win.screenshot({ path: join(OUT, 'r7-import-vite-canvas.png') }).catch(() => {});

  // 点击 iframe 里的 #lead → 选中回编辑器；右侧「CSS 样式属性」显示解析出来的样式行
  if (frame) {
    await frame.evaluate(() => {
      const el = document.querySelector('#lead');
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await sleep(700);
    // 展开 CSS 样式属性（若已展开则跳过）
    const cssOpen = await win.evaluate(() => !!document.querySelector('.add-prop-trigger') || document.querySelectorAll('.prop-row[data-prop-key]').length > 0);
    if (!cssOpen) {
      await win.evaluate(() => {
        const h = [...document.querySelectorAll('.inspector-sec-head')].find((b) => /CSS 样式属性/.test(b.textContent || ''));
        h?.click();
      });
      await sleep(700);
    }
    const panel = await win.evaluate(() => {
      const st = window.__sceneStore.getState();
      const id = st.scene.selectedId;
      const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
      const el = walk(st.scene.root).find((n) => n.id === id);
      const rows = [...document.querySelectorAll('.prop-row[data-prop-key]')].map((r) => r.getAttribute('data-prop-key'));
      return {
        type: el?.type || '',
        style: el?.style || {},
        rows,
        spacingInput: [...document.querySelectorAll('.prop-row[data-prop-key="letterSpacing"] input')].map((i) => i.value),
        padInput: [...document.querySelectorAll('.prop-row[data-prop-key="padding"] input')].map((i) => i.value)
      };
    });
    check('⑦ 点击 iframe 元素选中回编辑器，右侧 CSS 样式属性真的出现 letterSpacing 行',
      panel.type === 'p' && panel.rows.includes('letterSpacing'), JSON.stringify({ type: panel.type, rows: panel.rows }));
    check('⑧ padding 简写展开后，右侧也出现内边距行（值 6px / 10px）',
      panel.rows.includes('padding') && panel.padInput.some((v) => /6/.test(v)) && panel.padInput.some((v) => /10/.test(v)),
      JSON.stringify({ rows: panel.rows.filter((r) => /padding/i.test(r)), pad: panel.padInput }));
    check('⑧ letterSpacing 行的输入值就是 4', panel.spacingInput.some((v) => /^4(px)?$/.test(String(v).trim())), JSON.stringify(panel.spacingInput));

    // ⑨ 在属性面板里直接改字间距 → 场景元素 style 更新 → iframe 实时重渲染生效
    try {
      const spacingRow = win.locator('.prop-row[data-prop-key="letterSpacing"]').first();
      const input = spacingRow.locator('input').first();
      await input.click();
      await input.fill('9');
      await input.press('Enter');
      await sleep(1200);
      const after = await win.evaluate(() => {
        const st = window.__sceneStore.getState();
        const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
        const el = walk(st.scene.root).find((n) => n.type === 'p' && (n.attrs?.id === 'lead'));
        return { spacing: el?.style?.letterSpacing || '' };
      });
      let frameSpacing = '';
      try {
        const f2 = await (await win.locator('.bc-imported-frame').elementHandle({ timeout: 3000 }))?.contentFrame();
        frameSpacing = await f2?.evaluate(() => getComputedStyle(document.getElementById('lead')).letterSpacing) || '';
      } catch { /* ignore */ }
      check('⑨ 在 CSS 样式属性里把字间距改成 9 → 场景 style=9px，iframe 实时渲染也变 9px',
        /^9(px)?$/.test(after.spacing) && frameSpacing === '9px', JSON.stringify({ scene: after.spacing, frame: frameSpacing }));
      const bootAfter = await (await win.locator('.bc-imported-frame').elementHandle({ timeout: 3000 }))?.contentFrame();
      const bootCount = await bootAfter?.evaluate(() => window.__bootCount || 0);
      const ov = await win.evaluate(() => {
        const el = document.querySelector('.bc-sel-overlay');
        const st = el ? getComputedStyle(el) : null;
        const f = document.querySelector('.bc-imported-frame');
        const fr = f?.getBoundingClientRect();
        const ovr = el?.getBoundingClientRect();
        return { has: Boolean(el), anim: st?.animationName || '', border: st?.borderColor || '', iframeH: fr?.height || 0, ovH: ovr?.height || 0 };
      });
      check('⑨ 改属性后 iframe 没有重载（脚本 boot 只执行 1 次）', bootCount === 1, JSON.stringify({ bootCount }));
      check('⑨ 选中框是父层浮层（有橙色边框动画，不是 iframe 内 outline），且落在 iframe 视口内',
        ov.has && /bcImportSelPulse/.test(ov.anim) && ov.border === 'rgb(249, 115, 22)' && ov.ovH > 0 && ov.ovH < ov.iframeH, JSON.stringify(ov));
    } catch (e) {
      check('⑨ 在 CSS 样式属性里改字间距 → iframe 实时生效', false, String(e?.message || e).slice(0, 300));
    }

    // ⑩ 只带 class、没有行内 style 的元素：原样式表命中的声明成为可读基线，面板有行
    try {
      const f3 = await (await win.locator('.bc-imported-frame').elementHandle({ timeout: 5000 }))?.contentFrame();
      await f3?.evaluate(() => {
        document.querySelector('.title')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      await sleep(800);
      const secOpen = await win.evaluate(() => document.querySelectorAll('.prop-row[data-prop-key]').length > 0 || !!document.querySelector('.add-prop-trigger'));
      if (!secOpen) {
        await win.evaluate(() => {
          const h = [...document.querySelectorAll('.inspector-sec-head')].find((b) => /CSS 样式属性/.test(b.textContent || ''));
          h?.click();
        });
        await sleep(700);
      }
      const titlePanel = await win.evaluate(() => {
        const st = window.__sceneStore.getState();
        const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
        const el = walk(st.scene.root).find((n) => n.type === 'h1');
        const rows = [...document.querySelectorAll('.prop-row[data-prop-key]')].map((r) => r.getAttribute('data-prop-key'));
        return { type: el?.type, importedStyle: el?.importedStyle || {}, style: el?.style || {}, rows };
      });
      check('⑩ 只有 class 的元素也带原页面样式基线（h1.title：color / fontSize / fontWeight），面板出现对应行',
        titlePanel.type === 'h1' && titlePanel.importedStyle.color === 'rgb(20, 30, 60)'
          && titlePanel.importedStyle.fontSize === '32px' && titlePanel.importedStyle.fontWeight === '800'
          && titlePanel.rows.includes('color') && titlePanel.rows.includes('fontSize') && titlePanel.rows.includes('fontWeight')
          && Object.keys(titlePanel.style || {}).length === 0,
        JSON.stringify(titlePanel));

      // 基线只用于显示、不锁死响应式：把 iframe 拉窄到 480，原 @media (max-width:500px) 仍把标题变红
      await win.evaluate(() => { const f = document.querySelector('.bc-imported-frame'); if (f) { f.style.width = '480px'; f.style.flex = '0 0 480px'; } });
      await sleep(500);
      const narrow = await (await win.locator('.bc-imported-frame').elementHandle({ timeout: 3000 }))?.contentFrame();
      const narrowColor = await narrow?.evaluate(() => { const t = document.querySelector('.title'); return t ? getComputedStyle(t).color : ''; });
      await win.evaluate(() => { const f = document.querySelector('.bc-imported-frame'); if (f) { f.style.width = ''; f.style.flex = ''; } });
      await sleep(300);
      check('⑩ 基线不参与导出、不锁死原 CSS 响应式：iframe 480px 时 @media 仍让标题变红 (rgb(200, 0, 0))',
        narrowColor === 'rgb(200, 0, 0)', JSON.stringify({ narrowColor }));

      // ⑪ 在面板里改 class 元素（h1.title）的 fontSize → 写进 node.style 覆盖层 → iframe 生效且原 color 保留
      const sizeRow = win.locator('.prop-row[data-prop-key="fontSize"]').first();
      const sizeInput = sizeRow.locator('input').first();
      await sizeInput.click();
      await sizeInput.fill('40');
      await sizeInput.press('Enter');
      await sleep(1200);
      const afterEdit = await win.evaluate(() => {
        const st = window.__sceneStore.getState();
        const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
        const el = walk(st.scene.root).find((n) => n.type === 'h1');
        return { style: el?.style || {}, imported: el?.importedStyle || {} };
      });
      const f4 = await (await win.locator('.bc-imported-frame').elementHandle({ timeout: 5000 }))?.contentFrame();
      const afterFrame = await f4?.evaluate(() => {
        const t = document.querySelector('.title'); const c = t ? getComputedStyle(t) : null;
        return { fontSize: c?.fontSize || '', color: c?.color || '' };
      });
      check('⑪ 在面板里把 class 元素的字号改成 40 → node.style 出现覆盖、iframe 字号 40px 且原文字颜色保留',
        /^40(px)?$/.test(afterEdit.style.fontSize || '') && afterFrame?.fontSize === '40px' && afterFrame?.color === 'rgb(20, 30, 60)',
        JSON.stringify({ style: afterEdit.style, frame: afterFrame }));
    } catch (e) {
      check('⑩/⑪ 原页面样式基线显示与编辑', false, String(e?.message || e).slice(0, 400));
    }
  }

  check('无 page 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log(`\n===== HTML 导入根路径回归：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
