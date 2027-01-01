import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 20 批 · 全屏「网站结构」页（文件管理器）契约
//
// 逐条对应用户这一轮的原话（`src/renderer/components/site/SiteExplorer.tsx` 头部有完整版）：
//   ① 「网站结构按钮进去后，我要求是一整个全屏的新页面」→ 铺满视口、只让 36px 给窗口标题栏；
//   ② 「上方左侧有 4 个按钮：返回上一级、刷新、撤销、还原」→ 根目录时「返回上级」disabled；
//   ③ 「空余的右侧是类似浏览器的地址栏，统一按"/"显示，根目录用项目名称」；
//   ④ 「类似 Windows 的操作栏：新建（二级菜单：HTML / CSS / JS / 文件夹）、剪切、复制、粘贴、
//      重命名（F2）、删除」；
//   ⑤ 「下方内容按 a-z 排列」→ 文件夹在前，其余按名字（`siteRowsIn` 的排序口径）；
//   ⑥ 「双击文件名可以修改名称」→ 双击 `.sitex-fname` 出 `.sitex-rename`；F2 同样可达；
//   ⑦ 「双击文件夹进入」→ 双击文件夹（名字或整行）进入，地址栏跟着变成 `项目名/styles`；
//   ⑧ 「单击选中；Ctrl 多选、Ctrl+A」→ Ctrl+A 只选文件行；
//   ⑨ 「撤销（Ctrl+Z）、还原（Ctrl+Y）」→ 删除能撤回、也能再执行；
//   ⑩ 「剪切、复制、粘贴」→ 剪切 + 进子目录 + 粘贴 = 文件真的搬过去（`moveSitePath`）；
//   ⑪ 「从右侧预览打开」→ **单击** .html 行，右侧 iframe（srcdoc）出内容（v0.4.7 第 2 轮改口）；
//   ⑫ 「此页面的 Ctrl+C/V/X/Z/Y 与外面编辑器的不互通……注意隔离」→ 站点页开着时按
//      Ctrl+A / Delete，画布选区与画布元素都不能被动到；
//   ⑬ 「表头可以拖动调整，所有目录共用这个宽度」→ 拖 `.sitex-th-grip` 写 `scene.site.cols`；
//   ⑭ 「文件大小」单位可切（KiB/MiB/GiB ↔ KB/MB/GB）→ 写 `scene.site.sizeUnit`；
//   ⑮ 「代办菜单……前三个不可以修改，后两个是选择框」→ 图片/音频/视频是只读文本，
//      JavaScript / CSS 是 `select.sitex-dir-select`；
//   ⑯ 页面信息卡片：title / desc / icon 写进 `scene.pages[i]`（必须先关掉站点页 —— 全屏页会盖住）。
//
// ⚠ 探针里有几处"看着像一回事、其实是两件事"的双击口径（都是本轮实测出来的，别改回去）：
//   · **改页名 / 文件名**：双击 `.sitex-fname`（文件的那种），它 stopPropagation，只进改名；
//   · **进文件夹**：双击文件夹本身（名字或行都行 —— 文件夹名字双击 = 进入，第 20 批已修正，
//     改名前请用 F2 / 工具栏「重命名」）；
//   · **从右侧预览页面**：双击 `.html` **行**（不要点名字 —— 名字那一下进的是改名）。
//
// ⚠ 列宽拖动：`.sitex-th-grip` 只有 7px，而且右半 3px 被下一列表头盖住
//   （`right: -3px` + 后渲染的兄弟元素在上层）。用 `win.mouse` 点它的**左边缘**
//   （`rect.x + 1`），否则 pointerdown 落在下一列上，拖动静默无效。
//
// 用法：node tests/e2e/probe-v047-sitex.mjs
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-sitex');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BC_AUTO_EXPORT_PATH;
  delete env.BC_AUTO_EXPORT_DIR;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    
  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(700);

  // ── 造数据：两页（index.html / about.html）+ 一个 js + 子目录里一个 css ──────────
  //    ⚠ 直接用 store 构造比点 UI 稳（页栏的建页动画有 300ms 错峰，探针里不值得等）。
  await win.evaluate(() => {
    const store = window.__sceneStore;
    store.getState().addPage('关于');
    const pages = store.getState().scene.pages || [];
    store.getState().renamePage(pages[0].id, { path: 'index.html' });
    store.getState().renamePage(pages[1].id, { path: 'about.html' });
    store.getState().setSite({
      files: [
        { path: 'app.js', kind: 'js', content: '', mtime: Date.now() },
        { path: 'styles/base.css', kind: 'css', content: '', mtime: Date.now() }
      ]
    });
    // 画布上放一个元素并选中：第 ⑫ 条"两个编辑器不互通"要一个会被误删的靶子
    store.getState().addElement('div', store.getState().scene.root.id);
  });
  await sleep(500);

  // ── ⓪ v0.4.8：顶部标题栏「功能」菜单 → 网站结构（多页项目专属入口）──────────────
  await win.locator('.bc-titlebar-menu-btn', { hasText: '功能' }).click();
  await sleep(350);
  const featureMenu = await win.evaluate(() => {
    const pop = document.querySelector('.web-menu-pop');
    if (!pop) return null;
    return {
      headings: [...pop.querySelectorAll('.web-menu-heading')].map((x) => (x.textContent || '').trim()),
      items: [...pop.querySelectorAll('.web-menu-item')].map((x) => (x.textContent || '').trim()),
      seps: pop.querySelectorAll('.web-menu-sep').length
    };
  });
  // v0.4.7 打磨批：空的小节不再摆出来（用户"功能菜单空的时候不显示"），
  // 所以多页项目此刻只有「页面功能」一节 + 「网站结构」一项，没有空的高级功能头。
  check('标题栏「功能」菜单只有「页面功能」一节，多页项目有「网站结构」入口（空的高级功能不显示）',
    Boolean(featureMenu) && featureMenu.headings.includes('页面功能') && !featureMenu.headings.includes('高级功能')
      && featureMenu.items.includes('网站结构'),
    JSON.stringify(featureMenu));
  await win.locator('.web-menu-pop .web-menu-item', { hasText: '网站结构' }).click();
  await win.waitForSelector('.sitex', { timeout: 10000 });
  await sleep(420);
  const siteAnim = await win.evaluate(() => ({
    state: document.querySelector('.sitex')?.getAttribute('data-state') || '',
    anim: getComputedStyle(document.querySelector('.sitex')).animationName
  }));
  check('「功能 → 网站结构」打开全屏页，并且带进场动画',
    // v0.4.7 打磨批：进场动画改成和「全部项目/设置页」同一套整页右滑入（bcPageInRight）
    siteAnim.state === 'open' && /bcPageInRight/.test(siteAnim.anim), JSON.stringify(siteAnim));
  /**
   * v0.4.7 打磨批（第 2 轮）：分栏条 / 代办手柄也要"触屏和鼠标分开"。
   * .sitex 是 portal 到 body 的，所以它自己订阅一份输入轴（data-input）。
   */
  const siteInput = await win.evaluate(() => {
    const s = document.querySelector('.sitex');
    const sp = document.querySelector('.sitex-splitter');
    const before = sp ? getComputedStyle(sp) : null;
    // 合成一次 touch 操作 → 本页输入轴应变 touch、分栏条加宽
    window.dispatchEvent(new PointerEvent('pointermove', {
      pointerId: 88, pointerType: 'touch', isPrimary: true, clientX: 700, clientY: 400, bubbles: true
    }));
    return {
      input: s?.getAttribute('data-input') ?? null,
      mouseBasis: before ? Math.round(before.flexBasis === '0px' ? before.width : parseFloat(before.flexBasis)) : null
    };
  });
  await sleep(350);
  const siteTouch = await win.evaluate(() => {
    const s = document.querySelector('.sitex');
    const sp = document.querySelector('.sitex-splitter');
    const pill = sp ? getComputedStyle(sp, '::before') : null;
    return {
      input: s?.getAttribute('data-input') ?? null,
      basis: sp ? Math.round(sp.getBoundingClientRect().width) : null,
      pillW: pill ? parseFloat(pill.width) : null
    };
  });
  await win.evaluate(() => window.dispatchEvent(new PointerEvent('pointermove', {
    pointerId: 87, pointerType: 'mouse', isPrimary: true, clientX: 700, clientY: 400, bubbles: true
  })));
  await sleep(250);
  check('网站结构页分栏条：触摸档变粗（14px）并换成 6px 圆角小横条，鼠标档回到细线',
    siteInput.input === 'pointer' && siteTouch.input === 'touch' && siteTouch.basis >= 13
      && siteTouch.pillW !== null && siteTouch.pillW <= 7,
    JSON.stringify({ siteInput, siteTouch }));
  await win.locator('.sitex-back').click();
  await sleep(60);
  const closing = await win.evaluate(() => ({
    present: Boolean(document.querySelector('.sitex')),
    state: document.querySelector('.sitex')?.getAttribute('data-state') || ''
  }));
  await win.waitForSelector('.sitex', { state: 'detached', timeout: 5000 });
  check('退出全屏页有退场动画（closing 态撑到动画播完才卸载）', closing.present && closing.state === 'closing', JSON.stringify(closing));

  // ── ① 入口（多页卡片栏那颗按钮，第 18 批就有，本轮不变）→ 全屏页 ──────────────
  const entry = await win.evaluate(() => {
    const b = document.querySelector('.page-cards-site');
    return b ? { text: (b.textContent || '').trim(), title: b.getAttribute('title') } : null;
  });
  check('多页卡片栏里的「网站结构」入口还在', Boolean(entry) && entry.text.includes('网站结构'), JSON.stringify(entry));
  await win.locator('.page-cards-site').click();
  await win.waitForSelector('.sitex', { timeout: 10000 });
  await sleep(500);

  const shell = await win.evaluate(() => {
    const el = document.querySelector('.sitex');
    const r = el.getBoundingClientRect();
    return {
      top: Math.round(r.top), left: Math.round(r.left),
      w: Math.round(r.width), h: Math.round(r.height),
      vw: window.innerWidth, vh: window.innerHeight,
      oldModal: Boolean(document.querySelector('.bc-sitemap')),
      z: Number(getComputedStyle(el).zIndex)
    };
  });
  check('打开的是全屏页：顶端让出 36px 给窗口标题栏、宽度 = 视口宽',
    shell.top === 36 && shell.left === 0 && Math.abs(shell.w - shell.vw) <= 1
    && Math.abs(shell.h - (shell.vh - 36)) <= 1 && shell.oldModal === false && shell.z >= 6000,
    JSON.stringify(shell));

  // ── ② 顶栏四颗按钮：根目录时「返回上级」disabled ─────────────────────────────
  const topBar = await win.evaluate(() => {
    const texts = [...document.querySelectorAll('.sitex-top button')].map((b) => (b.textContent || '').trim());
    const btn = (t) => [...document.querySelectorAll('.sitex-top button')].find((b) => (b.textContent || '').trim() === t);
    return {
      texts,
      back: Boolean(btn('返回上级')),
      refresh: Boolean(btn('刷新')),
      undo: Boolean(btn('撤销')),
      redo: Boolean(btn('还原')),
      upDisabled: btn('返回上级')?.disabled,
      undoDisabled: btn('撤销')?.disabled,
      redoDisabled: btn('还原')?.disabled,
      exportBtn: Boolean(btn('导出网站…'))
    };
  });
  check('顶栏四颗按钮（返回上级/刷新/撤销/还原）都在，根目录时「返回上级」disabled',
    topBar.back && topBar.refresh && topBar.undo && topBar.redo && topBar.exportBtn === true
    && topBar.upDisabled === true && topBar.undoDisabled === true && topBar.redoDisabled === true,
    JSON.stringify(topBar));

  // ── ③ 地址栏 = 项目名（根目录）──────────────────────────────────────────────
  const addr = await win.evaluate(() => {
    const tab = window.__tabStore.getState();
    return {
      root: (document.querySelector('.sitex-addr-root')?.textContent || '').trim(),
      segs: [...document.querySelectorAll('.sitex-addr-part')].map((x) => (x.textContent || '').trim()),
      text: (document.querySelector('.sitex-addr')?.textContent || '').trim(),
      tabName: (tab.tabs.find((t) => t.id === tab.activeTabId)?.name || '').trim()
    };
  });
  check('地址栏根目录显示项目名', addr.root !== '' && addr.root === addr.tabName && addr.segs.length === 0,
    JSON.stringify(addr));

  // ── ④ 「新建 ▾」四项 ────────────────────────────────────────────────────────
  await win.locator('.sitex-new .sitex-op').click();
  await sleep(250);
  const newMenu = await win.evaluate(() => [...document.querySelectorAll('.sitex-menu button')].map((b) => (b.textContent || '').trim()));
  check('「新建 ▾」点开有四项（HTML / CSS / JS / 文件夹）',
    newMenu.length === 4
    && ['新建 HTML', '新建 CSS', '新建 JS', '新建文件夹'].every((t) => newMenu.includes(t)),
    JSON.stringify(newMenu));

  // ── ⑤ 新建 CSS → site.files 里出现 style.css，列表按 a-z（文件夹在前）─────────
  await win.locator('.sitex-menu button', { hasText: '新建 CSS' }).click();
  await sleep(500);
  const afterCss = await win.evaluate(() => {
    const rows = [...document.querySelectorAll('.sitex-row')];
    return {
      files: (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path),
      names: rows.map((r) => (r.querySelector('.sitex-fname')?.textContent || '').trim()),
      kinds: rows.map((r) => (r.classList.contains('is-dir') ? 'dir' : r.classList.contains('is-page') ? 'page' : 'file'))
    };
  });
  const wantOrder = ['styles', 'about.html', 'app.js', 'index.html', 'style.css'];
  check('新建 CSS 后 scene.site.files 里有 style.css，列表按 a-z 排序且文件夹在前',
    afterCss.files.includes('style.css')
    && JSON.stringify(afterCss.names) === JSON.stringify(wantOrder)
    && afterCss.kinds[0] === 'dir',
    JSON.stringify(afterCss));

  // ── ⑥ 新建文件夹 → 出现 .sitex-row.is-dir ────────────────────────────────────
  await win.locator('.sitex-new .sitex-op').click();
  await sleep(250);
  await win.locator('.sitex-menu button', { hasText: '新建文件夹' }).click();
  await sleep(500);
  const afterFolder = await win.evaluate(() => ({
    dirs: [...document.querySelectorAll('.sitex-row.is-dir .sitex-fname')].map((x) => (x.textContent || '').trim()),
    files: (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path)
  }));
  check('新建文件夹后列表里出现 .sitex-row.is-dir（名字是「新建文件夹」）',
    afterFolder.dirs.length === 2 && afterFolder.dirs.includes('新建文件夹')
    && afterFolder.files.includes('新建文件夹'),
    JSON.stringify(afterFolder));

  // ── ⑦ 双击文件夹进入 → 地址栏 项目名/styles →「返回上级」回根 ────────────────
  await win.locator('.sitex-row.is-dir .sitex-fname', { hasText: 'styles' }).first().dblclick();
  await sleep(500);
  const inDir = await win.evaluate(() => {
    const btnUp = [...document.querySelectorAll('.sitex-tb')].find((b) => (b.textContent || '').trim() === '返回上级');
    return {
      root: (document.querySelector('.sitex-addr-root')?.textContent || '').trim(),
      segs: [...document.querySelectorAll('.sitex-addr-part')].map((x) => (x.textContent || '').trim()),
      upDisabled: btnUp?.disabled,
      hasUpRow: Boolean(document.querySelector('.sitex-row.is-up')),
      rows: [...document.querySelectorAll('.sitex-row .sitex-fname')].map((x) => (x.textContent || '').trim())
    };
  });
  await win.locator('.sitex-tb', { hasText: '返回上级' }).click();
  await sleep(400);
  const backRoot = await win.evaluate(() => {
    const btnUp = [...document.querySelectorAll('.sitex-tb')].find((b) => (b.textContent || '').trim() === '返回上级');
    return {
      segs: [...document.querySelectorAll('.sitex-addr-part')].map((x) => (x.textContent || '').trim()),
      upDisabled: btnUp?.disabled,
      hasUpRow: Boolean(document.querySelector('.sitex-row.is-up'))
    };
  });
  check('双击文件夹进入（地址栏 = 项目名/styles），「返回上级」回到根',
    inDir.segs.length === 1 && inDir.segs[0] === 'styles' && inDir.upDisabled === false
    && inDir.hasUpRow === true && inDir.rows.includes('base.css')
    && backRoot.segs.length === 0 && backRoot.upDisabled === true && backRoot.hasUpRow === false,
    JSON.stringify({ inDir, backRoot }));

  // ── ⑧ 双击 .sitex-fname 出现 .sitex-rename，改名 + Enter 后 store 路径变了 ────
  await win.locator('.sitex-row.is-page .sitex-fname', { hasText: 'about.html' }).first().dblclick();
  await sleep(300);
  const renameOpen = await win.evaluate(() => {
    const i = document.querySelector('.sitex-rename');
    return i ? { value: i.value, focused: document.activeElement === i, tag: i.tagName } : null;
  });
  if (renameOpen) {
    await win.locator('.sitex-rename').fill('about-us.html');
    await sleep(150);
    await win.locator('.sitex-rename').press('Enter');
    await sleep(500);
  }
  const afterRename = await win.evaluate(() => ({
    pages: (window.__sceneStore.getState().scene.pages || []).map((p) => ({ name: p.name, path: p.path })),
    stillRenaming: Boolean(document.querySelector('.sitex-rename')),
    names: [...document.querySelectorAll('.sitex-row .sitex-fname')].map((x) => (x.textContent || '').trim())
  }));
  check('双击文件名出内联输入框 `.sitex-rename`，改名 + Enter 后页面路径变了',
    Boolean(renameOpen) && renameOpen.tag === 'INPUT' && renameOpen.value === 'about.html'
    && afterRename.pages.some((p) => p.name === '关于' && p.path === 'about-us.html')
    && afterRename.stillRenaming === false && afterRename.names.includes('about-us.html'),
    JSON.stringify({ renameOpen, afterRename }));

  // ── ⑨ F2 也能进重命名 ──────────────────────────────────────────────────────
  await win.locator('.sitex-row.is-file', { hasText: 'style.css' }).first().click();
  await sleep(200);
  await win.keyboard.press('F2');
  await sleep(350);
  const f2 = await win.evaluate(() => {
    const i = document.querySelector('.sitex-rename');
    return { open: Boolean(i), value: i?.value ?? '', focused: document.activeElement === i };
  });
  await win.keyboard.press('Escape');
  await sleep(250);
  const f2After = await win.evaluate(() => Boolean(document.querySelector('.sitex-rename')));
  check('选中一行按 F2 也能进重命名（Escape 退出、什么都不改）',
    f2.open === true && f2.value === 'style.css' && f2.focused === true && f2After === false,
    JSON.stringify({ f2, f2After }));

  // ── ⑩ Ctrl+A 全选当前目录所有行 ────────────────────────────────────────────
  await win.keyboard.press('Control+a');
  await sleep(350);
  const ctrlA = await win.evaluate(() => ({
    sel: document.querySelectorAll('.sitex-row.is-sel').length,
    all: document.querySelectorAll('.sitex-row').length,
    names: [...document.querySelectorAll('.sitex-row.is-sel .sitex-fname')].map((x) => (x.textContent || '').trim())
  }));
  check('Ctrl+A 全选当前目录所有行（.sitex-row.is-sel 数量 = 行数）',
    ctrlA.all === 6 && ctrlA.sel === ctrlA.all && ctrlA.names.length === 6,
    JSON.stringify(ctrlA));

  // ── ⑪ Delete 删除 → 撤销（Ctrl+Z）恢复 → 还原（Ctrl+Y）再删掉 ────────────────
  await win.locator('.sitex-row.is-file', { hasText: 'style.css' }).first().click();
  await sleep(200);
  const beforeDel = await win.evaluate(() => ({
    files: (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path),
    pages: (window.__sceneStore.getState().scene.pages || []).length
  }));
  await win.keyboard.press('Delete');
  await sleep(500);
  const afterDel = await win.evaluate(() => ({
    files: (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path),
    rows: [...document.querySelectorAll('.sitex-row .sitex-fname')].map((x) => (x.textContent || '').trim()),
    undoDisabled: [...document.querySelectorAll('.sitex-tb')].find((b) => (b.textContent || '').trim() === '撤销')?.disabled
  }));
  await win.keyboard.press('Control+z');
  await sleep(500);
  const afterUndo = await win.evaluate(() => (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path));
  await win.keyboard.press('Control+y');
  await sleep(500);
  const afterRedo = await win.evaluate(() => (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path));
  check('Delete 删掉选中文件（store 变少），Ctrl+Z 能撤销回来，Ctrl+Y 再删掉',
    beforeDel.files.includes('style.css')
    && !afterDel.files.includes('style.css') && !afterDel.rows.includes('style.css') && afterDel.undoDisabled === false
    && afterUndo.includes('style.css')
    && !afterRedo.includes('style.css')
    && afterRedo.includes('app.js'),
    JSON.stringify({ beforeDel, afterDel, afterUndo, afterRedo }));

  // ── ⑫ 剪切 + 进子目录 + 粘贴：文件真的搬过去（moveSitePath）──────────────────
  await win.locator('.sitex-row.is-file', { hasText: 'app.js' }).first().click();
  await sleep(200);
  await win.locator('.sitex-op', { hasText: '剪切' }).click();
  await sleep(300);
  await win.locator('.sitex-row.is-dir .sitex-fname', { hasText: 'styles' }).first().dblclick();
  await sleep(400);
  const pasteEnabled = await win.evaluate(() => {
    const b = [...document.querySelectorAll('.sitex-op')].find((x) => (x.textContent || '').trim() === '粘贴');
    return b ? !b.disabled : null;
  });
  await win.locator('.sitex-op', { hasText: '粘贴' }).click();
  await sleep(500);
  const afterPaste = await win.evaluate(() => ({
    files: (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path),
    segs: [...document.querySelectorAll('.sitex-addr-part')].map((x) => (x.textContent || '').trim()),
    rows: [...document.querySelectorAll('.sitex-row .sitex-fname')].map((x) => (x.textContent || '').trim())
  }));
  await win.locator('.sitex-tb', { hasText: '返回上级' }).click();
  await sleep(400);
  const rootAfterPaste = await win.evaluate(() => [...document.querySelectorAll('.sitex-row .sitex-fname')].map((x) => (x.textContent || '').trim()));
  check('剪切 + 进子目录 + 粘贴 → 文件从根目录搬到 styles/ 下（moveSitePath 生效）',
    pasteEnabled === true
    && afterPaste.files.includes('styles/app.js') && !afterPaste.files.includes('app.js')
    && afterPaste.rows.includes('app.js') && rootAfterPaste.includes('app.js') === false,
    JSON.stringify({ pasteEnabled, afterPaste, rootAfterPaste }));

  // ── ⑬ 单击 html 行 → 右侧 iframe 预览（srcdoc 非空、空状态消失）──────────────
  await win.locator('.sitex-row.is-page', { hasText: 'index.html' }).first().click();
  await sleep(800);
  const preview = await win.evaluate(() => {
    const f = document.querySelector('.sitex-frame');
    return {
      hasFrame: Boolean(f),
      srcdocLen: (f?.getAttribute('srcdoc') || '').length,
      emptyState: Boolean(document.querySelector('.sitex-pv-empty')),
      title: (document.querySelector('.sitex-pv-title')?.textContent || '').trim(),
      path: (document.querySelector('.sitex-pv-path')?.textContent || '').trim(),
      previewingRow: Boolean(document.querySelector('.sitex-row.is-previewing'))
    };
  });
  check('单击 .html 行就在右侧预览：.sitex-frame 的 srcdoc 非空、空状态消失',
    preview.hasFrame && preview.srcdocLen > 100 && preview.emptyState === false
    && preview.path === 'index.html' && preview.previewingRow === true,
    JSON.stringify(preview));

  /**
   * ⑬b v0.4.8 真机反馈：「好像只能预览第一个页面，别的页面无法预览」。
   * 根因是预览用了 `sceneAtPage()` —— 目标正好是**当前活动页**时它返回 null。
   * 这里两页都要能预览：活动页 + 非活动页。
   */
  const previewOf = async (name) => {
    await win.locator('.sitex-row.is-page', { hasText: name }).first().click();
    await sleep(700);
    return win.evaluate(() => ({
      len: (document.querySelector('.sitex-frame')?.getAttribute('srcdoc') || '').length,
      path: (document.querySelector('.sitex-pv-path')?.textContent || '').trim(),
      title: (document.querySelector('.sitex-pv-title')?.textContent || '').trim()
    }));
  };
  const activePageName = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const p = (st.scene.pages || []).find((x) => x.id === st.scene.activePageId);
    return p?.path || '';
  });
  const pvActive = await previewOf(activePageName);
  const otherName = activePageName === 'index.html' ? 'about.html' : 'index.html';
  const pvOther = await previewOf(otherName);
  check('每一页都能预览（活动页 + 非活动页都能出 iframe，不会有一页空白）',
    pvActive.len > 100 && pvOther.len > 100 && pvActive.path === activePageName && pvOther.path === otherName,
    JSON.stringify({ activePageName, pvActive, pvOther }));

  // ── ⑭ 键盘隔离：站点页开着的 Ctrl+A / Delete 不碰画布 ────────────────────────
  //    先确保画布上确实"有东西被选中"——不然"没被删"这件事可能只是因为本来就没选中，
  //    断言会变成空跑（本批实测：前面那几次 restorePages 撤销/还原会把选区清空）。
  const isoBefore = await win.evaluate(() => {
    const store = window.__sceneStore;
    const root = store.getState().scene.root;
    const target = root.children[0]?.id;
    if (target) store.getState().selectElement(target);
    return {
      sel: store.getState().scene.selectedIds,
      kids: root.children.length,
      files: (store.getState().scene.site?.files || []).map((f) => f.path)
    };
  });
  await win.keyboard.press('Control+a');
  await sleep(350);
  const isoCtrlA = await win.evaluate(() => ({
    activeInCanvas: Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest('.canvas')),
    sel: window.__sceneStore.getState().scene.selectedIds,
    siteSel: document.querySelectorAll('.sitex-row.is-sel').length
  }));
  check('站点页里 Ctrl+A 只选文件行：焦点不在 .canvas 内、画布选区数量不变',
    isoCtrlA.activeInCanvas === false && isoCtrlA.siteSel > 0
    && JSON.stringify(isoCtrlA.sel) === JSON.stringify(isoBefore.sel) && isoCtrlA.sel.length === 1,
    JSON.stringify({ isoBefore, isoCtrlA }));

  await win.locator('.sitex-row.is-dir', { hasText: '新建文件夹' }).first().click();
  await sleep(250);
  await win.keyboard.press('Delete');
  await sleep(500);
  const isoDel = await win.evaluate(() => ({
    files: (window.__sceneStore.getState().scene.site?.files || []).map((f) => f.path),
    sel: window.__sceneStore.getState().scene.selectedIds,
    kids: window.__sceneStore.getState().scene.root.children.length,
    canvasEls: document.querySelectorAll('.canvas [data-bc-id]').length
  }));
  check('站点页里按 Delete 只删选中的文件夹，画布元素一个不少（两个编辑器不互通）',
    !isoDel.files.includes('新建文件夹') && isoDel.kids === isoBefore.kids
    && isoDel.canvasEls === isoBefore.kids
    && JSON.stringify(isoDel.sel) === JSON.stringify(isoBefore.sel),
    JSON.stringify({ isoDel, isoBefore }));
  await win.keyboard.press('Control+z');
  await sleep(400);

  // ── ⑮ 拖动表头 grip → scene.site.cols[0] 变大（所有目录共用）─────────────────
  const colsBefore = await win.evaluate(() => (window.__sceneStore.getState().scene.site || {}).cols);
  const grip = await win.evaluate(() => {
    const g = document.querySelector('.sitex-head .sitex-th-grip');
    const r = g.getBoundingClientRect();
    // ⚠ 只点左边缘：右侧 3px 被下一列表头盖着（见文件头注释）
    return { x: r.x + 1, y: r.y + r.height / 2 };
  });
  await win.mouse.move(grip.x, grip.y);
  await win.mouse.down();
  await win.mouse.move(grip.x + 40, grip.y, { steps: 5 });
  await win.mouse.move(grip.x + 80, grip.y, { steps: 5 });
  await win.mouse.up();
  await sleep(500);
  const colsAfter = await win.evaluate(() => (window.__sceneStore.getState().scene.site || {}).cols);
  check('拖表头第一列右边缘后 scene.site.cols[0] 变大（列宽写进工程）',
    Array.isArray(colsAfter) && colsAfter[0] > (colsBefore?.[0] ?? 260) + 40
    && colsAfter[1] === colsBefore?.[1] && colsAfter[2] === colsBefore?.[2],
    JSON.stringify({ colsBefore, colsAfter }));

  // ── ⑯ 大小单位切到 KB/MB/GB → scene.site.sizeUnit === 'dec' ─────────────────
  const unitBefore = await win.evaluate(() => ({
    unit: (window.__sceneStore.getState().scene.site || {}).sizeUnit,
    btn: (document.querySelector('.sitex-unit .sitex-op')?.textContent || '').trim()
  }));
  await win.locator('.sitex-unit .sitex-op').click();
  await sleep(300);
  const unitMenu = await win.evaluate(() => [...document.querySelectorAll('.sitex-menu.is-right button')].map((b) => (b.textContent || '').trim()));
  await win.locator('.sitex-menu.is-right button', { hasText: 'KB / MB / GB' }).click();
  await sleep(400);
  const unitAfter = await win.evaluate(() => ({
    unit: (window.__sceneStore.getState().scene.site || {}).sizeUnit,
    btn: (document.querySelector('.sitex-unit .sitex-op')?.textContent || '').trim(),
    sizes: [...document.querySelectorAll('.sitex-row .sitex-cell.is-num')].map((x) => (x.textContent || '').trim())
  }));
  check('大小单位切到 KB/MB/GB 后 scene.site.sizeUnit === \'dec\'、按钮文案跟着变',
    unitBefore.btn.includes('KiB') && unitMenu.length === 2
    && unitAfter.unit === 'dec' && unitAfter.btn.includes('KB/MB/GB')
    && unitAfter.sizes.every((s) => !/iB/.test(s)),
    JSON.stringify({ unitBefore, unitMenu, unitAfter }));

  // ── ⑰ 代办菜单：三项目录只读文本，JavaScript / CSS 是 select ─────────────────
  const todo = await win.evaluate(() => ({
    locked: [...document.querySelectorAll('.sitex-dir-locked')].map((x) => (x.textContent || '').trim()),
    selects: [...document.querySelectorAll('select.sitex-dir-select')].map((s) => ({
      value: s.value,
      options: [...s.options].map((o) => o.value)
    })),
    labels: [...document.querySelectorAll('.sitex-dir-row .sitex-dir-label')].map((x) => (x.textContent || '').trim()),
    freeSwitch: Boolean(document.querySelector('.sitex-switch input'))
  }));
  check('代办菜单：图片/音频/视频是只读文本，JavaScript / CSS 是可选择的 select',
    JSON.stringify(todo.locked) === JSON.stringify(['assets/images', 'assets/audio', 'assets/video'])
    && todo.selects.length === 2
    && todo.selects[0].value === 'assets/js' && todo.selects[0].options.includes('src/js')
    && todo.selects[1].value === 'assets/css' && todo.selects[1].options.includes('src/css')
    && todo.freeSwitch === true,
    JSON.stringify(todo));

  // ── ⑱ 关掉站点页 → 属性面板「页面」→ title / desc / icon 写进 scene.pages[i] ──
  await win.locator('.sitex-back').click();
  await win.waitForSelector('.sitex', { state: 'detached', timeout: 8000 });
  await sleep(400);
  const closed = await win.evaluate(() => !document.querySelector('.sitex'));
  await win.locator('.inspector-tab', { hasText: '页面' }).click();
  await sleep(700);
  const activePageId = await win.evaluate(() => window.__sceneStore.getState().scene.activePageId);
  const titleIn = win.locator('.inspector .bc-pinfo-body input.bc-pinfo-input').first();
  await titleIn.fill('探针标题');
  await sleep(250);
  await win.locator('.inspector .bc-pinfo-desc').fill('探针描述');
  await sleep(250);
  const iconIn = win.locator('.inspector .bc-pinfo-icon-url input');
  await iconIn.fill('https://example.com/fav.png');
  await iconIn.press('Enter');
  await sleep(500);
  const pinfo = await win.evaluate((pid) => {
    const p = (window.__sceneStore.getState().scene.pages || []).find((x) => x.id === pid);
    return { id: pid, title: p?.title, desc: p?.desc, icon: p?.icon };
  }, activePageId);
  check('页面信息卡片：title / desc / icon 三项写进 scene.pages[i]',
    closed === true && Boolean(activePageId)
    && pinfo.title === '探针标题' && pinfo.desc === '探针描述' && pinfo.icon === 'https://example.com/fav.png',
    JSON.stringify({ closed, pinfo }));

  // ── ⑲ 全程零 pageerror ─────────────────────────────────────────────────────
  check('全程零页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 全屏网站结构页（sitex）：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
