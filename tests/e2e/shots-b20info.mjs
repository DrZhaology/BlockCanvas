import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 20 批 · 视觉留证（页面信息卡片 / 全屏网站结构页）
// 用法：node tests/e2e/shots-b20info.mjs → tests/e2e/shots-b20/
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = resolve(ROOT, 'tests/e2e/shots-b20');

const DATA_DIR = resolve(tmpdir(), 'bc-shots-b20info');
rmSync(DATA_DIR, { recursive: true, force: true });
mkdirSync(DATA_DIR, { recursive: true });
const SRC = resolve(ROOT, 'builtin-extensions');
if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
mkdirSync(OUT, { recursive: true });

const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
const win = await app.firstWindow();
const errs = [];
win.on('pageerror', (e) => errs.push(String(e.message)));
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1440, 900);  });
await ensureEditor(win);
await win.waitForSelector('.toolbar', { timeout: 20000 });
await sleep(700);

await win.evaluate(() => { window.__sceneStore.getState().addPage('关于我们'); });
await sleep(500);
// 写一份元信息（模拟用户填过）
await win.evaluate(() => {
  const st = window.__sceneStore.getState();
  const id = st.scene.activePageId || 'p1';
  st.setPageMeta(id, { title: '关于我们 · 积木画布', desc: '这是关于页的搜索摘要：我们做的是一个可视化网页构建器。' });
});
await sleep(300);

// 打开右侧「属性 → 页面」
await win.evaluate(() => {
  const el = [...document.querySelectorAll('.inspector .insp-tab, .inspector button')].find((b) => (b.textContent || '').trim() === '页面');
  if (el) el.click();
});
await sleep(500);
await win.screenshot({ path: resolve(OUT, '20-pageinfo.png'), timeout: 30000 }).catch(() => {});
console.log('shot 20-pageinfo');

// 全屏网站结构页（带撞名提示：两页都叫 index.html 就会触发）
await win.evaluate(() => window.dispatchEvent(new Event('bc:open-sitemap')));
await win.waitForSelector('.sitex', { timeout: 10000 });
await sleep(600);
await win.screenshot({ path: resolve(OUT, '20-sitex-full.png'), timeout: 30000 }).catch(() => {});
console.log('shot 20-sitex-full');

await app.close();
console.log('pageerrors', errs.length ? errs.slice(0, 4) : 'none');