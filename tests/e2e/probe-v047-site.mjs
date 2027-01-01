import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 18 批 → **第 20 批迁移版** · 「网站结构 + 导出到文件夹」契约
//
// 逐条对应原意（用户第 18 批口述）：
//   ① 「新增一个新的入口，而不是给每个多页面项目的标签页新增一些功能」→ 多页卡片栏里**一颗**
//      「网站结构」按钮；点开是统一面板。
//   ② 「做一个类似文件资源管理器的，可以设置各个页面放在具体文件夹的哪个结构」→ 每页可改
//      导出路径（写 `pages/about.html` 就进 pages 文件夹；列表里会出现 pages 目录）。
//   ③ 「设置完了这个结构后续用 a 标签来关联页面的话，相对位置不要错了」→ 导出时按结构重写
//      a 的 href：首页 → `pages/about.html`，子目录页引用素材 → `../assets/images/…`。
//   ④ 「素材库的文件也能控制放在哪个文件夹」→ 五类静态资源各归自己的目录
//      （图片 assets/images / 音频 assets/audio / 视频 assets/video 锁死；js / css 可选）。
//   ⑤ 「一个多页面项目可以绑定一个文件夹以后导出就直接覆盖，旧内容直接删除」→ 清单式清理：
//      第二次导出后，上一版写过、这一次没写的文件必须消失。
//
// ============================================================================
// 第 20 批改了什么 / 删了哪几条（一条都不静默丢）
// ----------------------------------------------------------------------------
// 「网站结构」从弹窗（`.bc-sitemap-*` / `SiteMapModal.tsx`）升级成**全屏文件管理器页**
// （`.sitex-*` / `components/site/SiteExplorer.tsx` + `SiteTodo.tsx`）。所以本文件整体迁到新 DOM：
//
//   · 保留并迁移（DOM 换了、意思没变）：
//       旧① 入口按钮                → 新① 不变（`.page-cards-site`，入口没动）
//       旧② 「统一面板里页面/素材都在」→ 新②③ 全屏页 + 列表里页面行/结构文件夹行
//       旧② 改路径 pages/about.html  → 新④ 双击 `.sitex-fname` 出 `.sitex-rename` + Enter
//       旧⑤ 素材目录可配            → 新⑤⑥ 代办菜单里的目录行（前三只读文本 + 两个 select）
//       旧旧⑨⑩⑪⑫ 导出产物            → 新⑦⑧⑨⑩⑪（同一批磁盘断言，口径更新成五类目录）
//       旧⑭ 清单                    → 新⑬
//       旧⑮ 第二次导出清旧文件      → 新⑭
//
//   · 删除（只对旧弹窗有意义 / 被这一轮的需求推翻，逐条说明理由）：
//       旧③ **面板进场动画**（`.bc-sitemap-row` 的 `bcSitemapRowIn` + `.bc-sitemap` 的
//            `bcMxDialogIn`）→ 删。第 20 批的全屏页**刻意零动画**（见 `62-v047-sitex.css`
//            末尾注释：全屏常驻，动画白吃 GPU），`.bc-sitemap` 这个节点已经不存在，
//            这条断言没有任何可测对象，留着只能永远红。
//       旧④ **结构体检**（两页撞同一路径 → `.bc-sitemap-problems` 报错 + 锁住导出按钮）→ 删。
//            新页面没有"结构体检"面板，导出按钮也不再被锁；路径冲突改由
//            `normalizeRelPath` 归一化 + 主进程写盘时逐页去重（第二个重名会变成 `xxx-2.html`）。
//            ⚠ 这是**行为变化**，产品侧不再有可见报错，已写进交付报告。
//       旧⑧ **「导出完成后自动关掉结构面板」**→ 删。新页面导出后**留在原地**（用户还在整理结构，
//            关掉反人类），只弹一条「导出成功」提示。
//       旧⑯⑰ **「不导出素材 → 内联成 data URI / 素材目录里没有那个文件」**→ 删。
//            第 20 批用户原话：「现在不要有是否确认导出素材了，直接强制把所有素材塞到那个文件夹」；
//            `exportSiteFolder` 里 `includeAssets` 已经是常量 true，内联只剩
//            `includeAssets:false` 的显式旁路（给单测/探针构造"没有素材"的场景用）。
//            这两条的意图（"素材到底带没带出去"）迁移到新⑮：素材一律带出、且绝不内联。
//       旧⑧ **手机端 `.is-pt` 抽屉形态**→ 删 `.is-pt` 断言（那个类只属于旧弹窗），意图迁移到
//            新⑯：窄屏（412×868）下仍然是整屏、顶栏不横向溢出。
//
// 用法：node tests/e2e/probe-v047-site.mjs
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

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const OUT_DIR = resolve(tmpdir(), 'bc-probe-site-out');

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-site');
  rmSync(DATA_DIR, { recursive: true, force: true });
  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  mkdirSync(OUT_DIR, { recursive: true });
  // 一个素材进缓存（HTML 里引用 bc-img://asset/<名字> 就能解析到它）
  const cacheAssets = join(DATA_DIR, 'cache', 'assets');
  mkdirSync(cacheAssets, { recursive: true });
  writeFileSync(join(cacheAssets, 'pic.png'), PNG);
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

  /**
   * 收掉"导出成功"提示框（`appAlert` 走 ConfirmHost，遮罩会拦截后续点击）。
   * ⚠ 每条导出之后都要收一次，否则下一次点按钮会被遮罩吃掉 —— 表现为"第二次导出没发生"。
   */
  const dismissAlert = async () => {
    await win.waitForSelector('.bc-confirm', { timeout: 8000 }).catch(() => {});
    await win.evaluate(() => {
      const btns = [...document.querySelectorAll('.bc-confirm button')];
      btns[btns.length - 1]?.click();
    });
    await sleep(500);
  };

  // ── 造内容：两页 + 首页里一个 a 标签（href 手写"关于.html"）+ 一张图 ────────
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const root = st.scene.root;
    st.addElement('a', root.id);
    const aId = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setNodeAttr(aId, 'href', '关于.html');
    window.__sceneStore.getState().setText(aId, '去关于页');
    st.addElement('img', root.id);
    const imgId = window.__sceneStore.getState().scene.selectedId;
    // 引用容器内素材（等价于"选图后插进画布"存下来的那个写法）
    window.__sceneStore.getState().setNodeAttr(imgId, 'src', 'bc-img://asset/pic.png');
  });
  await sleep(400);
  await win.evaluate(() => window.__sceneStore.getState().addPage('关于'));
  await sleep(400);
  await win.evaluate(() => {
    const store = window.__sceneStore;
    const st = store.getState();
    // 页路径写成明确的 index.html / about.html（默认名会是「关于.html」，别让断言依赖它）
    const pages = st.scene.pages || [];
    const home = pages.find((p) => p.name === '首页') || pages[0];
    const about = pages.find((p) => p.name === '关于') || pages[1];
    store.getState().renamePage(home.id, { path: 'index.html' });
    store.getState().renamePage(about.id, { path: 'about.html' });
    // 关于页正文 + 一张图（用来验"子目录页里素材引用要带 ../"）
    const paged = window.__sceneStore.getState();
    paged.addElement('p', paged.scene.root.id);
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setText(id, '关于页正文');
    window.__sceneStore.getState().addElement('img', window.__sceneStore.getState().scene.root.id);
    const img2 = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setNodeAttr(img2, 'src', 'bc-img://asset/pic.png');
    // 结构里的非页面文件：css / js / 空文件夹（第 20 批新增，导出时按清单写盘）
    window.__sceneStore.getState().setSite({
      files: [
        { path: 'styles/main.css', kind: 'css', content: '', mtime: Date.now() },
        { path: 'scripts/app.js', kind: 'js', content: '', mtime: Date.now() },
        { path: 'styles/components', kind: 'folder', mtime: Date.now() }
      ]
    });
  });
  await sleep(600);

  // ── ① 入口：多页卡片栏里的「网站结构」（第 18 批就有，本轮不变）───────────────
  const entry = await win.evaluate(() => {
    const b = document.querySelector('.page-cards-site');
    return b ? { text: (b.textContent || '').trim(), title: b.getAttribute('title') } : null;
  });
  check('多页项目卡片栏里有「网站结构」入口', Boolean(entry) && entry.text.includes('网站结构'), JSON.stringify(entry));
  await win.locator('.page-cards-site').click().catch(() => {});
  await win.waitForSelector('.sitex', { timeout: 10000 });
  await sleep(600);

  // ── ② 点开是统一的**全屏**页面（页面行在里面；旧弹窗已经不存在）──────────────
  const opened = await win.evaluate(() => {
    const el = document.querySelector('.sitex');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      top: Math.round(r.top),
      w: Math.round(r.width),
      vw: window.innerWidth,
      pageRows: document.querySelectorAll('.sitex-row.is-page').length,
      oldModal: Boolean(document.querySelector('.bc-sitemap')),
      todo: Boolean(document.querySelector('.sitex-todo')),
      addrRoot: (document.querySelector('.sitex-addr-root')?.textContent || '').trim()
    };
  });
  check('点开是全屏「网站结构」页（页面行 + 代办菜单都在里面，旧弹窗彻底移除）',
    Boolean(opened) && opened.top === 36 && Math.abs(opened.w - opened.vw) <= 1
    && opened.pageRows === 2 && opened.oldModal === false && opened.todo === true
    && opened.addrRoot !== '',
    JSON.stringify(opened));

  // ── ③ 结构里的 css / js / 空文件夹也在同一个列表里（第 20 批的新数据源 site.files）──
  const structRows = await win.evaluate(() => ({
    dirs: [...document.querySelectorAll('.sitex-row.is-dir .sitex-fname')].map((x) => (x.textContent || '').trim()),
    files: [...document.querySelectorAll('.sitex-row.is-file .sitex-fname')].map((x) => (x.textContent || '').trim())
  }));
  check('结构里的 css / js / 空文件夹出现在同一个列表里（scripts、styles 两个文件夹）',
    structRows.dirs.includes('scripts') && structRows.dirs.includes('styles') && structRows.files.length === 0,
    JSON.stringify(structRows));

  // ── ④ 改页面路径：写 pages/about.html 就进子文件夹 ─────────────────────────────
  //    新页的改名入口：双击 `.sitex-fname` 出内联输入框（`.sitex-rename`），回车提交。
  await win.locator('.sitex-row.is-page', { hasText: '关于' }).first().locator('.sitex-fname').dblclick();
  await sleep(300);
  const renameOpen = await win.evaluate(() => Boolean(document.querySelector('.sitex-rename')));
  await win.locator('.sitex-rename').fill('pages/about.html');
  await sleep(150);
  await win.locator('.sitex-rename').press('Enter');
  await sleep(600);
  const afterPath = await win.evaluate(() => ({
    pages: (window.__sceneStore.getState().scene.pages || []).map((p) => ({ name: p.name, path: p.path })),
    dirRows: [...document.querySelectorAll('.sitex-row.is-dir .sitex-fname')].map((r) => (r.textContent || '').trim()),
    pageRows: [...document.querySelectorAll('.sitex-row.is-page .sitex-fname')].map((r) => (r.textContent || '').trim())
  }));
  check('把「关于」的导出路径改成 pages/about.html（页面进了子文件夹，列表里出现 pages 目录）',
    renameOpen === true
    && afterPath.pages.some((p) => p.name === '关于' && p.path === 'pages/about.html')
    && afterPath.dirRows.includes('pages')
    && !afterPath.pageRows.includes('about.html'),
    JSON.stringify({ renameOpen, afterPath }));

  // ── ⑤ 代办菜单：三类素材目录只读，JavaScript / CSS 是选择框 ────────────────────
  const todo = await win.evaluate(() => ({
    locked: [...document.querySelectorAll('.sitex-dir-locked')].map((x) => (x.textContent || '').trim()),
    selects: [...document.querySelectorAll('select.sitex-dir-select')].map((s) => ({ value: s.value, options: [...s.options].map((o) => o.value) }))
  }));
  check('代办菜单里图片/音频/视频目录是只读文本，JavaScript / CSS 是 select',
    JSON.stringify(todo.locked) === JSON.stringify(['assets/images', 'assets/audio', 'assets/video'])
    && todo.selects.length === 2
    && todo.selects[0].value === 'assets/js' && todo.selects[0].options.includes('src/js')
    && todo.selects[1].value === 'assets/css' && todo.selects[1].options.includes('src/css'),
    JSON.stringify(todo));

  // ── ⑥ 后两个可选：CSS 目录改成 src/css（写进 scene.site.dirs.css）──────────────
  await win.locator('select.sitex-dir-select').nth(1).selectOption('src/css');
  await sleep(400);
  const dirsCfg = await win.evaluate(() => {
    const site = window.__sceneStore.getState().scene.site || {};
    return { dirs: site.dirs, selectValues: [...document.querySelectorAll('select.sitex-dir-select')].map((s) => s.value) };
  });
  check('CSS 目录可以改成 src/css（写进 scene.site.dirs.css；图片/音频/视频仍然锁死）',
    dirsCfg.dirs?.css === 'src/css' && dirsCfg.dirs?.image === 'assets/images'
    && dirsCfg.dirs?.audio === 'assets/audio' && dirsCfg.dirs?.video === 'assets/video'
    && dirsCfg.selectValues.includes('src/css'),
    JSON.stringify(dirsCfg));

  // ── ⑦ 导出（顶栏「导出网站…」）：页面写进子目录 ──────────────────────────────
  await win.locator('.sitex-export').click();
  await sleep(2500);
  await dismissAlert();
  const idxPath = join(OUT_DIR, 'index.html');
  const aboutPath = join(OUT_DIR, 'pages', 'about.html');
  const assetPath = join(OUT_DIR, 'assets', 'images', 'pic.png');
  check('页面写进了子目录（pages/about.html）', existsSync(aboutPath), JSON.stringify(readdirSync(OUT_DIR)));
  check('素材按五类目录写盘（assets/images/pic.png）', existsSync(assetPath), assetPath);

  // ── ⑨⑩⑪ 导出产物：a 标签重写 + 素材相对路径（含子目录页的 ../）────────────────
  const idxHtml = existsSync(idxPath) ? readFileSync(idxPath, 'utf-8') : '';
  const aboutHtml = existsSync(aboutPath) ? readFileSync(aboutPath, 'utf-8') : '';
  check('首页里 a 的 href 按结构重写成 pages/about.html',
    idxHtml.includes('href="pages/about.html"'), (idxHtml.match(/href="[^"]*"/g) || []).join(' '));
  check('首页里图片引用按相对目录写成 assets/images/pic.png',
    idxHtml.includes('src="assets/images/pic.png"'), (idxHtml.match(/src="[^"]*"/g) || []).join(' '));
  check('子目录页（pages/about.html）里素材引用带 ../（回到网站根再进 assets/）',
    aboutHtml.includes('src="../assets/images/pic.png"') && !aboutHtml.includes('bc-img://'),
    (aboutHtml.match(/src="[^"]*"/g) || []).join(' '));

  // ── ⑫ 结构里的 css / js / 空文件夹也写进导出目录 ──────────────────────────────
  const structOnDisk = {
    css: existsSync(join(OUT_DIR, 'styles', 'main.css')),
    js: existsSync(join(OUT_DIR, 'scripts', 'app.js')),
    folderEntries: existsSync(join(OUT_DIR, 'styles', 'components')) ? readdirSync(join(OUT_DIR, 'styles', 'components')).length : -1
  };
  check('结构里的 css / js / 空文件夹写进了导出目录（styles/main.css、scripts/app.js、styles/components 目录）',
    structOnDisk.css && structOnDisk.js && structOnDisk.folderEntries === 0, JSON.stringify(structOnDisk));

  // ── ⑬ v0.4.8：导出目录是干净的网站项目；清单存进工程文件（scene.site.lastExportFiles）──
  const manifest = await win.evaluate(() => window.__sceneStore.getState().scene.site?.lastExportFiles || []);
  const outTop = readdirSync(OUT_DIR);
  check('导出目录干净：没有 .bc-site.json，也没有 .bcproj 工程副本',
    !existsSync(join(OUT_DIR, '.bc-site.json')) && !outTop.some((f) => f.toLowerCase().endsWith('.bcproj')),
    JSON.stringify(outTop));
  check('导出清单存在工程里（scene.site.lastExportFiles 含 pages/about.html / styles/main.css / assets/images/pic.png）',
    Array.isArray(manifest)
    && manifest.includes('pages/about.html')
    && manifest.includes('styles/main.css')
    && manifest.includes('assets/images/pic.png'),
    JSON.stringify(manifest));

  // ── ⑭ 第二次导出：上一次写过、这次没写的文件要被清掉 ─────────────────────────
  //    做法：把关于页改回 about.html（离开 pages 目录）后再导出 →
  //    OUT_DIR/pages/about.html 必须消失（否则就是"旧内容没删"）。
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const pid = (st.scene.pages || []).find((p) => p.name === '关于')?.id;
    if (pid) st.renamePage(pid, { path: 'about.html' });
  });
  await sleep(500);
  await win.locator('.sitex-export').click();
  await sleep(2500);
  await dismissAlert();
  check('重新导出后旧位置的 pages/about.html 被清掉（覆盖旧内容）',
    !existsSync(aboutPath) && existsSync(join(OUT_DIR, 'about.html')),
    JSON.stringify(readdirSync(OUT_DIR)));

  // ── ⑮ 素材一律强制带出、绝不内联（第 20 批取消了"要不要导出素材"的提问）──────────
  const idxHtml2 = existsSync(idxPath) ? readFileSync(idxPath, 'utf-8') : '';
  const manifest2 = await win.evaluate(() => window.__sceneStore.getState().scene.site?.lastExportFiles || []);
  check('素材被强制带出、且没有内联成 data URI（第 20 批不再询问）',
    idxHtml2.includes('src="assets/images/pic.png"')
    && !idxHtml2.includes('data:image/png;base64,')
    && existsSync(assetPath)
    && Array.isArray(manifest2) && manifest2.includes('assets/images/pic.png'),
    `len=${idxHtml2.length} manifest=${JSON.stringify(manifest2)}`);

  // ── ⑯ 窄屏（手机端原型尺寸）：仍然是整屏、顶栏不横向溢出 ────────────────────
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setMinimumSize(300, 400);
    w.setContentSize(412, 868);
    
  });
  await sleep(900);
  const narrow = await win.evaluate(() => {
    const el = document.querySelector('.sitex');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const top = document.querySelector('.sitex-top');
    const topR = top.getBoundingClientRect();
    const btns = [...document.querySelectorAll('.sitex-top > button')].map((b) => {
      const q = b.getBoundingClientRect();
      return { t: (b.textContent || '').trim(), l: Math.round(q.left), r: Math.round(q.right) };
    });
    return {
      top: Math.round(r.top),
      w: Math.round(r.width),
      vw: window.innerWidth,
      topOverflow: top.scrollWidth - top.clientWidth,
      topRect: { l: Math.round(topR.left), r: Math.round(topR.right) },
      btns,
      docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth
    };
  });
  check('窄屏（412×868）下仍然是整屏页面、顶栏按钮全部在视口内（无横向溢出）',
    Boolean(narrow) && narrow.top === 36 && Math.abs(narrow.w - narrow.vw) <= 1
    && narrow.topOverflow === 0 && narrow.docOverflowX === 0
    && ['返回上级', '刷新', '撤销', '还原'].every((t) => narrow.btns.some((b) => b.t === t && b.l >= 0 && b.r <= narrow.vw + 1)),
    JSON.stringify(narrow));

  check('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  rmSync(OUT_DIR, { recursive: true, force: true });
  console.log(`\n===== 网站结构 + 导出到文件夹（第 20 批迁移版）：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
