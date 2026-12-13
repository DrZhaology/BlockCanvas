// v0.4.7 第 19 批 · 选中框的 GPU 纪律
//
// 用户实测（原话）：「选中元素的时候，那个橙色的闪烁选中框会非常消耗 GPU，基本能把 GPU
// 吃到 70%，这还只是选中了一个元素的情况下。之前我认为放视频特别消耗 GPU 其实是因为
// 刚好选中了，然后那个选中框又特别吃 GPU，导致了我的误解。」
//
// 根因：第 47 批的呼吸动画动的是 `filter: drop-shadow(...)` —— 每一帧都要把整块元素
// （含图片/视频帧）连阴影重新栅格化，元素越大越贵。
//
// 这条探针**断言机制**而不是"帧时间"：
//   ① 帧时间在本探针环境里不可靠（窗口不聚焦时动画总督会暂停装饰动画，量出来永远是 0 开销）；
//   ② "你动的是不是合成器属性"是确定的、可断言的，而且正是这次修复的要害。
//
// 用法：node tests/e2e/probe-perf-select.mjs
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
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-perf-sel');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_NO_FOCUS: '1', BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(1440, 900);
    w.center();
  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(600);

  // 造一个大元素（模拟"整块铺满画布"，是最坏情况）+ 一个小元素
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('img', st.scene.root.id);
    const big = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().updateStyle(big, { width: '760px', height: '520px' });
  });
  await sleep(400);

  // ── ① 选中态：动的是 outline，不是 filter ────────────────────────────────
  const sel = await win.evaluate(() => {
    const el = document.querySelector('.canvas [data-bc-sel="1"]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      animationName: cs.animationName,
      filter: cs.filter,
      outlineWidth: cs.outlineWidth,
      outlineColor: cs.outlineColor,
      outlineOffset: cs.outlineOffset,
      seln: el.getAttribute('data-bc-seln')
    };
  });
  check('选中元素挂着第 19 批的呼吸动画（bcSelBreath）',
    Boolean(sel) && sel.animationName.includes('bcSelBreath'), JSON.stringify(sel && sel.animationName));
  check('选中元素**不再有** filter（去掉 drop-shadow 栅格化）',
    Boolean(sel) && (sel.filter === 'none' || sel.filter === ''), sel && sel.filter);
  check('橙色 2px 框还在（视觉没丢）',
    Boolean(sel) && parseFloat(sel.outlineWidth) >= 1.9, sel && sel.outlineWidth);

  // ── ② 呼吸关键帧只许动 outline-* ─────────────────────────────────────────
  const kf = await win.evaluate(() => {
    const anims = document.getAnimations();
    const out = [];
    for (const a of anims) {
      const eff = a.effect;
      const target = eff && eff.target;
      const inCanvas = Boolean(target && target.closest && target.closest('.canvas'));
      if (!inCanvas) continue;
      const frames = eff.getKeyframes ? eff.getKeyframes() : [];
      const props = new Set();
      for (const f of frames) for (const k of Object.keys(f)) props.add(k);
      out.push({ name: a.animationName || '', props: [...props] });
    }
    return out;
  });
  const breath = kf.find((x) => x.name.includes('bcSelBreath'));
  // ⚠ getKeyframes() 会带 offset / easing / composite / computedOffset 这几个元数据键，
  //   不是"被动画的属性"，必须排除，否则永远红。
  const META = new Set(['offset', 'easing', 'composite', 'computedOffset']);
  const badProps = breath ? breath.props.filter((p) => !META.has(p) && !/^outline/.test(p)) : ['no-animation'];
  check('呼吸关键帧里没有任何"要重画整块"的属性（只允许 outline-*）',
    Boolean(breath) && badProps.length === 0,
    JSON.stringify({ name: breath && breath.name, props: breath && breath.props }));

  // ── ③ 行内合并外框：只动 opacity ─────────────────────────────────────────
  const frame = await win.evaluate(() => {
    const el = document.querySelector('.canvas-inline-sel');
    if (!el) return null;
    const anims = el.getAnimations();
    const props = new Set();
    for (const a of anims) {
      const frames = a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : [];
      for (const f of frames) for (const k of Object.keys(f)) props.add(k);
    }
    return { filter: getComputedStyle(el).filter, props: [...props], has: anims.length };
  });
  // 没有行内元素选中时 frame 为 null —— 这时跳过，不算失败
  check('行内合并外框（若存在）只动 opacity，且没有 filter',
    frame === null || (!frame.props.filter((p) => !/^(opacity|offset|easing|composite|computedOffset)$/.test(p)).length
      && (frame.filter === 'none' || frame.filter === '')),
    JSON.stringify(frame));

  // ── ④ 全表防线：任何 @keyframes 都不许动 filter ──────────────────────────
  const filterKf = await win.evaluate(() => {
    const bad = [];
    for (const sheet of [...document.styleSheets]) {
      let rules = [];
      try { rules = [...sheet.cssRules]; } catch { continue; }
      for (const r of rules) {
        if (r.type !== CSSRule.KEYFRAMES_RULE) continue;
        for (const k of [...r.cssRules]) {
          const text = k.style && k.style.cssText ? k.style.cssText : '';
          if (/(^|;)\s*filter\s*:/.test(text)) bad.push(`${r.name}@${k.keyText}`);
        }
      }
    }
    return bad;
  });
  check('没有任何 @keyframes 在动 filter（防以后再加回来）',
    filterKf.length === 0, filterKf.slice(0, 3).join(' | '));

  // ── ⑤ >5 个选中：一律不动画（第 47 批的"防卡顿"口径要留着） ───────────────
  const many = await win.evaluate(async () => {
    const st = window.__sceneStore.getState();
    for (let i = 0; i < 6; i += 1) st.addElement('div', st.scene.root.id);
    await new Promise((r) => setTimeout(r, 200));
    const ids = window.__sceneStore.getState().scene.root.children
      .filter((c) => c.type === 'div' || c.type === 'img')
      .map((c) => c.id);
    window.__sceneStore.getState().selectMany(ids);
    await new Promise((r) => setTimeout(r, 200));
    const nodes = [...document.querySelectorAll('.canvas [data-bc-sel="1"]')];
    return {
      count: nodes.length,
      anims: nodes.map((n) => getComputedStyle(n).animationName),
      filters: nodes.map((n) => getComputedStyle(n).filter)
    };
  });
  check('多于 5 个选中时一律不跑动画（防卡顿口径保留）',
    many.count > 5 && many.anims.every((n) => n === 'none') && many.filters.every((f) => f === 'none' || f === ''),
    JSON.stringify({ count: many.count, anims: [...new Set(many.anims)], filters: [...new Set(many.filters)] }));

  check('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 选中框性能纪律：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });