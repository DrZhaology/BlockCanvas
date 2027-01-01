import './quiet-window.mjs'; // 唯一安静开关（BC_NO_FOCUS=1）
// v0.4.7 打磨批 · 视觉留证（选中呼吸框 / 页面信息 / 网站结构页底部代办 / 预览无横向滚动）
// 用法：node tests/e2e/shots-b23.mjs → tests/e2e/shots-b23/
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
const OUT = resolve(ROOT, 'tests/e2e/shots-b23');

const DATA_DIR = resolve(tmpdir(), 'bc-shots-b23');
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
await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1440, 900); });
await ensureEditor(win);
await win.waitForSelector('.toolbar', { timeout: 20000 });
await sleep(800);

// ① 选中呼吸框：放一个大一点的元素并选中
await win.evaluate(() => {
  const st = window.__sceneStore.getState();
  st.addElement('div', st.scene.root.id);
  const id = window.__sceneStore.getState().scene.selectedId;
  window.__sceneStore.getState().updateStyle(id, { width: '520px', height: '300px', background: '#e8f1ff' });
});
await sleep(700);
const glow = await win.evaluate(() => {
  const g = [...document.querySelectorAll('.canvas-sel-glow')];
  return {
    n: g.length,
    anim: g[0] ? getComputedStyle(g[0]).animationName : '',
    iter: g[0] ? getComputedStyle(g[0]).animationIterationCount : '',
    elAnim: (() => { const el = document.querySelector('.canvas [data-bc-sel="1"]'); return el ? getComputedStyle(el).animationName : 'no-el'; })()
  };
});
console.log('glow', JSON.stringify(glow));
const canvasBox = await win.evaluate(() => { const r = document.querySelector('.canvas').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
await win.screenshot({ path: resolve(OUT, '23-selglow.png'), clip: canvasBox, timeout: 30000 }).catch(() => {});
console.log('shot 23-selglow');

// ② 页面信息卡片（属性 → 页面）
// 先验一下「图层 ↔ 属性」切换的方向性动画（v0.4.7 打磨批）
await win.evaluate(() => {
  const b = [...document.querySelectorAll('.right-pane .tab-btn')].find((x) => (x.textContent || '').trim() === '图层');
  b?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(400);
await win.evaluate(() => {
  const b = [...document.querySelectorAll('.right-pane .tab-btn')].find((x) => (x.textContent || '').trim() === '属性');
  b?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(120);
const tabAnim = await win.evaluate(() => {
  const t = document.querySelector('.right-pane .tab-body');
  return t ? { dir: t.getAttribute('data-dir'), anim: getComputedStyle(t).animationName } : null;
});
console.log('tab-switch-anim', JSON.stringify(tabAnim));

await win.evaluate(() => {
  const el = [...document.querySelectorAll('.inspector .insp-tab, .inspector button')].find((b) => (b.textContent || '').trim() === '页面');
  if (el) el.click();
});
await sleep(600);
const paneBox = await win.evaluate(() => { const r = document.querySelector('.right-pane-wrap').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
await win.screenshot({ path: resolve(OUT, '23-pageinfo.png'), clip: paneBox, timeout: 30000 }).catch(() => {});
console.log('shot 23-pageinfo');

// ③ 全屏网站结构页（含底部代办）+ 预览横向滚动检查
await win.evaluate(() => window.dispatchEvent(new Event('bc:open-sitemap')));
await win.waitForSelector('.sitex', { timeout: 10000 });
await sleep(700);
await win.screenshot({ path: resolve(OUT, '23-sitex.png'), timeout: 30000 }).catch(() => {});
console.log('shot 23-sitex');
const pv = await win.evaluate(async () => {
  const row = [...document.querySelectorAll('.sitex-row.is-page')][0];
  if (row) row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 600));
  const f = document.querySelector('.sitex-frame');
  if (!f || !f.contentDocument) return { frame: false };
  const d = f.contentDocument;
  return {
    frame: true,
    hOver: d.documentElement.scrollWidth - d.documentElement.clientWidth,
    bodyHOver: d.body ? d.body.scrollWidth - d.body.clientWidth : -1
  };
});
console.log('preview-overflow', JSON.stringify(pv));
await win.screenshot({ path: resolve(OUT, '23-sitex-preview.png'), timeout: 30000 }).catch(() => {});
console.log('shot 23-sitex-preview');

await app.close();
console.log('pageerrors', errs.length ? errs.slice(0, 4) : 'none');
