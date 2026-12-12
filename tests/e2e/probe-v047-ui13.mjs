// v0.4.7 第 13 批 UI 规范探针（B/C 两组：素材与多选 / 弹窗与菜单）
//
// 为什么单独一条：这些都是"看着没坏、用起来别扭"的规范类问题（居中差半格、
// 多选条状态不对、预览只能按 Esc 退出、右键菜单不跟鼠标），塞进已有的长链路探针
// 既不好定位也不好维护。这里只测"几何 + 状态机"，一条一条断言清楚：
//
//   ① 底部黑色/红色提示必须**真的**在视觉中心（左右留白差 ≤ 1.5px）；
//      历史上它同时被 flex 居中**和** @keyframes 的 translateX(-50%) 拉左半个自身宽度。
//   ② 全站统一多选：没开 → 只有「多选」且不小于 28px；开了 → 按钮消失、条上写「已选中 0 个」、
//      右侧固定三项；全部选中 → 数量 = 素材数；取消选中 → 退出；手动清到 0 → 也退出。
//   ③ 画布素材库的多选条额外有「插入选中 / 复制选中」。
//   ④ 素材预览底栏最左有「返回」（不再只能按 Esc）。
//   ⑤ 设置里"压缩阈值"的输入框和 MB 单位在同一个带边框的字段里（不再各自裸奔）。
//   ⑥ 素材右键菜单出现在鼠标附近（不是被写死的 250px 高度顶到固定纵向坐标），且不溢出视口。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, writeFileSync, existsSync, cpSync } from 'fs';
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

const DATA_DIR = resolve(tmpdir(), 'bc-ui13-probe');
const ASSETS = join(DATA_DIR, 'cache', 'assets');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function seed(n) {
  mkdirSync(ASSETS, { recursive: true });
  for (let i = 0; i < n; i += 1) writeFileSync(join(ASSETS, `seed${i.toString(16).padStart(4, '0')}.png`), PNG);
}

const openSettingsAssets = async (win) => {
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-settings')));
  await sleep(900);
  await win.evaluate(() => {
    const nav = [...document.querySelectorAll('.fluent-nav-item')].find((n) => (n.textContent || '').includes('素材库'));
    nav?.click();
  });
  await sleep(900);
  await win.locator('.asset-global-wrap .asset-item').first().waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
  await sleep(300);
};

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  seed(12);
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
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1200);

  // ── ① toast 必须在视觉中心 ───────────────────────────────────────────
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:toast', { detail: { text: '这条提示必须居中', type: 'err' } })));
  await sleep(400);
  const toast = await win.evaluate(() => {
    const t = document.querySelector('.bc-toast');
    if (!t) return null;
    const r = t.getBoundingClientRect();
    const cs = getComputedStyle(t);
    return {
      leftGap: Math.round(r.left),
      rightGap: Math.round(window.innerWidth - r.right),
      transform: cs.transform,
      w: Math.round(r.width)
    };
  });
  ok('底部提示左右留白对称（视觉居中，不再被 translateX(-50%) 拉左半格）',
    Boolean(toast) && Math.abs(toast.leftGap - toast.rightGap) <= 1,
    JSON.stringify(toast));
  ok('提示上没有多余的横向 transform',
    Boolean(toast) && !/matrix\([^)]*-\d/.test(toast.transform || ''), toast && toast.transform);

  // ── ② 底部面板：左侧统一按钮列（页签 + 本区操作）+ 右侧纯内容 ──────────
  const rail0 = await win.evaluate(() => {
    const rail = document.querySelector('.element-panel .elem-rail');
    const tabs = [...document.querySelectorAll('.element-panel .elem-rail .inspector-tab')];
    const acts = document.querySelector('.element-panel .elem-rail-actions');
    const content = document.querySelector('.element-panel .elem-tab-anim');
    const rr = rail ? rail.getBoundingClientRect() : null;
    const t0 = tabs[0]?.getBoundingClientRect();
    const t1 = tabs[1]?.getBoundingClientRect();
    return {
      hasRail: Boolean(rail),
      railW: rr ? Math.round(rr.width) : 0,
      tabsStacked: Boolean(t0 && t1 && t1.top > t0.bottom - 1),
      railHasMode: Boolean(acts?.querySelector('.elem-mode-btn')),
      contentHasMode: Boolean(content?.querySelector('.elem-mode-btn')),
      railRightOfContent: rr ? Math.round(rr.left) < Math.round(content?.getBoundingClientRect().left ?? 0) : false
    };
  });
  ok('底部面板有左列，三个页签竖排',
    rail0.hasRail && rail0.tabsStacked && rail0.railW >= 100, JSON.stringify(rail0));
  ok('左列在本区操作区里放着「展示模式 / 同级继承」按钮',
    rail0.railHasMode === true, JSON.stringify(rail0));
  ok('右侧内容区不再重复出现这些按钮（单一实例）',
    rail0.contentHasMode === false, JSON.stringify(rail0));
  ok('左列确实在内容区左边', rail0.railRightOfContent === true);

  // ── ②b v0.4.7 第 15 批：左列拆成「三条大页签 + 紧挨其右的操作竖条」，两条都固定不滚 ──
  const rail2 = await win.evaluate(() => {
    const panel = document.querySelector('.element-panel');
    const tabsBar = document.querySelector('.element-panel .elem-rail-tabs');
    const side = document.querySelector('.element-panel .elem-rail-side');
    const tabs = [...document.querySelectorAll('.element-panel .elem-rail .inspector-tab')];
    const acts = document.querySelector('.element-panel .elem-rail-actions');
    const box = (el) => (el ? el.getBoundingClientRect() : null);
    const p = box(panel); const tb = box(tabsBar); const sd = box(side); const ac = box(acts);
    return {
      tabsH: tabs.map((t) => Math.round(t.getBoundingClientRect().height)),
      tabsW: tb ? Math.round(tb.width) : 0,
      sideW: sd ? Math.round(sd.width) : 0,
      // 操作竖条必须整条都在页签竖条的右侧（不是叠在下面、也不是横条）
      sideRightOfTabs: Boolean(tb && sd && sd.left >= tb.right - 1),
      sideIsVertical: Boolean(sd) && sd.width < sd.height,
      actsInsideSide: Boolean(ac && sd && ac.left >= sd.left - 1 && ac.right <= sd.right + 1),
      // 页签竖条自己永不滚动（三个大按钮固定住）
      tabsNoScroll: Boolean(tabsBar) && tabsBar.scrollHeight <= tabsBar.clientHeight + 1,
      // 操作按钮整体在面板盒子内（不用滚到面板外去找）
      actsVisible: Boolean(ac && p) && ac.top >= p.top - 1 && ac.bottom <= p.bottom + 1,
      stacked: tabs.length === 3 && tabs.every((t, i) => i === 0
        || t.getBoundingClientRect().top >= tabs[i - 1].getBoundingClientRect().bottom - 1)
    };
  });
  ok('三个板块按钮竖排且是大按钮（每个高度 ≥34px）',
    rail2.stacked && rail2.tabsH.length === 3 && rail2.tabsH.every((h) => h >= 34), JSON.stringify(rail2.tabsH));
  ok('页签竖条永不滚动（三个大按钮固定在最左）', rail2.tabsNoScroll === true);
  ok('操作按钮是紧挨着页签右侧的**第二条竖条**（不是横条、不在页签下面）',
    rail2.sideRightOfTabs && rail2.sideIsVertical && rail2.actsInsideSide,
    JSON.stringify({ sideRightOfTabs: rail2.sideRightOfTabs, sideIsVertical: rail2.sideIsVertical, sideW: rail2.sideW, tabsW: rail2.tabsW }));
  ok('本区操作按钮一开始就完整可见（不需要滚动才看得到）', rail2.actsVisible === true);

  // 切到「模板」：搜索框与"撑开口袋"应该进左列
  await win.evaluate(() => {
    const tab = [...document.querySelectorAll('.element-panel .elem-rail .inspector-tab')]
      .find((t) => (t.textContent || '').trim() === '模板');
    tab?.click();
  });
  await sleep(500);
  const railTpl = await win.evaluate(() => {
    const acts = document.querySelector('.element-panel .elem-rail-actions');
    const content = document.querySelector('.element-panel .elem-tab-anim');
    return {
      railSearch: Boolean(acts?.querySelector('.tpl-search-input')),
      railPocket: Boolean(acts?.querySelector('.tpl-pocket-btn')),
      contentSearch: Boolean(content?.querySelector('.tpl-search-input'))
    };
  });
  ok('模板区：搜索框和「撑开口袋」在左列',
    railTpl.railSearch && railTpl.railPocket, JSON.stringify(railTpl));
  ok('模板区：右侧内容里不再有搜索框', railTpl.contentSearch === false);

  // 切到「素材」：多选 / 导入在左列
  await win.evaluate(() => {
    const tab = [...document.querySelectorAll('.element-panel .elem-rail .inspector-tab')]
      .find((t) => (t.textContent || '').trim() === '素材');
    tab?.click();
  });
  await sleep(700);
  const railAsset = await win.evaluate(() => {
    const acts = document.querySelector('.element-panel .elem-rail-actions');
    return {
      toggle: Boolean(acts?.querySelector('.bc-sel-toggle')),
      importBtn: Boolean(acts?.querySelector('.asset-import-btn')),
      contentToggle: Boolean(document.querySelector('.element-panel .elem-tab-anim .bc-sel-toggle'))
    };
  });
  ok('素材区：多选与导入在左列',
    railAsset.toggle && railAsset.importBtn, JSON.stringify(railAsset));
  ok('素材区：内容区里不再有这些按钮', railAsset.contentToggle === false);

  // ── ③ 设置里的素材库：统一多选 ───────────────────────────────────────
  await openSettingsAssets(win);
  const total = await win.evaluate(() => document.querySelectorAll('.asset-global-wrap .asset-item').length);
  ok('设置里的素材库读到了预置素材', total === 12, String(total));

  const idle = await win.evaluate(() => {
    const t = document.querySelector('.bc-sel-toggle');
    const r = t ? t.getBoundingClientRect() : null;
    return {
      hasToggle: Boolean(t),
      h: r ? Math.round(r.height) : 0,
      label: t ? (t.textContent || '').trim() : '',
      hasBar: Boolean(document.querySelector('.bc-selbar'))
    };
  });
  ok('没开多选时只有一个「多选」按钮（没有已选中/删除那堆）',
    idle.hasToggle && !idle.hasBar && idle.label === '多选', JSON.stringify(idle));
  ok('「多选」按钮不算小（≥28px 高）', idle.h >= 28, String(idle.h));

  await win.locator('.bc-sel-toggle').click();
  await sleep(300);
  const on = await win.evaluate(() => {
    const bar = document.querySelector('.bc-selbar');
    const btns = bar ? [...bar.querySelectorAll('.bc-selbar-actions .bc-sel-btn')].map((b) => (b.textContent || '').trim()) : [];
    return {
      toggleGone: !document.querySelector('.bc-sel-toggle'),
      hasBar: Boolean(bar),
      count: bar ? (bar.querySelector('.bc-selbar-count')?.textContent || '').replace(/\s+/g, '') : '',
      btns
    };
  });
  ok('开启后「多选」按钮消失、多选条出现', on.toggleGone && on.hasBar, JSON.stringify(on));
  ok('0 个也要显示「已选中 0 个」', on.count === '已选中0个', on.count);
  ok('右侧固定三项：全部选中 / 取消选中 / 删除选中',
    on.btns.length === 3 && on.btns[0] === '全部选中' && on.btns[1] === '取消选中' && on.btns[2].includes('删除选中'),
    JSON.stringify(on.btns));

  await win.locator('.bc-selbar-actions .bc-sel-btn', { hasText: '全部选中' }).click();
  await sleep(300);
  const allSel = await win.evaluate(() => ({
    count: (document.querySelector('.bc-selbar-count')?.textContent || '').replace(/\s+/g, ''),
    sel: document.querySelectorAll('.asset-global-wrap .asset-item.is-selected').length
  }));
  ok('「全部选中」选中了全部素材', allSel.sel === 12 && allSel.count === '已选中12个', JSON.stringify(allSel));

  await win.locator('.bc-selbar-actions .bc-sel-btn', { hasText: '取消选中' }).click();
  await sleep(300);
  const off = await win.evaluate(() => ({
    barGone: !document.querySelector('.bc-selbar'),
    toggleBack: !!document.querySelector('.bc-sel-toggle'),
    sel: document.querySelectorAll('.asset-global-wrap .asset-item.is-selected').length
  }));
  ok('「取消选中」退出多选、多选按钮回来、选中态清空',
    off.barGone && off.toggleBack && off.sel === 0, JSON.stringify(off));

  // 手动清到 0 个也要自动退出
  await win.locator('.bc-sel-toggle').click();
  await sleep(250);
  await win.locator('.asset-global-wrap .asset-item').first().click();
  await sleep(200);
  const one = await win.evaluate(() => (document.querySelector('.bc-selbar-count')?.textContent || '').replace(/\s+/g, ''));
  await win.locator('.asset-global-wrap .asset-item.is-selected').first().click();
  await sleep(300);
  const zero = await win.evaluate(() => ({
    barGone: !document.querySelector('.bc-selbar'),
    toggleBack: !!document.querySelector('.bc-sel-toggle')
  }));
  ok('手动画掉最后一个也自动退出多选', one === '已选中1个' && zero.barGone && zero.toggleBack, `${one} / ${JSON.stringify(zero)}`);

  // ── ③ 压缩阈值：输入框 + 单位合成一个字段 ────────────────────────────
  const th = await win.evaluate(() => {
    const f = document.querySelector('.asset-threshold-field');
    const i = document.querySelector('.asset-threshold-input');
    const u = document.querySelector('.asset-threshold-unit');
    if (!f || !i || !u) return null;
    const fr = f.getBoundingClientRect();
    const ir = i.getBoundingClientRect();
    const ur = u.getBoundingClientRect();
    const cs = getComputedStyle(f);
    return {
      insideInput: ir.left >= fr.left - 1 && ir.right <= fr.right + 1,
      insideUnit: ur.left >= fr.left - 1 && ur.right <= fr.right + 1,
      border: cs.borderTopWidth,
      h: Math.round(fr.height),
      font: getComputedStyle(i).fontSize
    };
  });
  ok('阈值输入框和 MB 单位在同一个带边框字段里',
    Boolean(th) && th.insideInput && th.insideUnit && parseFloat(th.border) > 0, JSON.stringify(th));
  ok('阈值字段高度舒适（≥30px）且输入字号 ≥13px',
    Boolean(th) && th.h >= 30 && parseFloat(th.font) >= 13, JSON.stringify(th));

  // ── ④ 预览底栏有「返回」，点了真的退出 ───────────────────────────────
  await win.locator('.asset-global-wrap .asset-item').first().click();
  await sleep(500);
  const lb = await win.evaluate(() => {
    const back = document.querySelector('.asset-preview-bar .asset-preview-back');
    const bar = document.querySelector('.asset-preview-bar');
    if (!back || !bar) return null;
    const br = back.getBoundingClientRect();
    const par = bar.getBoundingClientRect();
    return {
      text: (back.textContent || '').trim(),
      isLeftmost: Math.abs(br.left - par.left) < 40,
      h: Math.round(br.height)
    };
  });
  ok('预览底栏最左有「返回」按钮', Boolean(lb) && lb.text.includes('返回') && lb.isLeftmost, JSON.stringify(lb));
  ok('返回按钮够大（≥24px 高）', Boolean(lb) && lb.h >= 24, JSON.stringify(lb));
  await win.locator('.asset-preview-back').click();
  await sleep(500);
  ok('点「返回」能退出预览（不再只能按 Esc）',
    await win.evaluate(() => !document.querySelector('.asset-preview') || document.querySelector('.asset-preview')?.getAttribute('data-state') === 'closing'));

  // ── ⑤ 素材右键菜单跟着鼠标（不被写死的高度顶走）─────────────────────
  const box = await win.locator('.asset-global-wrap .asset-item').first().boundingBox();
  const cx = Math.round(box.x + box.width / 2);
  const cy = Math.round(box.y + box.height / 2);
  await win.mouse.click(cx, cy, { button: 'right' });
  await sleep(400);
  const menu = await win.evaluate(() => {
    const m = document.querySelector('.asset-menu');
    if (!m) return null;
    const r = m.getBoundingClientRect();
    return {
      x: Math.round(r.left), y: Math.round(r.top),
      right: Math.round(window.innerWidth - r.right),
      bottom: Math.round(window.innerHeight - r.bottom)
    };
  });
  ok('右键菜单出现在鼠标附近（横向偏差 ≤ 8px）',
    Boolean(menu) && Math.abs(menu.x - cx) <= 8, JSON.stringify({ menu, cx, cy }));
  ok('右键菜单跟着鼠标纵向位置（偏差 ≤ 8px，不是固定坐标）',
    Boolean(menu) && Math.abs(menu.y - cy) <= 8, JSON.stringify({ menu, cx, cy }));
  ok('右键菜单不溢出视口', Boolean(menu) && menu.right >= 0 && menu.bottom >= 0, JSON.stringify(menu));

  // ── ⑥ 小问号气泡：去掉「知道了」、再点即关、点另一个关前一个 ──────────
  await win.evaluate(() => {
    const nav = [...document.querySelectorAll('.fluent-nav-item')].find((n) => (n.textContent || '').includes('存储'));
    nav?.click();
  });
  await sleep(900);
  const helpInfo = await win.evaluate(() => {
    const btns = [...document.querySelectorAll('.help-btn')];
    const r = btns[0] ? btns[0].getBoundingClientRect() : null;
    return { count: btns.length, h: r ? Math.round(r.height) : 0 };
  });
  ok('设置页里有可点的小问号（且 ≥18px，不是 16px 的小圆点）',
    helpInfo.count >= 2 && helpInfo.h >= 18, JSON.stringify(helpInfo));

  await win.evaluate(() => document.querySelectorAll('.help-btn')[0].click());
  await sleep(400);
  const pop1 = await win.evaluate(() => {
    const pop = document.querySelector('.help-pop');
    if (!pop || pop.classList.contains('is-closing')) return null;
    return {
      title: (pop.querySelector('.help-pop-title')?.textContent || '').trim(),
      hasOkBtn: Boolean(pop.querySelector('.help-pop-ok')),
      hasOkText: (pop.textContent || '').includes('知道了')
    };
  });
  ok('点小问号能弹出气泡', Boolean(pop1) && pop1.title.length > 0, JSON.stringify(pop1));
  ok('气泡里不再有「知道了」按钮',
    Boolean(pop1) && !pop1.hasOkBtn && !pop1.hasOkText, JSON.stringify(pop1));

  await win.evaluate(() => document.querySelectorAll('.help-btn')[0].click());
  await sleep(420);
  ok('再点同一个问号就关掉（不是只开不关）',
    await win.evaluate(() => !document.querySelector('.help-pop') || document.querySelector('.help-pop').classList.contains('is-closing')));

  await win.evaluate(() => document.querySelectorAll('.help-btn')[0].click());
  await sleep(300);
  await win.evaluate(() => document.querySelectorAll('.help-btn')[1].click());
  await sleep(450);
  const popState = await win.evaluate(() => {
    const pops = [...document.querySelectorAll('.help-pop')];
    return {
      total: pops.length,
      live: pops.filter((p) => !p.classList.contains('is-closing')).length,
      titles: pops.map((p) => (p.querySelector('.help-pop-title')?.textContent || '').trim())
    };
  });
  ok('点另一个问号时前一个被关掉（同时只有一个开着）', popState.live <= 1, JSON.stringify(popState));

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  console.log(`\n===== 第 13 批 UI 规范：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });