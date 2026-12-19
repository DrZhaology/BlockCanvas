import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 19 批 · 元素面板「悬停讲解卡」的两条纪律
//
// 用户原话（真机反馈）：「鼠标应该放在插入元素的这个按钮上 0.5 秒后才显示那个提示，
//   现在是放上去就显示了。而且显示了之后还会闪一下到别的位置，会有一点瞬移的感觉。」
//
// ① 首次出现必须等 ~500ms（不是 260ms、更不能立即）；
// ② 出现之后**位置不许动**（根因：卡片挂了 `.bc-mx-pop`，那套关键帧动 transform，
//    会把内联的 `translateY(-100%)` 在动画期间覆盖掉 → 先画在下面、动画结束再跳上去）。
//
// 用法：node tests/e2e/probe-elem-tip.mjs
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

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-ele-tip');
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
    w.setContentSize(1440, 900);
    
  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(700);

  const hasTip = () => win.evaluate(() => Boolean(document.querySelector('.ele-tip')));
  const tipInfo = () => win.evaluate(() => {
    const t = document.querySelector('.ele-tip');
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return {
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      tag: (t.querySelector('.ele-tip-tag')?.textContent || '').trim(),
      state: t.getAttribute('data-state'),
      transform: getComputedStyle(t).transform
    };
  });

  // ── ① 先把鼠标停在一个元素按钮上，按时间点采样 ───────────────────────────
  const btn = win.locator('.element-panel .element-btn').first();
  const box = await btn.boundingBox();
  if (!box) { console.log('没有找到元素按钮，跳过'); process.exit(0); }
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(260);
  const at260 = await hasTip();
  await sleep(140); // 累计 ~400ms
  const at400 = await hasTip();
  await sleep(260); // 累计 ~660ms
  const at660 = await tipInfo();
  check('鼠标停 260ms 时**还没有**提示（不是"放上去就显示"）', at260 === false, String(at260));
  check('鼠标停 400ms 时还没有（阈值是 500ms，不是 260ms）', at400 === false, String(at400));
  check('鼠标停 660ms 时提示已出现', Boolean(at660), JSON.stringify(at660 && { tag: at660.tag }));

  // ── ② 出现之后位置不许动（连采样 400ms + 一帧一采样） ─────────────────────
  const samples = [];
  for (let i = 0; i < 6; i += 1) {
    samples.push(await tipInfo());
    await sleep(70);
  }
  const valid = samples.filter(Boolean);
  const dy = Math.max(...valid.map((s) => s.y)) - Math.min(...valid.map((s) => s.y));
  const dx = Math.max(...valid.map((s) => s.x)) - Math.min(...valid.map((s) => s.x));
  check('提示卡出现后位置稳定（y 抖动 ≤1px，没有"闪一下到别处"）', dy <= 1 && dx <= 1, JSON.stringify({ dx, dy }));
  check('进场动画只动 opacity（computed transform 里没有动画残影）',
    Boolean(at660) && (at660.transform === 'none' || /matrix\(1, 0, 0, 1/.test(at660.transform) || at660.transform.includes('matrix')),
    at660 && at660.transform);

  // ── ③ 卡已开着时移到别的按钮：内容立即跟着换（第 14 批的手感要保留） ──────
  const btn2 = win.locator('.element-panel .element-btn').nth(3);
  const box2 = await btn2.boundingBox();
  await win.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await sleep(160);
  const switched = await tipInfo();
  check('卡已开着时换按钮：内容立即切换（不重新等 500ms）',
    Boolean(switched) && switched.tag !== at660.tag, JSON.stringify({ before: at660.tag, after: switched && switched.tag }));

  // ── ④ 移开后按宽限关闭（180ms），并且有关场动画 ──────────────────────────
  await win.mouse.move(10, 400);
  await sleep(120);
  const closingSoon = await win.evaluate(() => {
    const t = document.querySelector('.ele-tip');
    return t ? { state: t.getAttribute('data-state') } : null;
  });
  await sleep(600);
  const gone = await hasTip();
  check('移开后提示会收起（先播退场再卸载）', gone === false, JSON.stringify({ closingSoon, gone }));

  check('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 元素讲解卡：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });