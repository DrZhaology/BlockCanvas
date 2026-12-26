import './quiet-window.mjs'; // 唯一安静开关（BC_NO_FOCUS=1）
// v0.4.7 · 「嵌入第三方应用」验收探针
//
// 用户要求：功能 → 页面功能 → 嵌入第三方应用；大弹窗里能选预设（GeoGebra / B 站 / YouTube …）、
// 填网址、粘贴整段嵌入代码、选本地 HTML，设置宽高比 / 圆角 / 沙箱 / 懒加载；
// 插入后画布上是占位外壳（iframe 不吃指针事件，仍可选中），导出必须是真 <iframe>。
//
// 断言：
//   ① 标题栏「功能」在编辑器里出现，菜单里有「嵌入第三方应用」；
//   ② 弹窗打开：4 个页签 / 6 个预设 / 有实时预览；
//   ③ 选「网址」填 https://example.com/ 后插入 → 场景里多了一个 iframe 元素（src/圆角/宽高比）；
//   ④ 画布上渲染 .bc-embed-slot + iframe，且 iframe pointer-events:none（能选中、不误触）；
//   ⑤ 导出 HTML 里出现 <iframe ... src="https://example.com/" ... sandbox=...>；
//   ⑥ 双击画布上的嵌入块 → 弹窗进入「编辑已有嵌入」（按钮变「保存修改」）。
// 用法：node tests/e2e/probe-v047-embed.mjs（先 npx electron-vite build）
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, readFileSync } from 'fs';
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
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-embed');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  const OUT_HTML = join(DATA_DIR, 'export', 'index.html');
  mkdirSync(join(DATA_DIR, 'export'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR, BC_AUTO_EXPORT_PATH: OUT_HTML };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BC_AUTO_EXPORT_DIR;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900); });
  await win.waitForSelector('.empty-home', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(500);

  const homeMenus = await win.evaluate(() => [...document.querySelectorAll('.bc-titlebar-menu-btn')].map((b) => b.textContent.trim()));
  check('① 首页也有「功能」菜单（与画布一致，不再只在编辑器显示）',
    homeMenus.includes('功能'), JSON.stringify(homeMenus));

  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(600);

  await win.locator('.bc-titlebar-menu-btn', { hasText: '功能' }).click();
  await sleep(300);
  const items = await win.evaluate(() => [...document.querySelectorAll('.web-menu-pop .web-menu-item')].map((x) => x.textContent.trim()));
  check('① 编辑器里「功能 → 页面功能」有「嵌入第三方应用」', items.includes('嵌入第三方应用'), JSON.stringify(items));

  await win.locator('.web-menu-pop .web-menu-item', { hasText: '嵌入第三方应用' }).click();
  await win.waitForSelector('.embed-dlg', { timeout: 10000 });
  await sleep(500);
  const dlg = await win.evaluate(() => ({
    tabs: [...document.querySelectorAll('.embed-tab')].map((x) => x.textContent.trim()),
    presets: document.querySelectorAll('.embed-preset').length,
    preview: Boolean(document.querySelector('.embed-preview-stage iframe')),
    primary: (document.querySelector('.embed-dlg-foot .is-primary')?.textContent || '').trim()
  }));
  check('② 大弹窗有 4 个页签 / 6 个预设 / 实时预览 / 插入按钮',
    dlg.tabs.length === 4 && dlg.presets === 6 && dlg.preview && dlg.primary === '插入到页面', JSON.stringify(dlg));

  await win.locator('.embed-tab', { hasText: '网址' }).click();
  await win.locator(".embed-field input[type='url']").fill('https://example.com/');
  await win.locator('.embed-dlg-foot .is-primary').click();
  await sleep(700);
  const closed = await win.evaluate(() => !document.querySelector('.embed-dlg'));
  const node = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const find = (n) => { if (n.type === 'iframe') return n; for (const c of n.children || []) { const h = find(c); if (h) return h; } return null; };
    const el = find(st.scene.root);
    return el ? {
      type: el.type, src: el.attrs?.src || '', radius: el.style?.borderTopLeftRadius || '',
      ar: el.style?.aspectRatio || '', sandbox: el.attrs?.sandbox || ''
    } : null;
  });
  check('③ 插入成功：弹窗关闭、场景里出现 iframe 元素（src / 圆角 / 宽高比 / sandbox 都写进去了）',
    closed && Boolean(node) && node.type === 'iframe' && node.src === 'https://example.com/'
      && node.radius === '12px' && node.ar === '16 / 9' && node.sandbox.includes('allow-scripts'),
    JSON.stringify({ closed, node }));

  const canvas = await win.evaluate(() => {
    const slot = document.querySelector('.bc-embed-slot');
    const f = slot?.querySelector('.bc-embed-frame');
    return slot && f ? { slot: true, frame: true, pe: getComputedStyle(f).pointerEvents, badge: Boolean(slot.querySelector('.bc-embed-badge')) } : { slot: false };
  });
  check('④ 画布上是占位外壳 + iframe，且 iframe 不吃指针事件（可选中、不误触）',
    canvas.slot && canvas.frame && canvas.pe === 'none' && canvas.badge, JSON.stringify(canvas));

  // ⑤ 导出：走真实导出通路（BC_AUTO_EXPORT_PATH），检查导出的 HTML 里是真 iframe
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:export-html')));
  await sleep(1200);
  await win.waitForSelector('.bc-confirm', { timeout: 15000 }).catch(() => {});
  await win.evaluate(() => { [...document.querySelectorAll('.bc-confirm button')].pop()?.click(); });
  await sleep(600);
  const html = existsSync(OUT_HTML) ? readFileSync(OUT_HTML, 'utf-8') : '';
  check('⑤ 导出 HTML 里是真 <iframe>（含 src / sandbox / title，且没有漏成自定义标签）',
    /<iframe\b/.test(html) && /src="https:\/\/example\.com\/"/.test(html) && /sandbox="[^"]*allow-scripts/.test(html) && /title="[^"]*"/.test(html),
    `len=${html.length}; iframe=${/<iframe\b/.test(html)}`);

  // ⑥ 双击嵌入块 → 编辑模式
  await win.evaluate(() => {
    const slot = document.querySelector('.bc-embed-slot');
    slot?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  });
  await win.waitForSelector('.embed-dlg', { timeout: 10000 });
  await sleep(400);
  const edit = await win.evaluate(() => ({
    primary: (document.querySelector('.embed-dlg-foot .is-primary')?.textContent || '').trim(),
    title: document.querySelector('.embed-field input:not([type]), .embed-field input[type=text]')?.value ?? '',
    tab: [...document.querySelectorAll('.embed-tab')].find((x) => x.className.includes('is-on'))?.textContent.trim() || ''
  }));
  check('⑥ 双击画布嵌入块 → 弹窗进入编辑模式（按钮「保存修改」，页签落在网址）',
    edit.primary === '保存修改' && edit.tab === '网址', JSON.stringify(edit));

  check('无 page 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log(`\n===== 嵌入第三方应用：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
