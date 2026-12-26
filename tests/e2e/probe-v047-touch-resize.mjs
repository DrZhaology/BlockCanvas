import './quiet-window.mjs'; // 唯一安静开关（BC_NO_FOCUS=1）
// v0.4.7 打磨批 · 触摸设备改面板宽高（边缘中心小横条）探针
//
// 用户原话：「触摸的时候……无法调整下方、右侧、左侧菜单的宽度、高度。改成下面的逻辑：
//   检测到触屏，菜单栏就边缘中心显示一个圆角的小横条，只有点击这里然后拖动才可以改宽高。」
//
// 断言：
//   ① 触摸设备（data-touch=1）：水平/垂直拖手的整条区域不再吃事件（pointer-events:none），
//      但中心小横条吃事件（pointer-events:auto）、尺寸合理、位于边缘中心；
//   ② 按住小横条用触摸事件拖动 → 对应面板宽度/高度真的变了（左 / 右 / 底各一条）。
// 用法：node tests/e2e/probe-v047-touch-resize.mjs（先 npx electron-vite build）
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

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

const boxOf = async (win, sel) => win.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
}, sel);

/** 用 pointerType:'touch' 的指针事件从上往下拖（真实触摸手柄走的是同一套 pointer 事件） */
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
  await sleep(600);
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setEmulatedMedia', {
    media: 'screen',
    features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }]
  });
  await sleep(500);
  await ensureEditor(win);
  await win.waitForSelector('.workspace', { timeout: 20000 });
  await sleep(700);

  const touchOn = await win.evaluate(() => document.querySelector('.app')?.getAttribute('data-touch'));
  check('准备：设备处于触摸能力（data-touch=1）', touchOn === '1', `data-touch=${touchOn}`);

  // ① 整条拖手不再吃事件，只有中心小横条吃
  const style = await win.evaluate(() => {
    const pick = (s) => {
      const strip = document.querySelector(s);
      const h = strip?.querySelector('.panel-resizer-handle');
      if (!strip || !h) return null;
      const cs = getComputedStyle(strip); const hs = getComputedStyle(h);
      const r = h.getBoundingClientRect();
      return {
        stripPE: cs.pointerEvents, handlePE: hs.pointerEvents,
        w: Math.round(r.width), h: Math.round(r.height),
        bg: hs.backgroundColor
      };
    };
    return {
      left: pick('.elem-pane-wrap .panel-resizer-left'),
      right: pick('.right-pane-wrap .panel-resizer-vertical'),
      bottom: pick('.canvas-area .panel-resizer-horizontal')
    };
  });
  const present = [style.right, style.bottom].filter(Boolean);
  check('整条拖手 pointer-events:none（不再"随便点到边就能拖"）',
    present.length === 2 && present.every((s) => s.stripPE === 'none'), JSON.stringify(style));
  check('中心小横条 pointer-events:auto 且是圆角小条（不是细如发丝）',
    present.length === 2 && present.every((s) => s.handlePE === 'auto' && s.w <= 70 && s.h <= 70 && Math.min(s.w, s.h) >= 16),
    JSON.stringify(style));

  // ② 拖右/底两条小横条 → 对应尺寸变化（默认是底部布局，左栏拖手此时不渲染）
  const readVars = () => win.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.workspace'));
    return {
      left: parseInt(cs.getPropertyValue('--bc-left-width')) || 0,
      right: parseInt(cs.getPropertyValue('--bc-right-width')) || 0,
      bottom: parseInt(cs.getPropertyValue('--bc-bottom-height')) || 0
    };
  });
  const before0 = await readVars();
  const rightHandle = await boxOf(win, '.right-pane-wrap .panel-resizer-vertical .panel-resizer-handle');
  if (rightHandle) {
    await touchDrag(win, { fx: rightHandle.cx, fy: rightHandle.cy, tx: rightHandle.cx - 60, ty: rightHandle.cy });
  }
  await sleep(300);
  const afterRight = await readVars();
  check('拖动右栏边缘小横条 → 右栏宽度变化',
    Boolean(rightHandle) && afterRight.right !== before0.right,
    `${JSON.stringify(before0)} → ${JSON.stringify(afterRight)}`);

  const beforeBottom = await readVars();
  const bottomHandle = await boxOf(win, '.canvas-area .panel-resizer-horizontal .panel-resizer-handle');
  if (bottomHandle) {
    await touchDrag(win, { fx: bottomHandle.cx, fy: bottomHandle.cy, tx: bottomHandle.cx, ty: bottomHandle.cy - 60 });
  }
  await sleep(300);
  const afterBottom = await readVars();
  check('拖动底栏边缘小横条 → 底栏高度变化',
    Boolean(bottomHandle) && afterBottom.bottom !== beforeBottom.bottom,
    `${JSON.stringify(beforeBottom)} → ${JSON.stringify(afterBottom)}`);

  // ③ 切到左侧布局（写 localStorage 后重载，布局是模块级单例）再测左栏拖手
  await win.evaluate(() => { try { localStorage.setItem('bc-layout', JSON.stringify('left')); } catch { /* ignore */ } });
  await win.reload();
  await sleep(1200);
  if (await win.locator('.empty-home').count()) { await ensureEditor(win); }
  try { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); } catch { /* ignore */ }
  await win.waitForSelector('.workspace', { timeout: 20000 });
  await sleep(900);
  const leftHandle = await boxOf(win, '.elem-pane-wrap .panel-resizer-left .panel-resizer-handle');
  const beforeLeft = await readVars();
  if (leftHandle) {
    await touchDrag(win, { fx: leftHandle.cx, fy: leftHandle.cy, tx: leftHandle.cx - 60, ty: leftHandle.cy });
  }
  await sleep(300);
  const afterLeft = await readVars();
  check('切到左侧布局后，拖动左栏边缘小横条 → 左栏宽度变化',
    Boolean(leftHandle) && afterLeft.left !== beforeLeft.left,
    `${JSON.stringify(beforeLeft)} → ${JSON.stringify(afterLeft)}`);

  check('无 page 错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  console.log(`\n===== 触摸拖手：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
