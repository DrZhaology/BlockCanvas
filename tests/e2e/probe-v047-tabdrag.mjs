import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 标签栏交互探针（v0.4.7 第 12 批 → 第 13 批重写）
//
// 单独一个探针而不是塞进 probe-v047-pages：那边是一条 600 多行的长链路，跑到最后窗口已被
// 改成手机尺寸并停在会话页，再想测"横屏标签条拖动"要先还原一堆状态 —— 与其互相纠缠，
// 不如开一个新的窗口只测这几件事：
//   ① 项目标签长按拖动：跟手（真的有 translateX）、浮在别的标签之上（z-index）、其他标签让位、松手真的换位；
//   ② 「新建 / 返回首页」按钮跟随最后一张卡片移动（transform 过渡 + FLIP）；
//   ③ 进入多页的三档顺序：其他标签下沉 → 多页标签分裂成页标签 → 返回/＋ 淡入；
//   ④ 页面标签也能长按拖动排序（第 13 批新增）；
//   ⑤ 退出多页的三档顺序：返回/＋ 淡出 → 页面聚合 → 其他标签升回。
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

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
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
  // 第 20 批：长按门槛 180ms → 500ms，且"按下不动"不再算拖动（用户报的"点一下切标签留黑阴影"）
  await sleep(320);
  const early = await win.evaluate(() => !!document.querySelector('.tab-item.is-dragging'));
  ok('长按不到 500ms 还没进入拖动（点一下不会留黑阴影）', early === false);
  await sleep(320);
  const armedNoMove = await win.evaluate(() => !!document.querySelector('.tab-item.is-dragging'));
  ok('长按够 500ms 但指针没动 → 仍然不算拖动（只武装、不抬阴影）', armedNoMove === false);
  await win.mouse.move(cx + 8, cy, { steps: 3 });
  await sleep(120);
  const dragging = await win.evaluate(() => !!document.querySelector('.tab-item.is-dragging'));
  ok('长按 + 真的拖一点之后才进入拖动（有抬起反馈）', dragging === true);
  await win.mouse.move(cx + 120, cy, { steps: 8 });
  await sleep(160);
  const follow = await win.evaluate(() => {
    const el = document.querySelector('.tab-item.is-dragging');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const m = new DOMMatrixReadOnly(cs.transform === 'none' ? '' : cs.transform);
    return { x: Math.round(m.m41), z: cs.zIndex, shadow: cs.boxShadow !== 'none' };
  });
  ok('被拖的标签真的跟手（translateX 跟随指针，不是只改类名）',
    follow !== null && follow.x >= 100 && follow.x <= 140, JSON.stringify(follow));
  ok('被拖的标签浮在其他标签之上（z-index + 阴影）',
    follow !== null && Number(follow.z) >= 10 && follow.shadow === true, JSON.stringify(follow));
  await win.mouse.move(cx + 260, cy, { steps: 12 });
  await sleep(200);
  const shifting = await win.evaluate(() => document.querySelectorAll('.tab-item.is-shifting').length);
  ok('拖动时其他标签按落点让位（不是只画插入标记）', shifting >= 1, `shifting=${shifting}`);
  await win.mouse.up();
  await sleep(520);
  const orderAfter = await win.evaluate(() => window.__tabStore.getState().tabs.map((t) => t.name).join(','));
  ok('松手后顺序真的变了', orderAfter !== orderBefore, `${orderBefore} → ${orderAfter}`);
  ok('拖动标记已清掉', await win.evaluate(() => !document.querySelector('.tab-item.is-dragging')));

  // ② 动作按钮跟随最后一张卡片（FLIP + transform 过渡）
  const actionsCss = await win.evaluate(() => {
    const el = document.querySelector('.tab-strip-actions');
    return el ? getComputedStyle(el).transitionProperty : '';
  });
  ok('新建/返回首页按钮有 transform 过渡', actionsCss.includes('transform'), actionsCss);
  const followActs = await win.evaluate(() => {
    const acts = document.querySelector('.tab-strip-actions');
    const tabs = [...document.querySelectorAll('.tab-strip .tab-item')];
    if (!acts || !tabs.length) return null;
    const last = tabs[tabs.length - 1].getBoundingClientRect();
    const a = acts.getBoundingClientRect();
    return { gap: Math.round(a.left - last.right), inStrip: !!acts.closest('.tab-strip') };
  });
  ok('按钮紧跟最后一张卡片（且就在标签条里）',
    Boolean(followActs) && followActs.inStrip && followActs.gap <= 12, JSON.stringify(followActs));

  // ③ 进入多页：三档顺序（下沉 → 分裂 → 按钮淡入）
  await win.locator('.tab-item.active .tab-pages-badge').first().click({ force: true });
  await sleep(450);
  const enterSeq = await win.evaluate(async () => {
    const out = { bar: [], cards: [], anims: [] };
    const b = [...document.querySelectorAll('.bc-multipage-actions button')]
      .find((x) => (x.textContent || '').includes('转为多页项目'));
    b?.click();
    const t0 = performance.now();
    while (performance.now() - t0 < 1000) {
      const bp = document.querySelector('.project-tab-bar')?.getAttribute('data-phase') || '';
      if (bp && bp !== 'idle' && !out.bar.includes(bp)) out.bar.push(bp);
      const cp = document.querySelector('.page-cards')?.getAttribute('data-phase') || '';
      if (cp && !out.cards.includes(cp)) out.cards.push(cp);
      const card = document.querySelector('.page-cards .page-card');
      const an = card ? getComputedStyle(card).animationName : '';
      if (an && an !== 'none' && !out.anims.includes(an)) out.anims.push(an);
      await new Promise((r) => setTimeout(r, 16));
    }
    return out;
  });
  ok('进入多页按「其他标签下沉 → 分裂 → 按钮淡入」三档推进',
    enterSeq.bar[0] === 'in-sink' && enterSeq.bar[1] === 'in-burst' && enterSeq.bar[2] === 'in-ready',
    enterSeq.bar.join(' > '));
  ok('页标签逐张分裂入场（bcPageCardIn）', enterSeq.anims.includes('bcPageCardIn'), enterSeq.anims.join(','));
  ok('返回 / ＋ 要等分裂播完才淡入（burst → ready 两档）',
    enterSeq.cards.join('>') === 'burst>ready', enterSeq.cards.join('>'));
  ok('多页标识不在返回按钮上（避免误点）',
    await win.evaluate(() => !document.querySelector('.page-cards-back .tab-pages-badge')
      && !!document.querySelector('.page-cards-info .tab-pages-badge')));
  ok('卡片栏右侧不再重复写「N 页」',
    await win.evaluate(() => !document.querySelector('.page-cards-info-num')));

  // ④ 页面标签也能长按拖动排序
  const pagesBefore = await win.evaluate(() => window.__sceneStore.getState().scene.pages.map((p) => p.name).join(','));
  const pbox = await win.locator('.page-cards .page-card').nth(1).boundingBox();
  const px = pbox.x + pbox.width / 2;
  const py = pbox.y + pbox.height / 2;
  await win.mouse.move(px, py);
  await win.mouse.down();
  // 同上：先等够 500ms，再真的移动一点才抬起来
  await sleep(620);
  await win.mouse.move(px - 8, py, { steps: 3 });
  await sleep(120);
  const pageDragging = await win.evaluate(() => !!document.querySelector('.page-card.is-dragging'));
  ok('页面标签也能长按进入拖动（第 13 批）', pageDragging === true);
  await win.mouse.move(px - 150, py, { steps: 10 });
  await sleep(200);
  const pageFollow = await win.evaluate(() => {
    const el = document.querySelector('.page-card.is-dragging');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const m = new DOMMatrixReadOnly(cs.transform === 'none' ? '' : cs.transform);
    return { x: Math.round(m.m41), z: cs.zIndex };
  });
  ok('被拖的页面标签也跟手（translateX 为负，向左拖）',
    pageFollow !== null && pageFollow.x <= -100, JSON.stringify(pageFollow));
  await win.mouse.up();
  await sleep(520);
  const pagesAfter = await win.evaluate(() => window.__sceneStore.getState().scene.pages.map((p) => p.name).join(','));
  ok('松手后页面顺序真的变了（页表重排）', pagesAfter !== pagesBefore, `${pagesBefore} → ${pagesAfter}`);
  ok('页面拖动标记已清掉', await win.evaluate(() => !document.querySelector('.page-card.is-dragging')));

  // ⑤ 返回：三档顺序（淡出 → 聚合 → 升回）
  const exitSeq = await win.evaluate(async () => {
    const out = { bar: [], cards: [] };
    const t0 = performance.now();
    document.querySelector('.page-cards-back')?.click();
    while (performance.now() - t0 < 900) {
      const bp = document.querySelector('.project-tab-bar')?.getAttribute('data-phase') || '';
      if (bp && bp !== 'idle' && !out.bar.includes(bp)) out.bar.push(bp);
      const cp = document.querySelector('.page-cards')?.getAttribute('data-phase') || '';
      if (cp && !out.cards.includes(cp)) out.cards.push(cp);
      await new Promise((r) => setTimeout(r, 16));
    }
    return out;
  });
  ok('退出多页按「按钮淡出 → 页面聚合 → 标签升回」三档推进',
    exitSeq.bar[0] === 'out-fade' && exitSeq.bar[1] === 'out-merge' && exitSeq.bar[2] === 'out-rise',
    exitSeq.bar.join(' > '));
  ok('聚合前返回 / ＋ 先淡出，页面再向原位置收拢',
    exitSeq.cards.join('>') === 'fade>merge', exitSeq.cards.join('>'));
  ok('返回后回到项目标签条（三个标签都在）',
    await win.evaluate(() => document.querySelectorAll('.tab-strip .tab-item').length === 3));

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  console.log(`\n===== 标签栏交互：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });