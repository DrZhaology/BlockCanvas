import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 16 批 · 元素面板「底部 / 左侧」两套布局的几何探针
//
// 为什么单独一条：这一批用户把底部面板和左侧面板的排布整个重规划了一遍，口径是"几何"的，
// 而 probe-v047-ui13 / v047-assets 各自只覆盖到其中一段。这里把两套布局**分开**断言清楚：
//
//   ① 底部布局：最左三个竖排大页签 → 右侧内容列；列顶那条操作条是**常驻**的
//      （把内容滚到底，操作条位置一像素都不动 —— 用户："按钮不能随着内容滚出去"）。
//   ② 底部布局：操作条里的按钮是胶囊（圆角 ≥ 999 或 height ≤ 32 的扁条），
//      且「目标」胶囊比整条操作条窄（用户："右侧很多区域都是空的，合成胶囊"）。
//   ③ 素材卡没有原生 title（用户："这个左键插入右键更多的提示删掉"）。
//   ④ 左侧布局：页签横排在最上 → 操作按钮在它下面一行 → 内容在下方随面板滚动
//      （用户："三个切换按钮 + 下方操作按钮 + 下方的空间可以上下滚动"）。
//   ⑤ 左侧布局：操作按钮**不是**胶囊；任何子项都不横向溢出面板
//      （用户："左侧多选按钮全部横向排列，全部会溢出菜单外面完全看不到"）。
//   ⑥ 左侧布局：多选条在 200~320px 宽的列里换行成多行、右缘不越界。
//   ⑦ 左侧布局：空态是"[加号卡片] 下一行 [提示文字]"（窄列放不下并排）。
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

const DATA_DIR = resolve(tmpdir(), 'bc-panel16-probe');
const ASSETS = join(DATA_DIR, 'cache', 'assets');

/** 1×1 PNG：素材段要有真卡片，才能验证空态换成"卡片 + 说明"之后的样子 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function seed(n) {
  mkdirSync(ASSETS, { recursive: true });
  for (let i = 0; i < n; i += 1) writeFileSync(join(ASSETS, `seed${i.toString(16).padStart(4, '0')}.png`), PNG);
}

/** 切布局只能改存储再重载：lib/panelLayout.ts 是模块级单例，启动时读一次 localStorage */
async function useLayout(win, layout) {
  await win.evaluate((v) => localStorage.setItem('bc-layout', JSON.stringify(v)), layout);
  await win.reload();
  await win.waitForSelector('.toolbar', { timeout: 20000 }).catch(() => {});
  await sleep(1200);
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('div', null);
  });
  await sleep(600);
}

const openTab = async (win, label) => {
  await win.evaluate((l) => {
    const b = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
      .find((x) => (x.textContent || '').trim() === l);
    b?.click();
  }, label);
  await sleep(700);
};

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  seed(8);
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
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1440, 900);
  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1200);

  // ══ ① 底部布局 ══════════════════════════════════════════════════════
  await useLayout(win, 'bottom');
  await openTab(win, '元素');

  const bottom = await win.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const panel = document.querySelector('.element-panel');
    const tabs = document.querySelector('.element-panel .elem-tabs');
    const bar = document.querySelector('.element-panel .elem-actionbar');
    const content = document.querySelector('.element-panel .elem-tab-anim');
    const tabBtns = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')];
    const pills = [...document.querySelectorAll('.element-panel .elem-actionbar .elem-pill-target')];
    const buttons = [...document.querySelectorAll('.element-panel .elem-actionbar button')];
    return {
      panel: rect(panel),
      tabs: rect(tabs),
      bar: rect(bar),
      content: rect(content),
      tabCount: tabBtns.length,
      tabW: tabBtns.map((b) => Math.round(b.getBoundingClientRect().width)),
      stackedTabs: tabBtns.every((b, i) => i === 0 || b.getBoundingClientRect().top
        > tabBtns[i - 1].getBoundingClientRect().top + 1),
      pill: pills.length ? rect(pills[0]) : null,
      modeBtn: buttons.length ? rect(buttons[0]) : null,
      btnRadius: buttons.length ? parseFloat(getComputedStyle(buttons[0]).borderTopLeftRadius) || 0 : 0,
      btnHeights: buttons.map((b) => Math.round(b.getBoundingClientRect().height)),
      noTopBar: !document.querySelector('.elem-top-bar')
    };
  });

  ok('底部布局：最左三个竖排大页签（不是横排页签条）',
    bottom.tabCount === 3 && bottom.stackedTabs && bottom.tabs && bottom.content
      && bottom.tabs.x + bottom.tabs.w <= bottom.content.x + 1,
    JSON.stringify({ tabCount: bottom.tabCount, stacked: bottom.stackedTabs }));
  ok('底部布局：页签够宽（≥60px，图标在上文字在下）',
    bottom.tabW.length === 3 && bottom.tabW.every((w) => w >= 60), JSON.stringify(bottom.tabW));
  ok('底部布局：操作条在内容之上（按钮不会被内容滚走）',
    Boolean(bottom.bar && bottom.content) && bottom.bar.y + bottom.bar.h <= bottom.content.y + 1,
    JSON.stringify({ bar: bottom.bar, content: bottom.content }));
  ok('底部布局：操作条里的按钮是扁胶囊（高度 ≤ 34px、圆角 ≥ 12px）',
    bottom.btnHeights.length > 0 && bottom.btnHeights.every((h) => h <= 34) && bottom.btnRadius >= 12,
    JSON.stringify({ heights: bottom.btnHeights, radius: bottom.btnRadius }));
  ok('底部布局：「目标」是胶囊且比整条操作条窄（右侧不再留大片空白）',
    Boolean(bottom.pill && bottom.bar) && bottom.pill.w < bottom.bar.w * 0.8
      && bottom.pill.x <= (bottom.modeBtn ? bottom.modeBtn.x : bottom.pill.x + 1),
    JSON.stringify({ pill: bottom.pill, bar: bottom.bar }));
  ok('底部布局：旧的 .elem-top-bar 横条已经不存在', bottom.noTopBar === true);

  // 把内容区滚到底：操作条位置必须一像素不动
  const barBefore = bottom.bar;
  await win.evaluate(() => {
    const sc = document.querySelector('.element-panel .elem-tab-anim');
    if (sc) sc.scrollTop = sc.scrollHeight;
  });
  await sleep(400);
  const barAfter = await win.evaluate(() => {
    const el = document.querySelector('.element-panel .elem-actionbar');
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), h: Math.round(r.height) };
  });
  ok('底部布局：内容滚到底后操作条位置不变（常驻，不是随内容滚）',
    Boolean(barBefore) && barAfter.y === barBefore.y && barAfter.h === barBefore.h,
    JSON.stringify({ before: barBefore, after: barAfter }));

  // ③ 素材卡没有原生 title
  await openTab(win, '素材');
  const titles = await win.evaluate(() => {
    const tiles = [...document.querySelectorAll('.asset-section .asset-item[data-name]')];
    return {
      count: tiles.length,
      withTitle: tiles.filter((t) => t.hasAttribute('title')).map((t) => t.getAttribute('data-name'))
    };
  });
  ok('素材卡没有原生 title 提示（左键插入/右键更多那条已删除）',
    titles.count > 0 && titles.withTitle.length === 0, JSON.stringify(titles));

  // ══ ② 左侧布局 ══════════════════════════════════════════════════════
  await useLayout(win, 'left');
  await openTab(win, '元素');

  const left = await win.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const panel = document.querySelector('.element-panel');
    const tabs = document.querySelector('.element-panel .elem-tabs');
    const bar = document.querySelector('.element-panel .elem-actionbar');
    const content = document.querySelector('.element-panel .elem-tab-anim');
    // 「?」是圆形气泡按钮（radius 50%），不算"胶囊"，排除掉
    const btns = [...document.querySelectorAll('.element-panel .elem-actionbar button')]
      .filter((b) => !b.closest('.help-wrap'));
    const pr = panel.getBoundingClientRect();
    return {
      panel: rect(panel),
      tabs: rect(tabs),
      bar: rect(bar),
      content: rect(content),
      radii: btns.map((b) => parseFloat(getComputedStyle(b).borderTopLeftRadius) || 0),
      overflows: btns.filter((b) => b.getBoundingClientRect().right > pr.right + 1)
        .map((b) => (b.textContent || '').trim().slice(0, 8)),
      panelScrollable: getComputedStyle(panel).overflowY,
      scrollable: panel.scrollHeight > panel.clientHeight + 20,
      tabRow: [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
        .every((b, i, arr) => i === 0 || Math.abs(b.getBoundingClientRect().top
          - arr[0].getBoundingClientRect().top) <= 2)
    };
  });

  ok('左侧布局：页签横排在最上面',
    Boolean(left.tabs && left.tabRow) && left.tabs.y <= (left.bar ? left.bar.y : 0) + 1,
    JSON.stringify({ tabs: left.tabs, bar: left.bar }));
  ok('左侧布局：操作按钮紧接页签下面一行（在内容之前）',
    Boolean(left.bar && left.content) && left.bar.y >= left.tabs.y + left.tabs.h - 2
      && left.bar.y + left.bar.h <= left.content.y + 1,
    JSON.stringify({ tabs: left.tabs, bar: left.bar, content: left.content }));
  ok('左侧布局：操作按钮不是胶囊（圆角 ≤ 12px）',
    left.radii.length > 0 && left.radii.every((r) => r <= 12), JSON.stringify(left.radii));
  ok('左侧布局：操作条里没有任何按钮横向溢出面板',
    left.overflows.length === 0, JSON.stringify({ overflows: left.overflows, panel: left.panel }));
  ok('左侧布局：内容区可以上下滚动（面板自己有滚动条）',
    left.panelScrollable === 'auto' && left.scrollable === true,
    JSON.stringify({ overflowY: left.panelScrollable, scrollable: left.scrollable }));

  // ⑥ 窄列里的多选条：换行成多行、右缘不越界
  await openTab(win, '素材');
  await win.locator('.element-panel .bc-sel-toggle').first().click().catch(() => {});
  await sleep(400);
  const tiles = win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]');
  await tiles.nth(0).click().catch(() => {});
  await tiles.nth(1).click().catch(() => {});
  await sleep(500);
  const sel = await win.evaluate(() => {
    const bar = document.querySelector('.asset-selbar');
    const panel = document.querySelector('.element-panel');
    if (!bar || !panel) return null;
    const br = bar.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    const btns = [...bar.querySelectorAll('.bc-sel-btn')];
    const tops = new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top)));
    return {
      w: Math.round(br.width),
      h: Math.round(br.height),
      panelW: Math.round(pr.width),
      overflowRight: Math.round(br.right - pr.right),
      rows: tops.size,
      count: (bar.querySelector('.bc-selbar-count')?.textContent || '').replace(/\s+/g, ''),
      btnOverflow: btns.filter((b) => b.getBoundingClientRect().right > pr.right + 1).length
    };
  });
  ok('左侧布局：多选条出现在窄列里且右缘不越界',
    Boolean(sel) && sel.overflowRight <= 1 && sel.w <= sel.panelW,
    JSON.stringify(sel));
  ok('左侧布局：多选按钮换行成多行（不再横向溢出看不见）',
    Boolean(sel) && sel.rows >= 2 && sel.btnOverflow === 0 && sel.count === '已选中2个',
    JSON.stringify(sel));

  // ⑦ 空态：窄列里提示掉到卡片下面
  const empty = await win.evaluate(() => {
    const row = document.querySelector('.asset-section .asset-empty-row');
    const card = row?.querySelector('.asset-add-card');
    const copy = row?.querySelector('.asset-empty-copy');
    if (!row || !card || !copy) return null;
    const cr = card.getBoundingClientRect();
    const pr = copy.getBoundingClientRect();
    return {
      cardLeft: Math.round(cr.left),
      copyLeft: Math.round(pr.left),
      copyBelow: pr.top >= cr.bottom - 4,
      copyW: Math.round(pr.width),
      rowW: Math.round(row.getBoundingClientRect().width)
    };
  });
  const emptySection = await win.evaluate(() => {
    const secs = [...document.querySelectorAll('.asset-section')];
    const idx = secs.findIndex((s) => s.querySelector('.asset-empty-row'));
    return idx;
  });
  if (empty) {
    ok('左侧布局：空态里「＋」卡片在最左、提示在下一行且撑满列宽',
      empty.copyBelow && empty.copyW >= empty.rowW * 0.9, JSON.stringify(empty));
  } else if (emptySection === -1) {
    ok('左侧布局：空态（跳过：项目素材段已有素材，无空态可测）', true, 'skip');
  }

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 元素面板两套布局：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});