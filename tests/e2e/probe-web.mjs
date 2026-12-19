import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.6 · Web 版验收（R6-12 / R6-13 / R6-14）
//
// 目标：证明同一份渲染层在**真实浏览器**里能跑起来，而且不是"空白页面"。
// 用的是构建产物 dist-web/index.html（单文件，2MB 上下），通过 file:// 打开 ——
// 那是最苛刻的场景（没有服务器、没有 preload、IndexedDB 在部分浏览器里受限）。
//
// 验证的四层：
//   ① 单文件产物存在，且**没有外部请求**（CSS/JS 全内联）；
//   ② 浏览器宿主装上来了（data-bc-host="browser"，window.bc 由 adapter 提供）；
//   ③ 核心链路可用：新建工程 → 加元素 → 改样式 → 导出（下载）
//   ④ 做不到的能力给出明确提示，而不是"点了没反应"
//
// 用法：node tests/e2e/probe-web.mjs
import { createRequire } from 'module';
import { createHash } from 'crypto';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { existsSync, statSync, readFileSync, writeFileSync } from 'fs';
import { zipCreate, zipEntriesMeta, zipReadEntry } from '../../src/main/zip.ts';

const require = createRequire(import.meta.url);

const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

const SINGLE = resolve(ROOT, 'dist-web/index.html');

/**
 * 打开"真实浏览器"跑 Web 版。
 *
 * 为什么不用 Playwright 的 chromium：本机没装它的浏览器包（`playwright install` 要下载
 * 130MB+）。但 Electron 自带一份完整的 Chromium —— 用 `_electron` 起一个纯壳窗口、
 * **不加载 preload**，加载的正是构建出来的 dist-web/index.html，
 * 那就是货真价实的"没有 preload 的浏览器环境"。
 *
 * 三个关键点缺一不可：
 *   · `contextIsolation: false` + 无 preload → window.bc 不存在，走的是浏览器适配层；
 *   · 显式删除环境里的 ELECTRON_RUN_AS_NODE（否则 electron 退化成纯 Node，起不来）；
 *   · file:// 加载单文件 HTML → 最苛刻的场景（无服务器 / 无 IndexedDB 特权的部分，
 *     Chromium 里 IndexedDB 在 file:// 下仍可用，正好能验证"双击即用"）。
 */
async function launchBrowserShell() {
  const { _electron: electron } = require('playwright');
  const electronPath = require('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // 一个最小的壳：只有 webPreferences，没有 preload
  const app = await electron.launch({
    args: [resolve(ROOT, 'tests/e2e/web-shell.cjs'), SINGLE.replace(/\\/g, '/')],
    cwd: ROOT,
    executablePath: electronPath,
    env
  });
  const page = await app.firstWindow();
  return { app, page };
}

async function main() {
  // ── ① 产物本身 ────────────────────────────────────────────────────
  if (!existsSync(SINGLE)) {
    console.log('FAIL  找不到 dist-web/index.html —— 先跑 `pnpm build:web`');
    process.exit(1);
  }
  const bytes = statSync(SINGLE).size;
  const html = readFileSync(SINGLE, 'utf-8');
  check('单文件产物存在', bytes > 500 * 1024, `${(bytes / 1024 / 1024).toFixed(2)} MB`);
  check('产物是**单个** html（没有外链 script/link）',
    !/<script[^>]+src=/.test(html) && !/<link[^>]+rel=["']stylesheet/.test(html),
    `script-src=${(html.match(/<script[^>]+src=/g) || []).length} link=${(html.match(/<link[^>]+stylesheet/g) || []).length}`);
  check('用相对路径（file:// 下也能找到资源）', !/src="\//.test(html), '');
  check('CSS 已内联（有 <style> 且有内容）',
    /<style[^>]*>[\s\S]{1000,}/.test(html), '');

  // ── ②③④ 真实浏览器里跑 ───────────────────────────────────────────
  const { app, page } = await launchBrowserShell();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  const external = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('file://') && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u);
  });

  // 壳窗口自己会 loadFile(SINGLE)，这里只等首屏渲染
  // 浏览器宿主会比 Electron 慢一点（IndexedDB 首次打开）
  await page.waitForSelector('.empty-home, .app', { timeout: 30000 });
  await sleep(1800);

  check('页面真的渲染出来了（不是白屏）',
    await page.locator('.app').count() > 0, '');
  // v0.4.7 第 16 批：网页版**故意**外链两样东西 —— 字体（jsDelivr @fontsource）与三份文档
  // （jsDelivr gh）。除此之外不该有任何外部请求（其余资源全部内联进单文件）。
  const allowedExternal = /^https:\/\/cdn\.jsdelivr\.net\/(npm\/@fontsource\/|gh\/DrZhaology\/BlockCanvas@)/;
  const unexpected = external.filter((u) => !allowedExternal.test(u));
  check('除了字体与文档的 CDN 外链，没有别的外部请求（其余全部内联）',
    unexpected.length === 0, unexpected.slice(0, 3).join(', ') || `font/doc=${external.length} 条`);

  const host = await page.evaluate(() => ({
    attr: document.documentElement.getAttribute('data-bc-host'),
    hasBc: typeof window.bc === 'object' && window.bc !== null,
    hasGetSession: typeof window.bc?.getSession === 'function',
    hasExport: typeof window.bc?.exportHTML === 'function',
    version: null
  }));
  check('浏览器宿主标记已挂上（data-bc-host="browser"）', host.attr === 'browser', String(host.attr));
  check('window.bc 由适配层提供（不是 undefined）', host.hasBc === true, String(host.hasBc));
  check('核心方法存在（getSession / exportHTML）',
    host.hasGetSession && host.hasExport, `getSession=${host.hasGetSession} export=${host.hasExport}`);

  const ver = await page.evaluate(() => window.bc.getLocalVersion());
  check('版本号从构建期注入（浏览器里没有 package.json）',
    /^\d+\.\d+/.test(String(ver)), String(ver));

  // ── ③ 核心链路：新建工程 → 加元素 → 改样式 ────────────────────────
  const newBtn = page.locator('.eh-btn', { hasText: '新建项目' });
  if (await newBtn.count()) {
    await newBtn.first().click();
    await sleep(1500);
  }
  const editorUp = await page.evaluate(() =>
    !!document.querySelector('.project-tab-bar') || !!document.querySelector('.toolbar'));
  check('能进入编辑器（新建工程成功）', editorUp, String(editorUp));

  const added = await page.evaluate(() => {
    const st = window.__sceneStore?.getState?.();
    if (!st) return { ok: false, reason: '没有 __sceneStore' };
    st.addElement('div');
    const s2 = window.__sceneStore.getState();
    const kids = s2.scene.root.children || [];
    const f = kids[kids.length - 1];
    if (!f) return { ok: false, reason: '没插进去' };
    s2.updateStyle(f.id, { height: '80px', width: '100%', backgroundColor: '#bfdbfe' });
    const after = (window.__sceneStore.getState().scene.root.children || [])[0];
    return { ok: true, id: f.id, style: after?.style ?? {} };
  });
  check('能在浏览器里插入元素并改样式',
    added.ok === true && added.style.backgroundColor === '#bfdbfe',
    added.ok ? `id=${String(added.id).slice(0, 8)} bg=${added.style.backgroundColor}` : added.reason);

  // ── ② 存储：工程能存进 IndexedDB 并读回来 ─────────────────────────
  const roundTrip = await page.evaluate(async () => {
    const st = window.__sceneStore.getState();
    const saved = await window.bc.saveProject({ name: '网页版探针工程', scene: st.scene });
    if (!saved?.ok) return { ok: false, step: 'save', saved };
    const list = await window.bc.listProjects();
    const found = (list || []).find((p) => p.name === '网页版探针工程');
    if (!found) return { ok: false, step: 'list', count: (list || []).length };
    const opened = await window.bc.openProjectFile(found.fileName);
    if (!opened?.ok) return { ok: false, step: 'open', opened };
    const kids = opened.project?.scene?.root?.children || [];
    return { ok: true, count: (list || []).length, elements: kids.length, fileName: found.fileName };
  });
  check('工程能存进 IndexedDB 并读回来（浏览器版的"文件系统"）',
    roundTrip.ok === true && roundTrip.elements >= 1,
    roundTrip.ok ? `${roundTrip.fileName} · ${roundTrip.elements} 个元素` : `${roundTrip.step}: ${JSON.stringify(roundTrip).slice(0, 80)}`);

  // ── ② 导出：浏览器里是"下载" ───────────────────────────────────────
  // 走**应用自己的导出路径**（工具栏「导出 HTML」按钮），而不是探针自己拼 HTML ——
  // 后者会绕过真正的链接（exporter → bc.exportHTML），测不出问题。
  // 壳里拦了 will-download（见 web-shell.cjs），记录落在 global.__bcDownloads。
  const exportBtn = page.locator('.toolbar button', { hasText: '导出 HTML' });
  const hasExportBtn = await exportBtn.count() > 0;
  if (hasExportBtn) {
    await exportBtn.first().click();
    await sleep(2500);
    // 可能有"导出前体检"向导，直接放行
    const goOn = page.locator('button', { hasText: /继续|跳过|直接导出/ });
    if (await goOn.count()) { await goOn.first().click(); await sleep(2000); }
  }
  const downloads = await app.evaluate(() => global.__bcDownloads ?? []);
  check('点「导出 HTML」在浏览器里触发文件下载（不是静默失败）',
    hasExportBtn && downloads.length >= 1,
    `按钮=${hasExportBtn} 下载=${downloads.map((d) => d.name).join(',') || '(没触发)'}`);

  if (downloads.length) {
    const done = downloads[downloads.length - 1];
    const exists = existsSync(done.path);
    const size = exists ? statSync(done.path).size : 0;
    /**
     * 断言"真的落盘且内容对"，但**不假定是 .html 还是 .zip**：
     * 浏览器版把"导出网站"也实现成下载（zip 里含 index.html），
     * 这符合网页版的存储现实（拿不到目录写权限）。两种都算通过 ——
     * 关键是"文件存在、有内容、里面确实是刚做的那一页"。
     */
    const isZip = /\.zip$/i.test(done.name);
    check('下载的文件真的落到磁盘且非空',
      exists && size > (isZip ? 400 : 1024), `${done.name} ${size}B state=${done.state}`);
    if (exists) {
      if (isZip) {
        const buf = readFileSync(done.path);
        check('下载的 zip 里含 index.html（网页版"导出网站"的正确形态）',
          buf.includes(Buffer.from('index.html')), `${size}B`);
      } else {
        const written = readFileSync(done.path, 'utf-8');
        check('下载的 HTML 内容正确（有 doctype + 我们刚插入的样式）',
          /<!doctype html/i.test(written) && /bfdbfe/i.test(written),
          `${written.length} 字符`);
      }
    }
  }

  // ── ④ 做不到的能力：明确说"不可用"，不能静默失败 ──────────────────
  // 上一段的「导出 HTML」成功后应用会弹一个 DOM 确认框（新 ConfirmHost 的 .bc-confirm），
  // 它会盖住后面的 page.click —— 先按掉。注意这是 DOM 弹窗，不是原生 dialog。
  await page.evaluate(() => { document.querySelector('.bc-confirm-btn')?.click(); });
  await sleep(300);
  const unavailableProbe = await page.evaluate(async () => {
    const out = {};
    try {
      const r = await window.bc.applyUpdate('https://example.com/x.zip', 'x.zip', '1.0.0', 'v1.0.0');
      out.update = { ok: r?.ok, unavailable: r?.unavailable === true, error: r?.error ?? '' };
    } catch (e) { out.update = { threw: String(e) }; }
    try {
      const r = await window.bc.openExtensionsDir();
      out.extDir = { ok: r?.ok, unavailable: r?.unavailable === true };
    } catch (e) { out.extDir = { threw: String(e) }; }
    try {
      const r = await window.bc.setAcceptanceSize('android');
      out.accept = { ok: r?.ok, unavailable: r?.unavailable === true };
    } catch (e) { out.accept = { threw: String(e) }; }
    return out;
  });
  check('自动更新在网页版明确返回"不可用"',
    unavailableProbe.update?.ok === false && unavailableProbe.update?.unavailable === true,
    JSON.stringify(unavailableProbe.update));
  check('打开扩展目录明确返回"不可用"',
    unavailableProbe.extDir?.ok === false && unavailableProbe.extDir?.unavailable === true,
    JSON.stringify(unavailableProbe.extDir));
  check('改窗口尺寸明确返回"不可用"（浏览器管不了窗口）',
    unavailableProbe.accept?.ok === false && unavailableProbe.accept?.unavailable === true,
    JSON.stringify(unavailableProbe.accept));

  // ── ⑧ 网页版素材持久化（v0.4.7 第 8 批）────────────────────────────────
  //
  // 用户原话：「浏览器版本能设置动态壁纸（背景模式视频），但导入之后不行了」。
  // 两个根因：
  //   ① pick 以前返回 blob: URL 并被直接写进场景 —— 页面一刷新/对象被回收就废，
  //      导出的备份里也没有它；
  //   ② 导入 .bcproj 时容器里的 assets/ 被丢掉 —— 场景里的 bc-img://asset/... 全部死链。
  // 这一组把「选图 → 场景引用 → 画布解析 → 导出带素材 → 导入还原 → 去重」整条链钉住。
  const dismissConfirm = async () => {
    await page.evaluate(() => { document.querySelector('.bc-confirm-btn')?.click(); });
    await sleep(250);
  };

  // 1x1 的合法 PNG（够 <img> 解码出 naturalWidth，断言"画布真的显示出来了"）
  const pngBuf = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  /** 走真实入口选图：pickImageSrc 自己会点 <input type=file>，用 filechooser 接管 */
  const pickProbePng = async () => {
    const chooserP = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    const resP = page.evaluate(() => window.bc.pickImageSrc());
    const chooser = await chooserP;
    if (chooser) await chooser.setFiles({ name: 'probe-pick.png', mimeType: 'image/png', buffer: pngBuf });
    return await resP;
  };

  const picked1 = await pickProbePng();
  const assetRef1 = String(picked1?.path ?? '');
  const assetName1 = assetRef1.replace('bc-img://asset/', '');
  check('网页版选图返回容器内引用（bc-img://asset/<sha1>.<ext>），不再是 blob:',
    picked1?.ok === true && /^bc-img:\/\/asset\/[0-9a-f]{16}\.png$/.test(assetRef1),
    assetRef1 || JSON.stringify(picked1));

  // 按 ImgPickerRow 的真实写法（updateAttr src）把引用写进场景
  const imgInsert = await page.evaluate((ref) => {
    const st = window.__sceneStore;
    if (!st) return { ok: false, reason: '没有 __sceneStore' };
    st.getState().addElement('img');
    const kids = st.getState().scene.root.children || [];
    const el = kids[kids.length - 1];
    if (!el) return { ok: false, reason: '没插进去' };
    st.getState().updateAttr(el.id, 'src', ref);
    return { ok: true, id: el.id };
  }, assetRef1);
  await sleep(1000);

  const insertedScene = imgInsert.ok ? await page.evaluate((id) => {
    const st = window.__sceneStore.getState();
    const walk = (n) => {
      if (!n) return null;
      if (n.id === id) return n;
      for (const c of n.children || []) { const hit = walk(c); if (hit) return hit; }
      return null;
    };
    const node = walk(st.scene.root);
    return {
      src: String(node?.attrs?.src ?? ''),
      sceneHasBlob: /blob:/.test(JSON.stringify(st.scene))
    };
  }, imgInsert.id) : { src: '', sceneHasBlob: false };
  check('插入图片后场景里存的是容器内引用（不是会过期的 blob:）',
    imgInsert.ok === true && insertedScene.src === assetRef1 && insertedScene.sceneHasBlob === false,
    `src=${insertedScene.src.slice(0, 48)} blob=${insertedScene.sceneHasBlob}`);

  const imgRender = imgInsert.ok ? await page.evaluate((id) => {
    const el = document.querySelector(`.canvas [data-bc-id="${CSS.escape(id)}"]`);
    return { src: el?.getAttribute('src') ?? '', natural: el?.naturalWidth ?? 0 };
  }, imgInsert.id) : { src: '', natural: 0 };
  check('画布把容器内引用解析成浏览器能加载的地址（画出来的 img 是 objectURL）',
    /^blob:/.test(imgRender.src) && imgRender.natural > 0,
    `src=${imgRender.src.slice(0, 24)} natural=${imgRender.natural}`);

  // 元素背景图（走自动类规则 → 画布注入的 <style>，最容易被忽略的一条链路）
  const bgProbe = await page.evaluate(([id, ref]) => {
    const st = window.__sceneStore.getState();
    st.updateAttr(id, 'className', 'probe-bg');
    st.updateStyle(id, { backgroundImage: `url("${ref}")`, width: '120px', height: '60px' });
    return true;
  }, [added.id, assetRef1]);
  await sleep(1000);
  const bgComputed = await page.evaluate((id) => {
    const el = document.querySelector(`.canvas [data-bc-id="${CSS.escape(id)}"]`);
    return el ? getComputedStyle(el).backgroundImage : '';
  }, added.id);
  check('元素背景图（background-image）里的容器内引用也能解析',
    bgProbe === true && /url\(["']?blob:/.test(bgComputed), bgComputed.slice(0, 64));

  // 同一份素材再选一次：内容哈希同名 → 素材库里只该有一条记录
  const picked2 = await pickProbePng();
  const dedupe = await page.evaluate(async (name) => {
    const list = await window.bc.listAssets();
    return { count: list.filter((a) => a.name === name).length, total: list.length };
  }, assetName1);
  check('同一份素材导入两次不会产生第二条记录（内容哈希天然去重）',
    picked2?.path === assetRef1 && dedupe.count === 1,
    `path=${String(picked2?.path).slice(0, 40)} count=${dedupe.count}/${dedupe.total}`);

  // 导出网站：zip 里必须带 assets/<name>，且 HTML 里的引用改写成相对路径
  const dlBeforeSite = (await app.evaluate(() => global.__bcDownloads ?? [])).length;
  await page.locator('.toolbar button', { hasText: '导出 HTML' }).first().click();
  await sleep(2500);
  const siteWizard = page.locator('button', { hasText: /继续|跳过|直接导出/ });
  if (await siteWizard.count()) { await siteWizard.first().click(); await sleep(2000); }
  await dismissConfirm();
  const siteDownloads = (await app.evaluate(() => global.__bcDownloads ?? [])).slice(dlBeforeSite);
  const siteZip = siteDownloads.filter((d) => /\.zip$/i.test(d.name)).pop() ?? null;
  let siteNames = [];
  let siteHtml = '';
  if (siteZip) {
    const buf = readFileSync(siteZip.path);
    siteNames = zipEntriesMeta(buf).map((m) => m.name);
    siteHtml = zipReadEntry(buf, 'index.html')?.toString('utf8') ?? '';
  }
  check('导出网站的 zip 里带 assets/ 条目（素材随站点一起走）',
    Boolean(siteZip) && siteNames.includes(`assets/${assetName1}`),
    siteNames.filter((n) => n.startsWith('assets/')).join(',') || '(没有 assets/)');
  check('导出的 index.html 把 bc-img://asset/... 改写成 assets/<name>',
    siteHtml.includes(`assets/${assetName1}`) && !siteHtml.includes(`bc-img://asset/${assetName1}`),
    siteHtml.includes(`assets/${assetName1}`) ? 'ok' : 'index.html 里没找到相对引用');

  // 导入一个自带 assets 的 .bcproj：容器里的素材要进素材库（以前这里直接丢掉）
  const importedBuf = Buffer.concat([pngBuf, Buffer.from([0])]); // 换一份字节 → 换个哈希
  const importedName = createHash('sha1').update(importedBuf).digest('hex').slice(0, 16) + '.png';
  const importedScene = {
    root: {
      id: 'root', type: 'div', attrs: {}, style: {}, children: [
        { id: 'im-probe', type: 'img', attrs: { src: `bc-img://asset/${importedName}` }, style: {}, children: [] }
      ]
    },
    selectedId: null,
    selectedIds: []
  };
  const projZip = zipCreate([
    {
      name: 'manifest.json',
      data: Buffer.from(JSON.stringify({
        format: 'BlockCanvas-Project', schemaVersion: 2, name: '素材导入探针',
        sections: { scene: 'scene.json' },
        assets: [{ path: `assets/${importedName}`, name: 'imported.png', bytes: importedBuf.length }]
      }), 'utf8')
    },
    { name: 'scene.json', data: Buffer.from(JSON.stringify(importedScene), 'utf8') },
    { name: `assets/${importedName}`, data: importedBuf }
  ]);
  const projPath = join(tmpdir(), 'bc-probe-with-assets.bcproj');
  writeFileSync(projPath, projZip);

  const projChooserP = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
  const projOpenP = page.evaluate(() => window.bc.openProjectFile());
  const projChooser = await projChooserP;
  if (projChooser) await projChooser.setFiles(projPath);
  const openedProj = await projOpenP;
  await sleep(800);
  const importedStore = await page.evaluate(async (name) => {
    const list = await window.bc.listAssets();
    return { has: list.some((a) => a.name === name), total: list.length };
  }, importedName);
  check('导入 .bcproj 时容器里的 assets/ 会解进素材库（不再被丢掉）',
    openedProj?.ok === true && importedStore.has,
    `ok=${openedProj?.ok} has=${importedStore.has} 库内 ${importedStore.total} 条`);

  // ── ⑥ 网页版外壳（v0.4.7 第 5 批）：菜单条 + 版本标识 + 设置入口 ────────
  //
  // 用户原话：「网页版保留 Electron 应用上方的 文件 编辑 视图 等按钮，
  //            现在全部删除了，设置都进不去。」
  // 这一组断言的目标很朴素：**能从网页版进设置**，且版本号看得见。
  const bar = await page.evaluate(() => {
    const b = document.querySelector('.bc-titlebar');
    if (!b) return null;
    return {
      menus: [...b.querySelectorAll('.bc-titlebar-menu-btn')].map((x) => (x.textContent || '').trim()),
      ver: document.title
    };
  });
  check('网页版顶部有菜单条（文件/编辑/视图/帮助/设置五组）',
    !!bar && ['文件', '编辑', '视图', '帮助', '设置'].every((m) => bar.menus.includes(m)),
    bar ? bar.menus.join('/') : '(没有 .bc-titlebar 菜单)');
  check('网页版在浏览器标签标题里标了具体版本（像 zip 一样）', !!bar && /v\d+\.\d+\.\d+/.test(bar.ver), bar?.ver || '');
  check('网页版顶部只有一条栏（第 6 批删掉了重复的 .web-menubar）',
    await page.evaluate(() => document.querySelectorAll('.web-menubar').length) === 0, '没有多余的菜单条');

  // 点「设置」→ 菜单弹出 → 点「偏好设置…」→ 真的进了设置页
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.bc-titlebar-menu-btn')].find((b) => (b.textContent || '').trim() === '设置');
    btn?.click();
  });
  await sleep(300);
  const popOpen = await page.evaluate(() => !!document.querySelector('.web-menu-pop'));
  await page.evaluate(() => {
    const it = [...document.querySelectorAll('.web-menu-pop .web-menu-item')]
      .find((x) => (x.textContent || '').includes('偏好设置'));
    it?.click();
  });
  await sleep(900);
  const inSettings = await page.evaluate(() => ({
    page: !!document.querySelector('.fluent-settings-page'),
    navs: [...document.querySelectorAll('.fluent-nav-title')].map((n) => (n.textContent || '').trim())
  }));
  check('网页版能从菜单进设置页（不再"设置都进不去"）',
    popOpen && inSettings.page, `pop=${popOpen} page=${inSettings.page}`);

  // 网页版独有的一节：网页版数据
  await page.evaluate(() => {
    const nav = [...document.querySelectorAll('.fluent-nav-item')]
      .find((n) => (n.textContent || '').includes('网页版数据'));
    nav?.click();
  });
  await sleep(600);
  const webData = await page.evaluate(() => ({
    opened: !!document.querySelector('.fluent-settings-page'),
    stats: [...document.querySelectorAll('.webdata-stat b')].map((b) => (b.textContent || '').trim()),
    text: (document.querySelector('.fluent-content')?.textContent || '').replace(/\s+/g, ''),
    buttons: [...document.querySelectorAll('.fluent-action-btn')].map((b) => (b.textContent || '').trim())
  }));
  check('设置里有网页版独有的「网页版数据」一节',
    webData.text.includes('IndexedDB') && webData.text.includes('会不会被误删'),
    `stats=${webData.stats.join('/')}`);
  check('「网页版数据」给出占用统计（工程 / 素材 / 已用 / 配额）',
    webData.stats.length >= 4, webData.stats.join(' | '));
  // 第 8 批把备份卡重排成「导出整站备份」一张卡 + 导入一张卡：
  // 导出按钮不再是 .fluent-action-btn，直接按 .backup-export-btn 判（文案也换了）。
  const backupActions = await page.evaluate(() => ({
    exportText: (document.querySelector('.backup-export-btn')?.textContent || '').trim(),
    hasClear: [...document.querySelectorAll('button')].some((b) => (b.textContent || '').includes('清空数据'))
  }));
  check('备份提供「导出整站备份」与清空数据两个动作',
    backupActions.exportText.includes('导出整站备份') && backupActions.hasClear,
    `导出="${backupActions.exportText}" 清空=${backupActions.hasClear}`);

  // ── ⑦ 整站备份 .bcbak（v0.4.7 第 7 批）：网页版也导这个格式 ─────────────
  //
  // 用户原话：「网页端直接导出 json 我觉得不太好，能不能新开发一种格式，
  //            能导出整个 BlockCanvas 的配置……网页端和桌面端共用。」
  // 这里只验证网页版这一端：面板在、开关默认关、导出的真是 .bcbak（ZIP + manifest 先行），
  // 并且能把这个文件再导入回来（选文件 → 看到清单 → 执行 → 有结果）。
  const panel = await page.evaluate(() => ({
    hasExport: !!document.querySelector('.backup-export-btn'),
    // 第 13 批：导入 UI 在全局弹窗里，页面内只留入口卡
    hasImportEntry: !!document.querySelector('.backup-import-entry'),
    hasToggle: !!document.querySelector('.backup-snapshot-toggle'),
    toggleChecked: document.querySelector('.backup-snapshot-toggle')?.checked ?? null,
    text: (document.querySelector('.fluent-content')?.textContent || '').replace(/\s+/g, '')
  }));
  check('网页版备份面板是 .bcbak（不再叫"导出备份（.json）"）',
    panel.hasExport && panel.hasImportEntry && !panel.text.includes('导出备份（.json）'),
    `export=${panel.hasExport} entry=${panel.hasImportEntry}`);
  check('默认不带历史快照（开关默认关，用户拍板）',
    panel.hasToggle && panel.toggleChecked === false, String(panel.toggleChecked));

  // 开关状态要能记住（存在 localStorage，下次进设置还是你选的那个）
  const toggleMem = await page.evaluate(() => {
    const box = document.querySelector('.backup-snapshot-toggle');
    box?.click();
    return {
      checked: box?.checked ?? null,
      saved: localStorage.getItem('bc-backup-include-snapshots')
    };
  });
  check('「包含历史快照」开关状态会记住',
    toggleMem.checked === true && toggleMem.saved === '1', JSON.stringify(toggleMem));
  // 关回去，保持"默认"这条路径被测到
  await page.evaluate(() => {
    const box = document.querySelector('.backup-snapshot-toggle');
    if (box?.checked) box.click();
  });
  await sleep(200);

  const dlBefore = (await app.evaluate(() => global.__bcDownloads ?? [])).length;
  await page.click('.backup-export-btn');
  await sleep(2500);
  const allDownloads = await app.evaluate(() => global.__bcDownloads ?? []);
  const bak = allDownloads.slice(dlBefore).find((d) => /\.bcbak$/i.test(d.name));
  check('点「导出备份」下载的是 .bcbak',
    Boolean(bak), allDownloads.slice(dlBefore).map((d) => d.name).join(',') || '(没触发下载)');

  let bakPath = '';
  if (bak) {
    bakPath = bak.path;
    const buf = readFileSync(bakPath);
    const metas = zipEntriesMeta(buf);
    const names = metas.map((m) => m.name);
    check('导出的 .bcbak 是有效的 ZIP 容器', metas.length > 0, `${buf.length}B / ${metas.length} 条目`);
    check('.bcbak 里 manifest.json 是第一个条目', names[0] === 'manifest.json', names.slice(0, 3).join(','));
    const man = JSON.parse(zipReadEntry(buf, 'manifest.json').toString('utf8'));
    check('.bcbak 清单标记来源为网页版', man.createdBy?.host === 'web', JSON.stringify(man.createdBy));
    check('.bcbak 里带着工程（网页端是 .json，不带素材容器）',
      names.some((n) => n.startsWith('projects/') && n.endsWith('.json')),
      names.filter((n) => n.startsWith('projects/')).join(','));
    check('.bcbak 里带着界面偏好与应用配置',
      names.includes('config/preferences.json') && names.includes('config/app.json'), names.join(','));
    check('默认导出不带 snapshots/', !names.some((n) => n.startsWith('snapshots/')),
      names.filter((n) => n.startsWith('snapshots/')).join(','));
    check('清单里工程数与实际条目一致',
      man.counts?.projects === names.filter((n) => n.startsWith('projects/')).length,
      `${man.counts?.projects} vs ${names.filter((n) => n.startsWith('projects/')).length}`);
  }

  // 导入：第 13 批起导入流程在**全局弹窗**里 —— 先开弹窗，再点「选择备份文件」
  if (bakPath) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-backup-import')));
    await sleep(600);
    check('导入入口能打开全局弹窗（网页版同样走同一个组件）',
      await page.evaluate(() => Boolean(document.querySelector('.bcbak-dialog'))));
    const chooserP = page.waitForEvent('filechooser', { timeout: 6000 }).catch(() => null);
    await page.click('.backup-inspect-btn');
    const chooser = await chooserP;
    if (chooser) await chooser.setFiles(bakPath);
    await sleep(1200);

    const plan = await page.evaluate(() => {
      const el = document.querySelector('.backup-plan');
      if (!el) return null;
      return {
        text: (el.textContent || '').replace(/\s+/g, ''),
        modes: [...el.querySelectorAll('.backup-mode-btn')].map((b) => (b.textContent || '').trim()),
        active: (el.querySelector('.backup-mode-btn.is-active')?.textContent || '').trim(),
        hasImport: !!el.querySelector('.backup-import-btn')
      };
    });
    check('选完备份文件后先给清单（工程数 / 快照数 / 体积）',
      Boolean(plan) && plan.text.includes('个工程') && plan.text.includes('来自网页版'),
      plan ? plan.text.slice(0, 60) : '(没有 .backup-plan)');
    check('导入前能选三种冲突策略（覆盖 / 只补缺 / 并存）',
      Boolean(plan) && plan.modes.length === 3 && plan.hasImport,
      plan ? plan.modes.join('/') : '(没有策略按钮)');

    if (plan) {
      await page.click('.backup-import-btn');
      await sleep(500);
      // 应用自己的确认框（DOM，不是原生 dialog）
      const confirmed = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('.bc-confirm-btn')].find((b) => (b.textContent || '').includes('开始导入'));
        if (!btn) return false;
        btn.click();
        return true;
      });
      await sleep(2000);
      const resultText = await page.evaluate(() =>
        (document.querySelector('.backup-result')?.textContent || '').replace(/\s+/g, ''));
      check('导入执行完有结果块（说清楚导入了几个工程）',
        confirmed && resultText.includes('已导入'), `confirm=${confirmed} result=${resultText.slice(0, 60)}`);
    }
  } else {
    check('导入链路（没有导出文件可回灌）', false, '上一步没拿到 .bcbak');
  }

  // ── 手册：第 16 批起网页版**不再内联**三份文档（只走 jsDelivr）；拿不到就显示「无法查看」──
  // 放在所有设置页步骤**之后**：打开手册会离开设置页，放前面会把后面的断言带崩。
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('menu:help')));
  await sleep(3000);   // 留出 CDN 的超时窗口（本机 jsDelivr 常常超时 → 正好验失败态）
  const help = await page.evaluate(() => {
    const doc = document.querySelector('.help-doc');
    const fail = document.querySelector('.help-doc-fail');
    const txt = (doc?.textContent || '').replace(/\s+/g, '');
    return {
      opened: Boolean(doc),
      len: txt.length,
      head: txt.slice(0, 30),
      rendered: Boolean(doc?.querySelector('h1, h2')),
      failed: Boolean(fail),
      failTitle: (fail?.querySelector('.help-doc-fail-title')?.textContent || '').trim(),
      hasRetry: Boolean(fail?.querySelector('.help-doc-fail-retry'))
    };
  });
  check('网页版手册：拉到 CDN 正文，或给出「无法查看」卡片（不再回退内联版）',
    (help.opened && help.len > 800 && help.rendered)
      || (help.failed && help.failTitle.includes('打不开') && help.hasRetry),
    JSON.stringify(help));
  check('没有正文时页面不是空白（失败卡片 + 重试按钮都在）',
    help.opened || (help.failed && help.hasRetry),
    JSON.stringify({ opened: help.opened, failed: help.failed, retry: help.hasRetry }));

  // ── ⑤ 没有运行时错误 ──────────────────────────────────────────────
  const realErrs = errs.filter((e) => !/ResizeObserver|Script error/i.test(e));
  check('没有运行时 pageerror', realErrs.length === 0, realErrs.slice(0, 2).join(' | '));

  await page.screenshot({ path: resolve(ROOT, 'tests/e2e/shots-v046/web-version.png') }).catch(() => null);
  await app.close();

  console.log(`\n===== ${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
