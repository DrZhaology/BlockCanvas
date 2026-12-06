// 标签栏交互探针（v0.4.7 第 12 批）：长按拖动排序 / 动作按钮让位 / 页标签分裂入场 / 返回不闪
//
// 单独一个探针而不是塞进 probe-v047-pages：那边是一条 600 多行的长链路，跑到最后窗口已被
// 改成手机尺寸并停在会话页，再想测"横屏标签条拖动"要先还原一堆状态 —— 与其互相纠缠，
// 不如开一个新的窗口只测这四件事：
//   ① 长按 180ms 进入拖动（有 is-dragging 反馈），拖动时其他标签让位（is-shifting），松手后顺序真的变；
//   ② 「新建 / 返回首页」按钮跟随最后一张卡片移动（有 transform 过渡 + FLIP）；
//   ③ 进入多页时页面标签按序号错开、播「分裂展开」动画；
//   ④ 返回时页面卡片先播「收起」（和标签飞回同屏，所以不闪）。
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
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  PASS ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail += 1; console.log('  FAIL ' + name + '  [' + (extra ?? '') + ']'); }
};

const DATA_DIR = resolve(tmpdir(), 'bc-tabdrag-probe');

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_NO_FOCUS: '1', BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--disable-gpu', '--disable-software-rasterizer', '--no-sandbox'],
    cwd: ROOT, executablePath: electronPath, env
  });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1000);

  // 开三个标签，方便拖动
  for (let i = 0; i < 2; i += 1) {
    await win.locator('.tab-add-inline').click();
    await sleep(420);
  }
  const count = await win.evaluate(() => document.querySelectorAll('.tab-strip .tab-item').length);
  ok('准备：有 3 个标签可拖', count === 3, String(count));

  // ① 长按 → 拖动 → 松手
  const orderBefore = await win.evaluate(() => window.__tabStore.getState().tabs.map((t) => t.name).join(','));
  const box = await win.locator('.tab-strip .tab-item').first().boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await win.mouse.move(cx, cy);
  await win.mouse.down();
  await sleep(120);
  const early = await win.evaluate(() => !!document.querySelector('.tab-item.is-dragging'));
  ok('长按不到 180ms 还没进入拖动（不会误触）', early === false);
  await sleep(180);
  const dragging = await win.evaluate(() => !!document.querySelector('.tab-item.is-dragging'));
  ok('长按 300ms 后进入拖动状态（有抬起反馈）', dragging === true);
  await win.mouse.move(cx + 260, cy, { steps: 12 });
  await sleep(200);
  const shifting = await win.evaluate(() => document.querySelectorAll('.tab-item.is-shifting').length);
  ok('拖动时其他标签按落点让位（不是只画插入标记）', shifting >= 1, `shifting=${shifting}`);
  await win.mouse.up();
  await sleep(500);
  const orderAfter = await win.evaluate(() => window.__tabStore.getState().tabs.map((t) => t.name).join(','));
  ok('松手后顺序真的变了', orderAfter !== orderBefore, `${orderBefore} → ${orderAfter}`);
  ok('拖动标记已清掉', await win.evaluate(() => !document.querySelector('.tab-item.is-dragging')));

  // ② 动作按钮跟随最后一张卡片（FLIP + transform 过渡）
  const actionsCss = await win.evaluate(() => {
    const el = document.querySelector('.tab-strip-actions');
    return el ? getComputedStyle(el).transitionProperty : '';
  });
  ok('新建/返回首页按钮有 transform 过渡', actionsCss.includes('transform'), actionsCss);
  const follow = await win.evaluate(() => {
    const strip = document.querySelector('.tab-strip');
    const acts = document.querySelector('.tab-strip-actions');
    const tabs = [...document.querySelectorAll('.tab-strip .tab-item')];
    if (!acts || !tabs.length) return null;
    const last = tabs[tabs.length - 1].getBoundingClientRect();
    const a = acts.getBoundingClientRect();
    return { gap: Math.round(a.left - last.right), inStrip: !!acts.closest('.tab-strip') };
  });
  ok('按钮紧跟最后一张卡片（且就在标签条里）', Boolean(follow) && follow.inStrip && follow.gap <= 12, JSON.stringify(follow));

  // ③ 进入多页：页面标签「分裂展开」+ 返回按钮入场
  await win.locator('.tab-item.active .tab-pages-badge').first().click({ force: true });
  await sleep(450);
  await win.locator('.bc-multipage-actions button', { hasText: '转为多页项目' }).first().click();
  await sleep(700);
  const burst = await win.evaluate(() => {
    const c = document.querySelector('.page-cards-strip .page-card');
    if (!c) return null;
    const cs = getComputedStyle(c);
    const back = document.querySelector('.page-cards-back');
    return {
      name: cs.animationName,
      delay: cs.animationDelay,
      seq: c.style.getPropertyValue('--i'),
      backAnim: back ? getComputedStyle(back).animationName : ''
    };
  });
  ok('页标签播「分裂展开」动画（按序号错开）', Boolean(burst) && burst.name.includes('bcPageTabBurst'), JSON.stringify(burst));
  ok('返回按钮也有进入动画', Boolean(burst) && burst.backAnim.length > 0, burst && burst.backAnim);
  ok('多页标识不在返回按钮上（避免误点）',
    await win.evaluate(() => !document.querySelector('.page-cards-back .tab-pages-badge')
      && !!document.querySelector('.page-cards-info .tab-pages-badge')));

  // ④ 返回：卡片先播「收起」（与标签飞回同屏 → 不闪）
  const sawLeaving = await win.evaluate(() => new Promise((resolve) => {
    let hit = false;
    const mo = new MutationObserver(() => {
      if (document.querySelector('.page-cards.is-leaving')) hit = true;
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    document.querySelector('.page-cards-back')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    setTimeout(() => { mo.disconnect(); resolve(hit); }, 700);
  }));
  ok('返回时页面卡片先播「收起」（不会先变一下再闪）', sawLeaving === true);

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  console.log(`\n===== 标签栏交互：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });