import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 19 批 · 视觉留证（选中框去掉滤镜后的观感 + 讲解卡不瞬移）
// 用法：node tests/e2e/shots-b19.mjs  → tests/e2e/shots-b19/
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, writeFileSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = resolve(ROOT, 'tests/e2e/shots-b19');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-shots-b19');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'cache', 'assets'), { recursive: true });
  writeFileSync(resolve(DATA_DIR, 'cache', 'assets', 'pic.png'), PNG);
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1440, 900);  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(700);

  // 一张大图 + 选中（最坏情况：铺满画布的图片）
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('img', st.scene.root.id);
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().updateStyle(id, { width: '820px', height: '520px' });
  });
  await sleep(500);
  await win.screenshot({ path: resolve(OUT, '19-selbox.png'), timeout: 20000 }).catch(() => {});
  console.log('shot 19-selbox');

  // 讲解卡：悬停到第 1 个元素按钮，等它出现后再截
  const btn = win.locator('.element-panel .element-btn').first();
  await btn.scrollIntoViewIfNeeded().catch(() => {});
  const box = await btn.boundingBox();
  console.log('btn box', JSON.stringify(box));
  if (box) {
    // 先移开、再移进去：确保产生一次真正的 mouseenter（原地 move 不触发）
    await win.mouse.move(5, 400);
    await sleep(60);
    await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(760);
    console.log('has tip', await win.evaluate(() => Boolean(document.querySelector('.ele-tip'))));
    const clip = await win.evaluate(() => {
      const t = document.querySelector('.ele-tip');
      if (!t) return null;
      const r = t.getBoundingClientRect();
      return { x: Math.max(0, r.x - 70), y: Math.max(0, r.y - 60), width: r.width + 90, height: r.height + 90 };
    });
    if (clip) {
      await win.screenshot({ path: resolve(OUT, '19-ele-tip.png'), clip, timeout: 20000 }).catch(() => {});
      console.log('shot 19-ele-tip');
    }
  }

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('\n输出目录：tests/e2e/shots-b19/');
}

main().catch((e) => { console.error(e); process.exit(1); });