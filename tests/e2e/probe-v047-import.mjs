import './quiet-window.mjs';
// v0.4.7 第 6 轮 · 「导入 HTML」验收探针
//
// 覆盖：
//   ① 首页「功能」菜单里有「导入 HTML」；
//   ② 导入弹窗 → 选文件 → 生成新项目（新标签页）；
//   ③ 外部 CSS（含 @import / url 背景图）/ 外部 JS 自动读取并内联；行内样式/内联脚本保留；
//   ④ base64 图片提取成素材（fromDataUri），普通图片也进素材；
//   ⑤ SVG/Canvas 作为原始块保留；画布 iframe 运行时实际渲染，外部 CSS/JS 生效；
//   ⑥ 素材栏：base64 卡片带 is-html-inline 特殊样式、普通 HTML 图片带 is-html，缩略图正常显示；
//   ⑦ 从画布删掉图片元素后，项目素材仍在（粘性 projectAssets），直到手动移除。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'fs';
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

// 1x1 红色 PNG
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

function bmpBase64(r, g, b) {
  const bmp = Buffer.alloc(58);
  bmp.write('BM', 0); bmp.writeUInt32LE(58, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18); bmp.writeInt32LE(1, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(4, 34); bmp.writeInt32LE(2835, 38); bmp.writeInt32LE(2835, 42);
  bmp[54] = b; bmp[55] = g; bmp[56] = r;
  return bmp.toString('base64');
}

function makeFixture(dir) {
  const site = join(dir, 'site');
  mkdirSync(join(site, 'css'), { recursive: true });
  mkdirSync(join(site, 'js'), { recursive: true });
  mkdirSync(join(site, 'img'), { recursive: true });
  // 1x1 24-bit BMP（普通外链图片，内容与 base64 PNG 不同 → 两个素材，不会哈希去重成一个）
  writeFileSync(join(site, 'img', 'logo.bmp'), Buffer.from(bmpBase64(255, 0, 0), 'base64'));
  writeFileSync(join(site, 'img', 'bg.png'), Buffer.from(PNG_B64, 'base64'));
  writeFileSync(join(site, 'css', 'extra.css'), [
    '.lead { font-weight: 700; }',
    '.inline-note { color: rgb(1, 2, 3); }',
    '@media (min-width: 600px) { #hero { letter-spacing: 3px; } }'
  ].join('\n'));
  writeFileSync(join(site, 'css', 'site.css'), [
    '@import url("extra.css");',
    'body.imported-body { background-color: rgb(240, 245, 250); }',
    '#hero::after { content: " star"; }',
    '#box { background-image: url("../img/bg.png"); background-repeat: no-repeat; width: 120px; height: 40px; }'
  ].join('\n'));
  writeFileSync(join(site, 'js', 'app.js'), [
    "document.documentElement.setAttribute('data-js-ran', '1');",
    "var c = document.getElementById('c');",
    "if (c) { var x = c.getContext('2d'); x.fillStyle = 'rgb(0, 200, 0)'; x.fillRect(0, 0, 120, 40); }",
    "var box = document.getElementById('box'); if (box) box.setAttribute('data-from-js', 'yes');"
  ].join('\n'));
  writeFileSync(join(site, 'js', 'dep.js'), "export const msg = 'dep-ok';");
  writeFileSync(join(site, 'js', 'mod.js'), "import { msg } from './dep.js'; document.documentElement.setAttribute('data-mod', msg);");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>导入测试页</title>
<link rel="stylesheet" href="css/site.css">
<style>.inline-note{ color: rgb(1, 2, 3); }</style>
</head>
<body class="imported-body">
<h1 id="hero">Hello Import</h1>
<p class="lead inline-note" style="letter-spacing: 2px">External css and js worked.</p>
<div id="box">bg</div>
<img id="ext" src="img/logo.bmp" alt="ext">
<img id="b64" src="data:image/png;base64,${PNG_B64}" alt="b64">
<svg id="svg" width="50" height="50" viewBox="0 0 50 50"><circle cx="25" cy="25" r="20" fill="red" /></svg>
<canvas id="c" width="120" height="40"></canvas>
<script src="js/app.js"></script>
<script type="module" src="js/mod.js"></script>
<script>document.getElementById('box').setAttribute('data-inline', 'ok');</script>
</body>
</html>`;
  writeFileSync(join(site, 'index.html'), html);
  return { site, html, file: join(site, 'index.html') };
}

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-htmlimport');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const fx = makeFixture(DATA_DIR);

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

  // ① 功能菜单入口（首页也常驻）
  await win.locator('.bc-titlebar-menu-btn', { hasText: '功能' }).click();
  await sleep(250);
  const items = await win.evaluate(() => [...document.querySelectorAll('.web-menu-pop .web-menu-item')].map((x) => x.textContent.trim()));
  check('① 首页「功能」菜单里有「导入 HTML」', items.includes('导入 HTML'), JSON.stringify(items));

  // 桩：文件选择框走系统原生，探针改为让主进程直接返回 fixture（其余管线全部真实执行）
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, fx.file);
  await win.locator('.web-menu-pop .web-menu-item', { hasText: '导入 HTML' }).click();
  await win.waitForSelector('.import-dlg', { timeout: 10000 });
  await sleep(300);
  const dlg0 = await win.evaluate(() => ({
    title: document.querySelector('.import-dlg .embed-dlg-title')?.textContent?.trim() || '',
    pick: document.querySelectorAll('.import-pick').length
  }));
  check('② 导入弹窗打开，有「选择 HTML 文件」按钮', dlg0.title.includes('导入 HTML') && dlg0.pick === 1, JSON.stringify(dlg0));

  await win.locator('.import-pick').click();
  // 大文件导入时不应卡死；截一张进度中的图（能截到就存）
  await sleep(120);
  await win.screenshot({ path: join(OUT, 'r6-import-progress.png') }).catch(() => {});
  await win.waitForSelector('.import-done-head', { timeout: 120000 });
  await win.waitForSelector('.bc-imported-runtime', { timeout: 20000 });
  await sleep(800);
  const done = await win.evaluate(() => ({
    title: document.querySelector('.import-done-head .import-hero-title')?.textContent?.trim() || '',
    stats: [...document.querySelectorAll('.import-stats span')].map((x) => x.textContent.trim()),
    errs: [...document.querySelectorAll('.import-failed li')].map((x) => x.textContent.trim())
  }));
  check('② 导入完成并显示报告', done.title.includes('导入测试页'), JSON.stringify(done).slice(0, 500));
  await win.screenshot({ path: join(OUT, 'r6-import-done.png') }).catch(() => {});
  // 关掉导入结果弹窗，后面的画布 / 素材栏才可点
  await win.locator('.import-done-actions .btn-mini', { hasText: '关闭' }).click();
  await sleep(500);

  // ②b 新项目 + 新标签
  const sceneInfo = await win.evaluate(async () => {
    const st = window.__sceneStore.getState();
    const sc = st.scene;
    const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
    const all = walk(sc.root);
    const head = sc.importedDoc?.headHtml || '';
    const json = JSON.stringify(sc);
    const active = window.__tabStore.getState().tabs.find((t) => t.id === window.__tabStore.getState().activeTabId);
    return {
      hasDoc: Boolean(sc.importedDoc),
      tabs: window.__tabStore.getState().tabs.length,
      filePath: active?.filePath || null,
      isDirty: Boolean(active?.isDirty),
      projectCount: (await window.bc.listProjects()).length,
      activeName: window.__tabStore.getState().tabs.find((t) => t.id === window.__tabStore.getState().activeTabId)?.name || '',
      elements: all.length,
      raw: all.filter((n) => n.type === 'html').length,
      headHasCss: head.includes('background-color: rgb(240, 245, 250)'),
      headHasImport: head.includes('.lead { font-weight: 700; }'),
      headHasJsInline: json.includes('data-js-ran') && !/<script[^>]+\\ssrc=/.test(json),
      hasBase64Flag: (sc.embeddedAssets || []).some((a) => a.fromDataUri),
      hasHtmlFlag: (sc.embeddedAssets || []).some((a) => a.fromHtml),
      rawHasSvg: json.includes('<svg'),
      rawHasCanvas: json.includes('<canvas'),
      assetEntries: (sc.projectAssets || []).map((a) => ({ name: a.name, fromDataUri: a.fromDataUri, fromHtml: a.fromHtml, sourceKind: a.sourceKind, label: a.label, inlineSourcePath: a.inlineSourcePath, originalPath: a.originalPath, hash: a.hash })),
      headHtml: head.slice(0, 400)
    };
  });
  check('③ 导入成新项目（新标签页）', sceneInfo.hasDoc && sceneInfo.tabs === 1 && sceneInfo.activeName.includes('导入测试页'), JSON.stringify({ tabs: sceneInfo.tabs, name: sceneInfo.activeName }));
  check('③b 导入不自动生成项目：标签无文件路径、未保存、项目库仍为空', sceneInfo.filePath === null && sceneInfo.isDirty && sceneInfo.projectCount === 0,
    JSON.stringify({ filePath: sceneInfo.filePath, isDirty: sceneInfo.isDirty, projectCount: sceneInfo.projectCount }));
  check('③ 外部 CSS 已读取内联（含 @import 展开）', sceneInfo.headHasCss && sceneInfo.headHasImport, JSON.stringify(sceneInfo.headHtml).slice(0, 260));
  check('③ 外部 JS 已读取内联（不再引用原 src）', sceneInfo.headHasJsInline, 'json contains data-js-ran / no js src');
  check('④ base64 图片和普通图片都进素材名单并带来源标记', sceneInfo.hasBase64Flag && sceneInfo.hasHtmlFlag, JSON.stringify({ b64: sceneInfo.hasBase64Flag, html: sceneInfo.hasHtmlFlag, entries: sceneInfo.assetEntries }));
  check('⑤ SVG / Canvas 以原始块保留', sceneInfo.rawHasSvg && sceneInfo.rawHasCanvas && sceneInfo.raw >= 2, JSON.stringify({ raw: sceneInfo.raw }));

  // ⑤b 画布 iframe 运行时：外部 CSS/JS/图片/Canvas 真生效（Playwright 可跨沙箱访问 frame）
  let frame = null;
  try {
    const fh = await win.locator('.bc-imported-frame').elementHandle({ timeout: 5000 });
    frame = await fh?.contentFrame();
  } catch { /* 下面报 failed */ }
  check('⑤ 画布出现导入项目的 iframe 运行时', Boolean(frame), win.frames().map((f) => f.url()).join(' | '));
  if (frame) {
    await frame.waitForFunction(() => document.documentElement.getAttribute('data-js-ran') === '1', null, { timeout: 15000 }).catch(() => {});
    const inFrame = await frame.evaluate(() => {
      const g = (id) => document.getElementById(id);
      const box = g('box');
      const cs = box ? getComputedStyle(box) : null;
      const lead = document.querySelector('.lead');
      const hero = g('hero');
      const c = g('c');
      let green = false;
      try { green = c ? c.getContext('2d').getImageData(5, 5, 1, 1).data[1] > 150 : false; } catch { /* ignore */ }
      const inp = document.querySelector('input[type="color"]');
      return {
        jsRan: document.documentElement.getAttribute('data-js-ran'),
        mod: document.documentElement.getAttribute('data-mod'),
        fromJs: box?.getAttribute('data-from-js') || '',
        inline: box?.getAttribute('data-inline') || '',
        leadWeight: lead ? getComputedStyle(lead).fontWeight : '',
        heroAfter: hero ? getComputedStyle(hero, '::after').content : '',
        boxBg: cs ? cs.backgroundImage : '',
        bodyBg: getComputedStyle(document.body).backgroundColor,
        bodyClass: document.body.className,
        extW: g('ext')?.naturalWidth || 0,
        b64W: g('b64')?.naturalWidth || 0,
        svg: Boolean(g('svg')),
        canvasGreen: green,
        letter: lead ? getComputedStyle(lead).letterSpacing : ''
      };
    });
    check('⑤ 画布 iframe 运行时：外部 JS 执行 + 外部 CSS（含 @import、伪元素、媒体查询）生效',
      inFrame.jsRan === '1' && inFrame.fromJs === 'yes' && inFrame.inline === 'ok'
        && inFrame.leadWeight === '700' && String(inFrame.heroAfter).includes('star')
        && inFrame.bodyBg === 'rgb(240, 245, 250)' && inFrame.bodyClass.includes('imported-body'),
      JSON.stringify(inFrame));
    check('⑤ 外部 module 脚本（含同目录 import）也能运行', inFrame.mod === 'dep-ok', JSON.stringify({ mod: inFrame.mod }));
    check('⑤ 画布 iframe 运行时：普通图片/base64 图片正常显示、行内样式生效、SVG 存在、Canvas 已绘制',
      inFrame.extW > 0 && inFrame.b64W > 0 && inFrame.letter === '2px' && inFrame.svg && inFrame.canvasGreen
        && /bc-img:\/\/asset\//.test(inFrame.boxBg),
      JSON.stringify({ extW: inFrame.extW, b64W: inFrame.b64W, letter: inFrame.letter, svg: inFrame.svg, green: inFrame.canvasGreen, bg: inFrame.boxBg }));
  }
  // 整窗截图：画布上的实时 iframe 渲染（外部 CSS/JS 生效后的页面）
  await win.screenshot({ path: join(OUT, 'r6-import-canvas.png') }).catch(() => {});

  // ⑤c 点击 iframe 里的元素 → 桥接选中回编辑器（属性面板能选到）
  if (frame) {
    await frame.evaluate(() => {
      const el = document.querySelector('#hero');
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await sleep(500);
    const picked = await win.evaluate(() => {
      const st = window.__sceneStore.getState();
      const id = st.scene.selectedId;
      const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
      const el = walk(st.scene.root).find((n) => n.id === id);
      return { id, type: el?.type || '', text: el?.text || '', selectedIds: st.scene.selectedIds.length };
    });
    check('⑨ 在画布里点击导入页面的元素 → 桥接选中回编辑器（右侧属性面板对应）', picked.type === 'h1' && picked.text.includes('Hello Import'), JSON.stringify(picked));
  }

  // ⑥ 素材栏：base64 卡片特殊样式 + 普通 HTML 图片显示
  await win.locator('.inspector-tab', { hasText: '素材' }).first().click();
  await sleep(900);
  const shelf = await win.evaluate(() => {
    const secs = [...document.querySelectorAll('.asset-section')];
    const proj = secs.find((s) => (s.querySelector('.asset-section-title')?.textContent || '').includes('项目素材')) || secs[0];
    const items = [...(proj?.querySelectorAll('.asset-item[data-name]') || [])];
    return {
      total: items.length,
      html: items.filter((x) => x.classList.contains('is-html')).length,
      inlineHtml: items.filter((x) => x.classList.contains('is-html-inline')).length,
      inlineBadge: items.filter((x) => x.classList.contains('is-html-inline')).map((x) => ({
        content: getComputedStyle(x, '::after').content,
        bg: getComputedStyle(x, '::after').backgroundColor
      })).slice(0, 2),
      thumbs: items.filter((x) => x.querySelector('.asset-thumb img')?.naturalWidth > 0).length,
      names: items.map((x) => (x.querySelector('.asset-kind')?.textContent || '').slice(0, 24))
    };
  });
  check('⑥ 项目素材栏：HTML 图片带 is-html、base64 带 is-html-inline 特殊徽标、缩略图正常显示',
    shelf.html >= 2 && shelf.inlineHtml >= 1 && shelf.thumbs >= 2
      && shelf.inlineBadge.some((b) => b.content.includes('HTML 内嵌') && /124|125|126|127|128/.test(b.bg)),
    JSON.stringify(shelf));
  await win.screenshot({ path: join(OUT, 'r6-import-assets.png') }).catch(() => {});

  // ⑦ 粘性：把画布上的图片元素删掉，项目素材栏里的卡片仍在
  const before = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };
    const img = walk(st.scene.root).find((n) => n.type === 'img' && n.attrs?.alt === 'ext');
    const name = String(img?.attrs?.src || '').replace(/^bc-img:\/\/asset\//, '');
    if (img) st.removeMany([img.id]);
    return { name };
  });
  await sleep(900);
  const after = await win.evaluate((name) => {
    const sc = window.__sceneStore.getState().scene;
    const inProj = (sc.projectAssets || []).some((x) => x.name === name);
    const inEmb = (sc.embeddedAssets || []).some((x) => x.name === name);
    const card = document.querySelector(`.asset-item[data-name="${name}"]`);
    return { inProj, inEmb, card: Boolean(card), htmlClass: card?.classList.contains('is-html') || false };
  }, before.name);
  check('⑦ 画布删掉图片后，项目素材栏仍保留该卡片（projectAssets 粘性）',
    Boolean(before.name) && after.inProj && after.card && after.htmlClass, JSON.stringify({ name: before.name, ...after }));

  // ⑦b 手动移除才消失
  await win.evaluate(() => {
    const b = [...document.querySelectorAll('.asset-item.is-html')][0];
    b?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 400, clientY: 400 }));
  });
  await sleep(300);
  const menuText = await win.evaluate(() => [...document.querySelectorAll('.asset-menu-item')].map((x) => x.textContent.trim()).join('|'));
  check('⑦b 页面上仍有手动「从工程里移除」入口', /从工程里移除/.test(menuText), menuText.slice(0, 160));

  // ⑦c 普通素材（非 HTML 导入）进项目素材栏后同样粘性：删掉画布元素，仍在 projectAssets
  const normalName = await win.evaluate(async (b64) => {
    const r = await window.bc.saveAssetBase64({ base64: b64, mime: 'image/bmp', ext: 'bmp', name: 'normal.bmp' });
    if (!r.ok || !r.item) return '';
    const name = r.item.name;
    const st = window.__sceneStore.getState();
    st.addElement('img');
    const id = window.__sceneStore.getState().scene.selectedId;
    if (id) window.__sceneStore.getState().setNodeAttr(id, 'src', `bc-img://asset/${name}`);
    await new Promise((res) => setTimeout(res, 700));
    const before = (window.__sceneStore.getState().scene.projectAssets || []).some((x) => x.name === name);
    if (id) window.__sceneStore.getState().removeMany([id]);
    await new Promise((res) => setTimeout(res, 700));
    const sc = window.__sceneStore.getState().scene;
    return JSON.stringify({ name, before, after: (sc.projectAssets || []).some((x) => x.name === name) });
  }, bmpBase64(0, 180, 0));
  let nrm = {};
  try { nrm = JSON.parse(normalName); } catch { /* ignore */ }
  check('⑦c 普通素材引用后进 projectAssets，删掉画布元素后仍在（不自动删）', nrm.before === true && nrm.after === true, normalName);

  // 脚本开关：关掉后 iframe 沙箱不含 allow-scripts
  await win.locator('.tb-jsrun-btn').click();
  await sleep(600);
  const sandboxOff = await win.evaluate(() => document.querySelector('.bc-imported-frame')?.getAttribute('sandbox') || '');
  check('⑧ 工具栏「脚本开/关」关掉后，画布 iframe 沙箱不含 allow-scripts', !sandboxOff.includes('allow-scripts'), sandboxOff);
  await win.locator('.tb-jsrun-btn').click();
  await sleep(400);

  check('无 page 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log(`\n===== HTML 逆向导入：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
