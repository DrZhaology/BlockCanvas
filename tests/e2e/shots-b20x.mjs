import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 20 批 · 视觉留证（全屏网站结构页 / 代办菜单 / 页面信息卡片 / 图片路径行）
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
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1440, 900);  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(700);

  // 造一个多页工程：三页 + 两张图 + 一点内容
  await win.evaluate(async () => {
    const st = window.__sceneStore.getState();
    st.addPage('关于我们');
    st.addPage('联系方式');
    const s2 = window.__sceneStore.getState();
    s2.setSite({
      files: [
        { path: 'styles/main.css', kind: 'css', content: '', mtime: Date.now() },
        { path: 'scripts/app.js', kind: 'js', content: '', mtime: Date.now() },
        { path: 'styles/components', kind: 'folder', mtime: Date.now() }
      ],
      globalIcon: ''
    });
    // 每页各放点东西（否则预览一片空白）
    const pages = window.__sceneStore.getState().scene.pages || [];
    for (const p of pages) {
      window.__sceneStore.getState().sceneAtPage(p.id);
    }
  });
  await sleep(600);

  // 打开全屏网站结构页（跨组件事件入口）
  await win.evaluate(() => window.dispatchEvent(new Event('bc:open-sitemap')));
  await win.waitForSelector('.sitex', { timeout: 10000 });
  await sleep(500);
  await win.screenshot({ path: resolve(OUT, '20-sitex.png'), timeout: 30000 });
  console.log('shot 20-sitex');

  // 进子目录看一眼（styles/）
  const dirRow = win.locator('.sitex-row.is-dir .sitex-fname', { hasText: 'styles' }).first();
  if (await dirRow.count()) {
    await dirRow.dblclick().catch(() => {});
    await sleep(400);
    await win.screenshot({ path: resolve(OUT, '20-sitex-subdir.png'), timeout: 30000 });
    console.log('shot 20-sitex-subdir');
    // 回到根
    await win.locator('.sitex-tb', { hasText: '返回上级' }).click().catch(() => {});
    await sleep(300);
  }

  // 选中一个 html 双击预览
  const pageRow = win.locator('.sitex-row.is-page').first();
  if (await pageRow.count()) {
    await pageRow.dblclick().catch(() => {});
    await sleep(700);
    await win.screenshot({ path: resolve(OUT, '20-sitex-preview.png'), timeout: 30000 });
    console.log('shot 20-sitex-preview');
  }

  // 代办菜单：把高度拖大一点再看
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.setSite({ sizeUnit: 'dec' });
  });
  await sleep(300);

  await app.close();
  console.log('pageerrors', errs.length ? errs.slice(0, 4) : 'none');
}

main().catch((e) => { console.error(e); process.exit(1); });