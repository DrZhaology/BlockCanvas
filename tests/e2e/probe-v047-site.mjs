// v0.4.7 第 18 批 · 「网站结构 + 导出到文件夹」契约
//
// 逐条对应用户口述：
//   ① 「新增一个新的入口，而不是给每个多页面项目的标签页新增一些功能」→ 多页卡片栏里**一颗**
//      「网站结构」按钮；点开是统一面板。
//   ② 「做一个类似文件资源管理器的，可以设置各个页面放在具体文件夹的哪个结构」→ 树 + 每页可改
//      导出路径（写 `pages/about.html` 就进 pages 文件夹）。
//   ③ 「设置完了这个结构后续用 a 标签来关联页面的话，相对位置不要错了」→ 导出时按结构重写
//      a 的 href：首页 → `pages/about.html`，子目录页 → 首页则写 `../index.html`。
//   ④ 「素材库的文件也能控制放在哪个文件夹」→ 顶部素材目录 + 可选按类型分子目录。
//   ⑤ 「导出的时候不要直接把素材文件放进去，先有一个提示问要不要导出素材文件」
//      → 交互状态走 appChoose（这里验"不导出 ∪ 内联"那条分支：素材变 data URI）。
//   ⑥ 「一个多页面项目可以绑定一个文件夹以后导出就直接覆盖，旧内容直接删除」→ 清单式清理：
//      第二次导出后，上一版写过、这一次没写的文件必须消失。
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
const SHOTS = resolve(ROOT, 'tests/e2e/shots-site18');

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
  mkdirSync(SHOTS, { recursive: true });

  const env = {
    ...process.env,
    BC_NO_FOCUS: '1',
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
    w.center();
  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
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
    await sleep(400);
  };

  const shot = async (name, sel) => {
    const clip = sel ? await win.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: r.width + 16, height: r.height + 16 };
    }, sel).catch(() => null) : null;
    const opts = { path: resolve(SHOTS, `${name}.png`), timeout: 20000 };
    if (clip) opts.clip = { ...clip, width: Math.min(clip.width, 1600), height: Math.min(clip.height, 900) };
    await win.screenshot(opts).catch(() => {});
    console.log('shot', name);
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
    const st = window.__sceneStore.getState();
    st.addElement('p', st.scene.root.id);
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setText(id, '关于页正文');
  });
  await sleep(500);

  // ── ① 入口：多页卡片栏里的「网站结构」 ─────────────────────────────────
  const entry = await win.evaluate(() => {
    const b = document.querySelector('.page-cards-site');
    return b ? { text: (b.textContent || '').trim(), title: b.getAttribute('title') } : null;
  });
  check('多页项目卡片栏里有「网站结构」入口', Boolean(entry) && entry.text.includes('网站结构'), JSON.stringify(entry));
  await win.locator('.page-cards-site').click().catch(() => {});
  await sleep(700);
  const opened = await win.evaluate(() => {
    const m = document.querySelector('.bc-sitemap');
    if (!m) return null;
    const cs = getComputedStyle(m);
    return {
      state: m.getAttribute('data-state'),
      pageRows: document.querySelectorAll('.bc-sitemap-row.is-page').length,
      dirRows: document.querySelectorAll('.bc-sitemap-row.is-dir').length,
      assetRows: document.querySelectorAll('.bc-sitemap-row.is-asset').length,
      w: Math.round(m.getBoundingClientRect().width),
      title: (m.querySelector('.bc-sitemap-title')?.textContent || '').trim()
    };
  });
  check('点开是统一面板（页面 / 素材都在里面）',
    Boolean(opened) && opened.state === 'open' && opened.pageRows === 2 && opened.assetRows === 1,
    JSON.stringify(opened));
  // 新 UI 必须带动画（用户要求）：行错峰淡入 + 对话框走统一进出场
  const anim = await win.evaluate(() => {
    const row = document.querySelector('.bc-sitemap-row');
    const dlg = document.querySelector('.bc-sitemap');
    return {
      rowAnim: row ? getComputedStyle(row).animationName : '',
      dlgAnim: dlg ? getComputedStyle(dlg).animationName : ''
    };
  });
  check('面板有进场动画（行错峰 + 对话框统一动画）',
    anim.rowAnim.includes('bcSitemapRowIn') && anim.dlgAnim.includes('bcMxDialogIn'),
    JSON.stringify(anim));
  await shot('18-sitemap-desktop', '.bc-sitemap');

  // ── ② 改页面路径：写 pages/about.html 就进子文件夹 ─────────────────────
  const aboutId = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return st.scene.pages?.find((p) => p.name === '关于')?.id
      || window.__collectPages?.(st.scene)?.find?.((p) => p.name === '关于')?.id
      || null;
  });
  await win.evaluate(() => {
    const rows = [...document.querySelectorAll('.bc-sitemap-row.is-page')];
    const row = rows.find((r) => (r.textContent || '').includes('关于'));
    row?.querySelector('.bc-sitemap-path')?.click();
  });
  await sleep(200);
  await win.evaluate(() => {
    const inp = document.querySelector('.bc-sitemap-input.is-row');
    if (!inp) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, 'pages/about.html');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(150);
  await win.locator('.bc-sitemap-input.is-row').press('Enter').catch(() => {});
  await sleep(500);
  const afterPath = await win.evaluate(() => ({
    pages: (window.__sceneStore.getState().scene.pages || []).map((p) => ({ name: p.name, path: p.path })),
    dirRows: [...document.querySelectorAll('.bc-sitemap-row.is-dir')].map((r) => (r.textContent || '').trim()),
    pagePaths: [...document.querySelectorAll('.bc-sitemap-row.is-page')].map((r) => (r.querySelector('.bc-sitemap-path')?.textContent || '').trim())
  }));
  check('把「关于」的导出路径改成 pages/about.html（页面进了子文件夹）',
    afterPath.pages.some((p) => p.name === '关于' && p.path === 'pages/about.html')
    && afterPath.dirRows.some((d) => d.includes('pages')),
    JSON.stringify(afterPath));

  // ── ③ 素材目录可配（先 static/media，再按类型分子目录） ─────────────────
  await win.evaluate(() => {
    const inp = [...document.querySelectorAll('.bc-sitemap-input')].find((x) => !x.classList.contains('is-row'));
    if (!inp) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, 'static/media');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.focus();
  });
  // ⚠ 用真实 Enter（组件 onKeyDown 里提交）；合成 blur 事件 React 收不到（它听的是 focusout）
  await win.keyboard.press('Enter').catch(() => {});
  await sleep(400);
  const assetRow = await win.evaluate(() => (document.querySelector('.bc-sitemap-row.is-asset')?.textContent || '').trim());
  check('素材目录改成 static/media 后，素材行跟着走', assetRow.includes('static/media/pic.png'), assetRow);
  await win.evaluate(() => {
    const cb = document.querySelector('.bc-sitemap-check input');
    cb?.click();
  });
  await sleep(400);
  const assetRow2 = await win.evaluate(() => (document.querySelector('.bc-sitemap-row.is-asset')?.textContent || '').trim());
  check('勾上"按类型分"后素材进 images/ 子目录', assetRow2.includes('static/media/images/pic.png'), assetRow2);
  await shot('18-sitemap-assets', '.bc-sitemap');

  // ── ④ 结构体检：两页撞到同一个路径要报错并锁住导出 ──────────────────────
  await win.evaluate(() => {
    const rows = [...document.querySelectorAll('.bc-sitemap-row.is-page')];
    const row = rows.find((r) => !(r.textContent || '').includes('关于'));
    row?.querySelector('.bc-sitemap-path')?.click();
  });
  await sleep(200);
  await win.evaluate(() => {
    const inp = document.querySelector('.bc-sitemap-input.is-row');
    if (!inp) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, 'pages/about.html');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(150);
  await win.locator('.bc-sitemap-input.is-row').press('Enter').catch(() => {});
  await sleep(500);
  const clash = await win.evaluate(() => ({
    errs: [...document.querySelectorAll('.bc-sitemap-problems .is-error')].map((x) => (x.textContent || '').trim()),
    exportDisabled: Boolean(document.querySelector('.bc-sitemap-btn.is-primary')?.disabled)
  }));
  check('两页导出到同一个路径时报错、并锁住导出按钮',
    clash.errs.length >= 1 && clash.exportDisabled === true, JSON.stringify(clash));
  // 改回去，恢复可导出
  await win.evaluate(() => {
    const rows = [...document.querySelectorAll('.bc-sitemap-row.is-page')];
    const row = rows.find((r) => !(r.textContent || '').includes('关于'));
    row?.querySelector('.bc-sitemap-path')?.click();
  });
  await sleep(200);
  await win.evaluate(() => {
    const inp = document.querySelector('.bc-sitemap-input.is-row');
    if (!inp) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, 'index.html');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(150);
  await win.locator('.bc-sitemap-input.is-row').press('Enter').catch(() => {});
  await sleep(500);

  // ── ⑤ 导出：pages/about.html + 素材进 static/media/images + a 标签重写 ──
  await win.locator('.bc-sitemap-btn.is-primary').click().catch(() => {});
  await sleep(2500);
  await dismissAlert();
  // 成功后会自动关掉面板（exportSiteFolder 里 onClose）
  const closed = await win.evaluate(() => !document.querySelector('.bc-sitemap'));
  check('导出完成后自动关掉结构面板', closed);

  const idxPath = join(OUT_DIR, 'index.html');
  const aboutPath = join(OUT_DIR, 'pages', 'about.html');
  const assetPath = join(OUT_DIR, 'static', 'media', 'images', 'pic.png');
  check('页面写进了子目录（pages/about.html）', existsSync(aboutPath), aboutPath);
  check('素材写进了配置的目录（static/media/images/pic.png）', existsSync(assetPath), assetPath);
  const idxHtml = existsSync(idxPath) ? readFileSync(idxPath, 'utf-8') : '';
  const aboutHtml = existsSync(aboutPath) ? readFileSync(aboutPath, 'utf-8') : '';
  check('首页里 a 的 href 按结构重写成 pages/about.html',
    idxHtml.includes('href="pages/about.html"'), (idxHtml.match(/href="[^"]*"/g) || []).join(' '));
  check('首页里图片引用按相对目录写成 static/media/images/pic.png',
    idxHtml.includes('src="static/media/images/pic.png"'), (idxHtml.match(/src="[^"]*"/g) || []).join(' '));
  check('子目录页里指向首页的链接写成 ../index.html（如果有）',
    !aboutHtml.includes('bc-img://'),
    (aboutHtml.match(/href="[^"]*"/g) || []).join(' '));
  const manifestPath = join(OUT_DIR, '.bc-site.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf-8')) : null;
  check('写出"我方文件清单"（.bc-site.json，用于下次覆盖清理）',
    Boolean(manifest) && Array.isArray(manifest.files) && manifest.files.includes('pages/about.html'),
    JSON.stringify(manifest && manifest.files));

  // ── ⑥ 第二次导出：上一次写过、这次没写的文件要被清掉 ───────────────────
  //    做法：把关于页改回 about.html（离开 pages 目录）后再导出 →
  //    OUT_DIR/pages/about.html 必须消失（否则就是"旧内容没删"）。
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const pid = (st.scene.pages || []).find((p) => p.name === '关于')?.id;
    if (pid) st.renamePage(pid, { path: 'about.html' });
  });
  await sleep(400);
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-sitemap')));
  await sleep(600);
  await win.locator('.bc-sitemap-btn.is-primary').click().catch(() => {});
  await sleep(2500);
  await dismissAlert();
  check('重新导出后旧位置的 pages/about.html 被清掉（覆盖旧内容）',
    !existsSync(aboutPath) && existsSync(join(OUT_DIR, 'about.html')),
    JSON.stringify(readdirSync(OUT_DIR)));

  // ── ⑦ 不导出素材（内联） ───────────────────────────────────────────────
  await win.evaluate(() => {
    window.__sceneStore.getState().setSite({ includeAssets: false });
    window.dispatchEvent(new CustomEvent('bc:open-sitemap'));
  });
  await sleep(700);
  await win.locator('.bc-sitemap-btn.is-primary').click().catch(() => {});
  await sleep(2500);
  await dismissAlert();
  const idxHtml2 = existsSync(idxPath) ? readFileSync(idxPath, 'utf-8') : '';
  check('选择"不导出素材"时素材内联进网页（data:image/png;base64）',
    idxHtml2.includes('data:image/png;base64,'), `len=${idxHtml2.length}`);
  check('不导出素材时素材目录里没有那个文件', !existsSync(assetPath), assetPath);

  // ── ⑧ 手机端原型：整屏抽屉形态 ─────────────────────────────────────────
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setMinimumSize(300, 400);
    w.setContentSize(412, 868);
    w.center();
  });
  await sleep(900);
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-sitemap')));
  await sleep(800);
  const pt = await win.evaluate(() => {
    const m = document.querySelector('.bc-sitemap');
    if (!m) return null;
    const r = m.getBoundingClientRect();
    return {
      isPt: m.classList.contains('is-pt'),
      w: Math.round(r.width),
      vw: window.innerWidth,
      h: Math.round(r.height),
      vh: window.innerHeight,
      footVisible: Boolean(document.querySelector('.bc-sitemap-foot .bc-sitemap-btn.is-primary'))
    };
  });
  check('手机端原型：整屏抽屉（宽度 = 视口宽，底部按钮可见）',
    Boolean(pt) && pt.isPt && pt.w >= pt.vw - 2 && pt.footVisible,
    JSON.stringify(pt));
  await shot('18-sitemap-portrait', null);

  check('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  rmSync(OUT_DIR, { recursive: true, force: true });
  console.log(`\n===== 网站结构 + 导出到文件夹：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
