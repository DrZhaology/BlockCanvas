import './quiet-window.mjs';
// v0.4.7 第 5 轮截图：新嵌入弹窗（分类 / 平台 / 配置）+ 画布真实渲染嵌入 + 属性面板宽高比双输入
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-shots-r5');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  const OUT = resolve(ROOT, 'tests/e2e/shots-b23');
  mkdirSync(OUT, { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 940); });
  await win.waitForSelector('.empty-home', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(500);
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(700);

  const openEmbed = async () => {
    await win.locator('.bc-titlebar-menu-btn', { hasText: '功能' }).click();
    await sleep(250);
    await win.locator('.web-menu-pop .web-menu-item', { hasText: '嵌入第三方应用' }).click();
    await win.waitForSelector('.embed-dlg', { timeout: 10000 });
    await sleep(400);
  };

  await openEmbed();
  await win.screenshot({ path: join(OUT, 'r5-embed-catalog.png') });

  await win.locator('.embed-cat', { hasText: '视频平台' }).click();
  await sleep(300);
  await win.screenshot({ path: join(OUT, 'r5-embed-platforms.png') });

  await win.locator('.embed-plat', { hasText: '哔哩哔哩' }).click();
  await sleep(300);
  await win.locator('.embed-dlg-form .embed-field input').first().fill('BV1GJ411x7h7');
  await sleep(300);
  await win.screenshot({ path: join(OUT, 'r5-embed-config.png') });

  // 关闭弹窗
  await win.locator('.embed-dlg-x').click();
  await sleep(400);

  // 造一个"能看见"的嵌入：srcdoc 简单页面，验证画布真的渲染出画面（CSP 修复）
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('iframe');
    const s2 = window.__sceneStore.getState();
    const id = s2.scene.selectedId;
    const doc = '<!doctype html><meta charset="utf-8"><div style="height:100%;display:flex;align-items:center;justify-content:center;font:700 28px sans-serif;color:#1e88e5;background:linear-gradient(135deg,#e8f1ff,#d6f5e9)">嵌入内容 · 画布已渲染</div>';
    s2.setNodeAttr(id, 'srcdoc', doc);
    s2.updateStyle(id, { aspectRatio: '16 / 9' });
  });
  await sleep(1200);
  const canvasArea = await win.locator('.canvas').first().boundingBox().catch(() => null);
  if (canvasArea) {
    await win.screenshot({ path: join(OUT, 'r5-canvas-preview.png'), clip: { x: canvasArea.x, y: canvasArea.y, width: Math.min(900, canvasArea.width), height: Math.min(520, canvasArea.height) } });
  }

  // 属性面板：宽高比双输入
  await win.locator('.tab-btn', { hasText: '属性' }).click().catch(() => {});
  await sleep(400);
  await win.evaluate(() => {
    const open = !!document.querySelector('.add-prop-trigger') || document.querySelectorAll('.prop-row[data-prop-key]').length > 0;
    if (!open) {
      const btn = [...document.querySelectorAll('.inspector-sec-head')].find((b) => /CSS 样式属性/.test(b.textContent || ''));
      if (btn) btn.click();
    }
  });
  await sleep(600);
  const ar = win.locator('.prop-row[data-prop-key="aspectRatio"]').first();
  if (await ar.count()) {
    await ar.scrollIntoViewIfNeeded().catch(() => {});
    await sleep(200);
    await ar.screenshot({ path: join(OUT, 'r5-aspect-ratio.png') }).catch(async () => {
      await win.screenshot({ path: join(OUT, 'r5-aspect-ratio.png') });
    });
  }

  console.log('shots done →', OUT);
  await app.close();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
