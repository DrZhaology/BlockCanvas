import './quiet-window.mjs'; // 唯一安静开关（BC_NO_FOCUS=1）
// v0.4.7 打磨批（第 2 轮）· 面板宽高拖手：鼠标走原样、触摸才出小横条
//
// 用户原话：
//   「左 下 右 的菜单一个扁长方形圆角的调整宽高的这个滑块只有触屏的时候用、显示，
//     鼠标的时候不显示，还用原来的。并且位置放的不太好，同时交互动画做一下。
//     图片1 中，这个滑块还会和里面的内容重叠。」
//
// 断言：
//   ① 鼠标档（data-input-now=pointer）：小横条不可见（opacity 0），拖手仍是原来的 6px 整条边；
//   ② 触摸档（data-input-now=touch）：拖手在布局里只占 ~10px 细条，小横条可见，
//      **不与面板内容重叠**（条在面板外侧，pill 不压 right-pane 正文）；
//   ③ 触摸拖小横条 → 右 / 底 / 左三块面板尺寸都真的变。
// 用法：node tests/e2e/probe-v047-touch-resize.mjs（先 npx electron-vite build）
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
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

const boxOf = async (win, sel) => win.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, right: r.right, bottom: r.bottom };
}, sel);

/** 让 useActiveInput 记住"这次是手指"（真实触摸屏上由 touch 事件本身触发，这里合成一个） */
const markTouch = (win) => win.evaluate(() => {
  const ev = new PointerEvent('pointermove', {
    pointerId: 90, pointerType: 'touch', isPrimary: true, clientX: 640, clientY: 400,
    bubbles: true, cancelable: true
  });
  window.dispatchEvent(ev);
});
const markMouse = (win) => win.evaluate(() => {
  const ev = new PointerEvent('pointermove', {
    pointerId: 91, pointerType: 'mouse', isPrimary: true, clientX: 640, clientY: 400,
    bubbles: true, cancelable: true
  });
  window.dispatchEvent(ev);
});

const touchDrag = async (win, from, to) => {
  await win.evaluate(({ fx, fy, tx, ty }) => {
    const target = document.elementFromPoint(fx, fy) || document.body;
    const mk = (type, x, y) => new PointerEvent(type, {
      pointerId: 21, pointerType: 'touch', isPrimary: true, button: 0,
      buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true
    });
    target.dispatchEvent(mk('pointerdown', fx, fy));
    const steps = 6;
    for (let i = 1; i <= steps; i += 1) {
      document.dispatchEvent(mk('pointermove', fx + ((tx - fx) * i) / steps, fy + ((ty - fy) * i) / steps));
    }
    document.dispatchEvent(mk('pointerup', tx, ty));
  }, from);
};

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-touch-resize');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setMinimumSize(300, 400);
    w.setContentSize(1400, 900);
  });
  await win.waitForSelector('.empty-home', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(500);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setEmulatedMedia', {
    media: 'screen',
    features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }]
  });
  await sleep(400);
  await ensureEditor(win);
  await win.waitForSelector('.workspace', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(700);

  const readStyle = () => win.evaluate(() => {
    const pick = (s) => {
      const strip = document.querySelector(s);
      const h = strip?.querySelector('.panel-resizer-handle');
      if (!strip || !h) return null;
      const cs = getComputedStyle(strip); const hs = getComputedStyle(h);
      const r = h.getBoundingClientRect();
      return { pe: cs.pointerEvents, opacity: hs.opacity, w: Math.round(r.width), h: Math.round(r.height), right: r.right, left: r.left };
    };
    return {
      inputNow: document.querySelector('.app')?.getAttribute('data-input-now') ?? null,
      right: pick('.right-pane-wrap .panel-resizer-vertical'),
      bottom: pick('.canvas-area .panel-resizer-horizontal')
    };
  });

  // ── ① 鼠标档：小横条隐藏，整条拖手仍在 ────────────────────────────────
  await markMouse(win);
  await sleep(350);
  const mouseMode = await readStyle();
  check('鼠标档：data-input-now=pointer', mouseMode.inputNow === 'pointer', String(mouseMode.inputNow));
  check('鼠标档：小横条不可见（opacity 0）且拖手仍吃指针事件（原来的整条边可拖）',
    Boolean(mouseMode.right) && Number(mouseMode.right.opacity) < 0.05 && mouseMode.right.pe !== 'none',
    JSON.stringify(mouseMode.right));

  // ── ② 触摸档：小横条出现、拖手只占细条、不与面板内容重叠 ───────────────
  await markTouch(win);
  await sleep(400);
  const touchMode = await readStyle();
  const paneBox = await boxOf(win, '.right-pane');
  check('触摸档：data-input-now=touch', touchMode.inputNow === 'touch', String(touchMode.inputNow));
  check('触摸档：小横条可见（opacity→1）且是细长圆角条',
    Boolean(touchMode.right) && Number(touchMode.right.opacity) > 0.8 && touchMode.right.w <= 12 && touchMode.right.h <= 60,
    JSON.stringify(touchMode.right));
  check('触摸档：小横条不压在右侧面板正文上（pill 右缘 ≤ 面板左缘 +1px）',
    Boolean(touchMode.right) && Boolean(paneBox) && touchMode.right.right <= paneBox.x + 1,
    JSON.stringify({ pillRight: touchMode.right && touchMode.right.right, paneLeft: paneBox && paneBox.x }));

  // ── ③ 触摸拖动 → 右 / 底 / 左 面板尺寸变化 ────────────────────────────
  const readVars = () => win.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.workspace'));
    return {
      left: parseInt(cs.getPropertyValue('--bc-left-width')) || 0,
      right: parseInt(cs.getPropertyValue('--bc-right-width')) || 0,
      bottom: parseInt(cs.getPropertyValue('--bc-bottom-height')) || 0
    };
  });
  const before0 = await readVars();
  const rightPill = await boxOf(win, '.right-pane-wrap .panel-resizer-vertical .panel-resizer-handle');
  if (rightPill) await touchDrag(win, { fx: rightPill.cx, fy: rightPill.cy, tx: rightPill.cx - 60, ty: rightPill.cy });
  await sleep(300);
  const afterRight = await readVars();
  check('触摸拖右栏小横条 → 右栏宽度变化',
    Boolean(rightPill) && afterRight.right !== before0.right,
    `${JSON.stringify(before0)} → ${JSON.stringify(afterRight)}`);

  const beforeBottom = await readVars();
  const bottomPill = await boxOf(win, '.canvas-area .panel-resizer-horizontal .panel-resizer-handle');
  if (bottomPill) await touchDrag(win, { fx: bottomPill.cx, fy: bottomPill.cy, tx: bottomPill.cx, ty: bottomPill.cy - 60 });
  await sleep(300);
  const afterBottom = await readVars();
  check('触摸拖底栏小横条 → 底栏高度变化',
    Boolean(bottomPill) && afterBottom.bottom !== beforeBottom.bottom,
    `${JSON.stringify(beforeBottom)} → ${JSON.stringify(afterBottom)}`);

  // 切左侧布局（布局是模块级单例，写 localStorage 后重载）
  await win.evaluate(() => { try { localStorage.setItem('bc-layout', JSON.stringify('left')); } catch { /* ignore */ } });
  await win.reload();
  await sleep(1200);
  if (await win.locator('.empty-home').count()) { await ensureEditor(win); }
  try { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); } catch { /* ignore */ }
  await win.waitForSelector('.workspace', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(600);
  await markTouch(win);
  await sleep(400);
  const leftPill = await boxOf(win, '.elem-pane-wrap .panel-resizer-left .panel-resizer-handle');
  const beforeLeft = await readVars();
  if (leftPill) await touchDrag(win, { fx: leftPill.cx, fy: leftPill.cy, tx: leftPill.cx - 40, ty: leftPill.cy });
  await sleep(300);
  const afterLeft = await readVars();
  check('切左侧布局后，触摸拖左栏小横条 → 左栏宽度变化',
    Boolean(leftPill) && afterLeft.left !== beforeLeft.left,
    `${JSON.stringify(beforeLeft)} → ${JSON.stringify(afterLeft)}`);

  check('无 page 错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  console.log(`\n===== 触摸拖手（第 2 轮）：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
