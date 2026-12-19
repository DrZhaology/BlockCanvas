import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 20 批 · 视觉留证（图片路径行重做：两态 / 只读绝对路径 / 导出写法二选一）
// 用法：node tests/e2e/shots-b20.mjs  → tests/e2e/shots-b20/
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

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-shots-b20');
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
  // 故意把窗口压窄：用户报的 bug 就出在"右侧属性面板最窄"时三个按钮的换行
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1000, 820);  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(700);

  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('img', st.scene.root.id);
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().updateStyle(id, { width: '320px', height: '200px' });
  });
  await sleep(600);

  const row = win.locator('.inspector .prop-row', { hasText: '图片路径' }).first();
  await row.scrollIntoViewIfNeeded().catch(() => {});
  await sleep(200);
  console.log('panel width', await win.evaluate(() => {
    const el = document.querySelector('.inspector');
    return el ? Math.round(el.getBoundingClientRect().width) : -1;
  }));
  await row.screenshot({ path: resolve(OUT, '20-row-empty.png'), timeout: 20000 }).catch((e) => console.log('shot fail', e.message));
  console.log('shot 20-row-empty');

  // 模拟"选完图片"：权威绝对路径 + 相对写法（工程未保存 → 目前写成绝对，这里直接给一份相对看排版）
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const id = st.scene.selectedId;
    st.updateAttr(id, 'srcAbs', 'D:/我的图片/网站头图-很长的文件名测试.png');
    st.updateAttr(id, 'src', './assets/images/网站头图-很长的文件名测试.png');
    st.updateAttr(id, 'srcMode', 'relative');
  });
  await sleep(400);
  await row.screenshot({ path: resolve(OUT, '20-row-picked-rel.png'), timeout: 20000 }).catch(() => {});
  console.log('shot 20-row-picked-rel');

  const absBtn = row.locator('.img-mode-seg.is-sub .img-mode-btn', { hasText: '绝对路径' }).first();
  await absBtn.click().catch((e) => console.log('click abs fail', e.message));
  await sleep(300);
  await row.screenshot({ path: resolve(OUT, '20-row-picked-abs.png'), timeout: 20000 }).catch(() => {});
  console.log('shot 20-row-picked-abs');

  const urlBtn = row.locator('.img-mode-seg .img-mode-btn', { hasText: '网络 URL' }).first();
  await urlBtn.click().catch((e) => console.log('click url fail', e.message));
  await sleep(300);
  console.log('after switch to url, src =', await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const n = st.scene.root.children.find((c) => c.id === st.scene.selectedId);
    return JSON.stringify({ src: n && n.attrs && n.attrs.src, srcAbs: n && n.attrs && n.attrs.srcAbs });
  }));
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.updateAttr(st.scene.selectedId, 'src', 'https://example.com/pic.png');
    st.updateAttr(st.scene.selectedId, 'srcMode', 'url');
    st.updateAttr(st.scene.selectedId, 'srcAbs', 'https://example.com/pic.png');
  });
  await sleep(300);
  await row.screenshot({ path: resolve(OUT, '20-row-url.png'), timeout: 20000 }).catch(() => {});
  console.log('shot 20-row-url');

  console.log('pageerrors', errs.length ? errs.slice(0, 3) : 'none');
  await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });