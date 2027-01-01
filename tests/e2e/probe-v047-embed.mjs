import './quiet-window.mjs'; // 唯一安静开关（BC_NO_FOCUS=1）
// v0.4.7 · 「嵌入第三方应用」验收探针（第 5 轮重构后）
//
// 用户要求：功能 → 页面功能 → 嵌入第三方应用；大弹窗里**先按分类选平台、再进二级菜单选具体平台**，
//   收录尽量多；选了具体平台才显示设置项（竖向、每项带 ?）；插入 HTML / URL 也收进来；
//   只有一颗【插入】按钮，插完就关；**弹窗不写样式设置**；插入元素沿用 iframe 默认样式。
//
// 断言：
//   ① 标题栏「功能」在编辑器里出现，菜单里有「嵌入第三方应用」；
//   ② 弹窗打开：4 个页签（选择内容 / 网址 / 嵌入代码 / 本地 HTML）/ 分类列表非空 / 插入按钮；
//   ③ 分类 → 二级菜单（视频平台里有 B 站/YouTube）→ 具体平台显示竖向字段（B 站有 BV 号框）；
//   ④ 选 B 站填 BV 号插入 → 弹窗关闭、场景里 iframe 的 src 是 player.bilibili.com 且带该 BV 号；
//   ⑤ 画布上渲染 .bc-embed-slot + iframe，且 iframe pointer-events:none；
//   ⑥ 导出 HTML 里出现真 <iframe ... src="https://player.bilibili.com...">；
//   ⑦「网址」页签填 https://example.com/ 也能插入（自定义完整面板）；
//   ⑧ 双击画布上的嵌入块 → 弹窗进入「编辑已有嵌入」（按钮变「保存修改」）。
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
    cats: document.querySelectorAll('.embed-cat').length,
    preview: Boolean(document.querySelector('.embed-preview-stage iframe')) || Boolean(document.querySelector('.embed-preview-empty')),
    primary: (document.querySelector('.embed-dlg-foot .is-primary')?.textContent || '').trim()
  }));
  check('② 大弹窗有 4 个页签（选择内容/网址/嵌入代码/本地 HTML）/ 分类列表非空 / 插入按钮',
    dlg.tabs.length === 4 && dlg.tabs[0] === '选择内容' && dlg.cats >= 8 && dlg.primary === '插入到页面', JSON.stringify(dlg));

  // ③ 分类 → 二级菜单 → 具体平台字段
  await win.locator('.embed-cat', { hasText: '视频平台' }).click();
  await sleep(250);
  const platNames = await win.evaluate(() => [...document.querySelectorAll('.embed-plat b')].map((x) => x.textContent.trim()));
  const hasBili = platNames.some((n) => n.includes('哔哩哔哩') && n.includes('B 站'));
  const hasYT = platNames.includes('YouTube');
  check('③ 视频平台二级菜单含 B 站 / YouTube', hasBili && hasYT, JSON.stringify(platNames));

  await win.locator('.embed-plat', { hasText: '哔哩哔哩' }).click();
  await sleep(250);
  const cfg = await win.evaluate(() => ({
    fields: document.querySelectorAll('.embed-dlg-form .embed-field').length,
    hasBv: [...document.querySelectorAll('.embed-field-label')].some((x) => x.textContent.includes('BV 号')),
    helps: document.querySelectorAll('.embed-dlg-form .help-btn').length
  }));
  check('③b 选 B 站后显示竖向字段（含 BV 号框）+ 每项带小问号', cfg.fields >= 2 && cfg.hasBv && cfg.helps >= 2, JSON.stringify(cfg));

  // ④ 填 BV 号 → 插入
  await win.locator('.embed-dlg-form .embed-field input').first().fill('BV1GJ411x7h7');
  await win.locator('.embed-dlg-foot .is-primary').click();
  await sleep(700);
  const closed = await win.evaluate(() => !document.querySelector('.embed-dlg'));
  const node = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const find = (n) => { if (n.type === 'iframe') return n; for (const c of n.children || []) { const h = find(c); if (h) return h; } return null; };
    const el = find(st.scene.root);
    return el ? { type: el.type, src: el.attrs?.src || '', radius: el.style?.borderTopLeftRadius || '', ar: el.style?.aspectRatio || '', sandbox: el.attrs?.sandbox || '' } : null;
  });
  check('④ 选 B 站填 BV 号插入：弹窗关闭、iframe.src 是 bilibili 播放器且带该 BV 号',
    closed && Boolean(node) && node.type === 'iframe' && /player\.bilibili\.com/.test(node.src) && node.src.includes('BV1GJ411x7h7'),
    JSON.stringify({ closed, node }));

  const canvas = await win.evaluate(() => {
    const slot = document.querySelector('.bc-embed-slot');
    const f = slot?.querySelector('.bc-embed-frame');
    return slot && f ? { slot: true, frame: true, pe: getComputedStyle(f).pointerEvents, badge: Boolean(slot.querySelector('.bc-embed-badge')) } : { slot: false };
  });
  check('④ 画布上是占位外壳 + iframe，且 iframe 不吃指针事件（可选中、不误触）',
    canvas.slot && canvas.frame && canvas.pe === 'none' && canvas.badge, JSON.stringify(canvas));

  // ⑥ 导出：走真实导出通路（BC_AUTO_EXPORT_PATH），检查导出的 HTML 里是真 iframe
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:export-html')));
  await sleep(1200);
  await win.waitForSelector('.bc-confirm', { timeout: 15000 }).catch(() => {});
  await win.evaluate(() => { [...document.querySelectorAll('.bc-confirm button')].pop()?.click(); });
  await sleep(600);
  const html = existsSync(OUT_HTML) ? readFileSync(OUT_HTML, 'utf-8') : '';
  check('⑥ 导出 HTML 里是真 <iframe>（含 player.bilibili.com / sandbox / title）',
    /<iframe\b/.test(html) && /src="[^"]*player\.bilibili\.com/.test(html) && /sandbox="[^"]*allow-scripts/.test(html) && /title="[^"]*"/.test(html),
    `len=${html.length}; iframe=${/<iframe\b/.test(html)}`);

  // ⑦ 网址页签也能插入（自定义完整面板）
  await win.locator('.bc-titlebar-menu-btn', { hasText: '功能' }).click();
  await sleep(250);
  await win.locator('.web-menu-pop .web-menu-item', { hasText: '嵌入第三方应用' }).click();
  await win.waitForSelector('.embed-dlg', { timeout: 10000 });
  await sleep(300);
  await win.locator('.embed-tab', { hasText: '网址' }).click();
  await sleep(200);
  await win.locator(".embed-field input[type='url']").fill('https://example.com/');
  await win.locator('.embed-dlg-foot .is-primary').click();
  await sleep(600);
  const urlNode = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const all = []; const find = (n) => { if (n.type === 'iframe') all.push(n); for (const c of n.children || []) find(c); };
    find(st.scene.root);
    return all.some((el) => el.attrs?.src === 'https://example.com/');
  });
  check('⑦「网址」页签填入 example.com 也能插入（自定义完整面板仍可用）', urlNode);

  // ⑧ 双击嵌入块 → 编辑模式
  await win.evaluate(() => {
    const slot = document.querySelector('.bc-embed-slot');
    slot?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  });
  await win.waitForSelector('.embed-dlg', { timeout: 10000 });
  await sleep(400);
  const edit = await win.evaluate(() => ({
    primary: (document.querySelector('.embed-dlg-foot .is-primary')?.textContent || '').trim(),
    tab: [...document.querySelectorAll('.embed-tab')].find((x) => x.className.includes('is-on'))?.textContent.trim() || ''
  }));
  check('⑧ 双击画布嵌入块 → 弹窗进入编辑模式（按钮「保存修改」，页签落在网址）',
    edit.primary === '保存修改' && edit.tab === '网址', JSON.stringify(edit));

  check('无 page 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log(`\n===== 嵌入第三方应用：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
