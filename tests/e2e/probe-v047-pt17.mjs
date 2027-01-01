import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 17 批 · 手机端适配契约（页栏开关 / 三板块按钮位置 / 素材与模板列数 / 会话页多页卡片焦点 / 返回首页）
//
// 逐条对应用户原话：
//   ① 「把上面那个大横条保留，做成一个设置项，可以选择是否开启，默认关闭」→ 默认无页栏；
//      打开后：横条加宽、页签不贴栏底、× 常显、文字垂直居中。
//   ② 「把左侧三个按钮全部放到下方（同时设置可以更改放到上方还是下方，默认下方）」
//      → 抽屉里 .elem-tabs 在内容**下方**（order 2），改成 top 后在**上方**；
//      三个页签是横排、高 ≥44（触摸目标）。
//   ③ 「素材那个地方彻底错了…每个图片的卡片跟米粒一样」→ 素材每行 3 个（不是宽屏的 8）；
//      「模板那一栏保持每行排列一个」→ 模板 1 列。
//   ④ 「上方按钮…尽量排列两行就不要让挤出一行变成三行」→ 操作条行数 ≤ 2。
//   ⑤ 「看不到刚刚所在的页面是多页项目里的哪一页」→ 会话页当前页有「当前」角标 + 主色描边；
//      「多页面项目新增页面也要有新增项目那个一样的动画」→ 新建页那张小卡先播 is-arrived。
//   ⑥ 「会话页面底部多加一个按钮：返回首页（小房子）」→ pt-bar1 里有 aria-label=返回首页，
//      点它进首页。
//
// 用法：node tests/e2e/probe-v047-pt17.mjs
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, writeFileSync } from 'fs';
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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-pt17');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const assets = join(DATA_DIR, 'cache', 'assets');
  mkdirSync(assets, { recursive: true });
  for (let i = 0; i < 7; i += 1) writeFileSync(join(assets, `seed${i.toString(16).padStart(4, '0')}.png`), PNG);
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
    w.setContentSize(412, 868);
    
  });
  await win.waitForSelector('.empty-home, .toolbar', { timeout: 20000 });
  await sleep(600);
  await ensureEditor(win);
  await win.waitForSelector('.pt-bar1', { timeout: 20000 }).catch(() => {});
  await sleep(800);

  // ── ① 默认：没有页栏 ───────────────────────────────────────────────────────
  const prefs0 = await win.evaluate(() => ({
    shell: document.querySelector('.app')?.getAttribute('data-shell'),
    ptabs: document.querySelector('.app')?.getAttribute('data-ptabs'),
    pageBar: document.querySelectorAll('.page-bar').length,
    now: window.__ptPrefs?.now?.()
  }));
  check('外壳进竖屏形态（stack）', prefs0.shell === 'stack', JSON.stringify(prefs0.shell));
  check('默认不显示页栏（设置项默认关）', prefs0.pageBar === 0, JSON.stringify(prefs0.now));
  check('三板块按钮默认在下方（data-ptabs=bottom）', prefs0.ptabs === 'bottom', String(prefs0.ptabs));

  // ── ② 打开页栏：几何 + 叉号常显 + 新页动画 ────────────────────────────────
  await win.evaluate(() => {
    window.__ptPrefs?.set({ pageBar: true });
    const st = window.__sceneStore.getState();
    st.addPage('关于我们');
  });
  await sleep(500);
  const barGeo = await win.evaluate(() => {
    const bar = document.querySelector('.page-bar');
    const chip = document.querySelector('.page-chip');
    const x = chip?.querySelector('.page-chip-x');
    const name = chip?.querySelector('.page-chip-name');
    if (!bar || !chip) return null;
    const br = bar.getBoundingClientRect();
    const cr = chip.getBoundingClientRect();
    const cs = getComputedStyle(chip);
    return {
      barH: Math.round(br.height),
      chipH: Math.round(cr.height),
      gapBottom: Math.round(br.bottom - cr.bottom),
      xOpacity: x ? getComputedStyle(x).opacity : null,
      xW: x ? Math.round(x.getBoundingClientRect().width) : 0,
      chipLineHeight: cs.lineHeight,
      nameLineHeight: name ? getComputedStyle(name).lineHeight : '',
      addW: Math.round(document.querySelector('.page-add')?.getBoundingClientRect().width || 0)
    };
  });
  check('页栏加宽（≥44px 高，页签 ≥36）',
    Boolean(barGeo) && barGeo.barH >= 44 && barGeo.chipH >= 36, JSON.stringify(barGeo && { barH: barGeo.barH, chipH: barGeo.chipH }));
  check('页签不再贴着栏的下边框（≥3px 呼吸）',
    Boolean(barGeo) && barGeo.gapBottom >= 3, barGeo && `${barGeo.gapBottom}px`);
  check('删除叉号常显（触摸屏没有 hover）',
    Boolean(barGeo) && barGeo.xOpacity === '1' && barGeo.xW >= 24,
    barGeo && `${barGeo.xOpacity} / ${barGeo.xW}px`);
  check('页签文字垂直居中（行高 = 页签高）',
    Boolean(barGeo) && parseFloat(barGeo.chipLineHeight) === barGeo.chipH,
    barGeo && `${barGeo.chipLineHeight} vs ${barGeo.chipH}px`);
  check('＋ 新建页按触摸尺寸（≥36px）', Boolean(barGeo) && barGeo.addW >= 36, barGeo && `${barGeo.addW}px`);

  // 新页签要播"弹出"（is-arrived 在 340ms 内出现、之后摘掉）。
  // ⚠ 必须点页栏上的 ＋（PageBar.addNewPage 才会打 is-arrived 标记）；
  //   直接调 store.addPage() 只是改页表，界面不会播动画 —— 那是另一条通路。
  const pop = await win.evaluate(async () => {
    const before = document.querySelectorAll('.page-chip').length;
    document.querySelector('.page-add')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const arrived = document.querySelectorAll('.page-chip.is-arrived').length;
    const after = document.querySelectorAll('.page-chip').length;
    document.querySelector('.page-chip-input')?.blur();
    await new Promise((r) => setTimeout(r, 700));
    return { before, after, arrived, stillAfter: document.querySelectorAll('.page-chip.is-arrived').length };
  });
  check('新增页面：新页签先弹一下（is-arrived），播完自动摘标记',
    pop.after === pop.before + 1 && pop.arrived >= 1 && pop.stillAfter === 0, JSON.stringify(pop));

  // ── ③ 抽屉里的元素面板：三个按钮在下 / 在上 ──────────────────────────────
  await win.locator('.shell-drawer-btn.is-left').first().click().catch(() => {});
  await sleep(800);
  const panel = await win.evaluate(() => {
    const tabs = document.querySelector('.element-panel .elem-tabs');
    const col = document.querySelector('.element-panel .elem-col');
    const inner = document.querySelector('.element-panel .elem-tabs .inspector-tabs');
    const tab = document.querySelector('.element-panel .elem-tabs .inspector-tab');
    const bar = document.querySelector('.elem-actionbar');
    if (!tabs || !col) return null;
    const rows = new Set([...bar.children]
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => Math.round(el.getBoundingClientRect().top)));
    return {
      tabsTop: Math.round(tabs.getBoundingClientRect().top),
      colTop: Math.round(col.getBoundingClientRect().top),
      tabsH: Math.round(tabs.getBoundingClientRect().height),
      dir: inner ? getComputedStyle(inner).flexDirection : '',
      tabH: tab ? Math.round(tab.getBoundingClientRect().height) : 0,
      tabW: tab ? Math.round(tab.getBoundingClientRect().width) : 0,
      rows: rows.size,
      barW: Math.round(bar.getBoundingClientRect().width)
    };
  });
  check('三个板块按钮在面板下方（页签条顶边在内容列之下）',
    Boolean(panel) && panel.tabsTop >= panel.colTop, JSON.stringify(panel && { tabsTop: panel.tabsTop, colTop: panel.colTop }));
  check('三个按钮改为横排（不再是 58px 竖条）',
    Boolean(panel) && panel.dir === 'row' && panel.tabH >= 44 && panel.tabW > panel.tabH,
    panel && `${panel.dir} ${panel.tabW}×${panel.tabH}`);
  check('操作按钮最多两行（用户：别挤成三行）', Boolean(panel) && panel.rows <= 2, panel && `${panel.rows} 行 / 宽 ${panel.barW}px`);

  // 素材 / 模板列数
  const clickTab = async (label) => {
    await win.evaluate((l) => {
      const b = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
        .find((x) => (x.textContent || '').trim() === l);
      b?.click();
    }, label);
    await sleep(700);
  };
  await clickTab('素材');
  const assetCols = await win.evaluate(() => {
    const g = document.querySelector('.asset-gallery-grid');
    return g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : 0;
  });
  check('素材每行 3 个（不再是宽屏的 8 个）', assetCols === 3, `${assetCols} 列`);
  await clickTab('模板');
  const tplCols = await win.evaluate(() => {
    const g = document.querySelector('.tpl-grid');
    return g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : 0;
  });
  check('模板每行 1 个', tplCols === 1, `${tplCols} 列`);

  // 切到"上方"档位
  await win.evaluate(() => window.__ptPrefs?.set({ panelSide: 'top' }));
  await sleep(600);
  const top = await win.evaluate(() => {
    const tabs = document.querySelector('.element-panel .elem-tabs');
    const col = document.querySelector('.element-panel .elem-col');
    return tabs && col
      ? { tabsTop: Math.round(tabs.getBoundingClientRect().top), colTop: Math.round(col.getBoundingClientRect().top) }
      : null;
  });
  check('设置成"上方"后页签条跑到内容列之上',
    Boolean(top) && top.tabsTop < top.colTop, JSON.stringify(top));
  await win.evaluate(() => window.__ptPrefs?.set({ panelSide: 'bottom' }));
  await sleep(300);
  await win.locator('.shell-drawer-btn.is-left').first().click().catch(() => {});
  await sleep(500);

  // ── ④ 会话页：多页卡片焦点 + 新建页 + 返回首页 ────────────────────────────
  await win.locator('.pt-bar1 .pt-btn[aria-label^="管理会话"]').first().click().catch(() => {});
  await win.waitForSelector('.sess-page', { timeout: 15000 }).catch(() => {});
  await sleep(1300);
  const sess = await win.evaluate(() => {
    const cur = document.querySelector('.sess-fold-card.is-current');
    const badge = cur?.querySelector('.sess-fold-cur');
    const add = document.querySelector('.sess-fold-add');
    const cs = cur ? getComputedStyle(cur) : null;
    return {
      folds: document.querySelectorAll('.sess-fold-card').length,
      current: Boolean(cur),
      badge: badge ? (badge.textContent || '').trim() : '',
      borderColor: cs ? cs.borderColor : '',
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      addTile: Boolean(add),
      addInActiveTab: Boolean(add && add.closest('.sess-card')?.classList.contains('is-active'))
    };
  });
  check('会话页多页卡片标出"当前页"（角标 + 主色描边）',
    sess.current && sess.badge === '当前' && sess.borderColor.includes('30, 136, 229'),
    JSON.stringify({ current: sess.current, badge: sess.badge, borderColor: sess.borderColor }));
  check('当前会话的多页卡片里有「新建页」小卡', sess.addTile && sess.addInActiveTab, JSON.stringify({ addTile: sess.addTile, inActive: sess.addInActiveTab }));

  // 点「新建页」→ 页数 +1，且新小卡先弹一下
  const addRes = await win.evaluate(async () => {
    const before = document.querySelectorAll('.sess-fold-card').length;
    document.querySelector('.sess-fold-add')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const arrived = document.querySelectorAll('.sess-fold-card.is-arrived, .sess-fold-add.is-arrived').length;
    await new Promise((r) => setTimeout(r, 900));
    return { before, after: document.querySelectorAll('.sess-fold-card').length, arrived };
  });
  check('在会话页新建页：多出一张小卡，且带"新增项目"同款弹出动画',
    addRes.after === addRes.before + 1 && addRes.arrived >= 1, JSON.stringify(addRes));

  // 返回首页（小房子）
  const homeBtn = await win.evaluate(() => {
    const b = document.querySelector('.pt-bar1 .pt-btn[aria-label="返回首页"]');
    return b ? { paths: b.querySelectorAll('svg path').length, disabled: b.disabled } : null;
  });
  check('会话页第一条栏有「返回首页」（小房子，3 段路径）',
    Boolean(homeBtn) && homeBtn.paths >= 3, JSON.stringify(homeBtn));
  await win.locator('.pt-bar1 .pt-btn[aria-label="返回首页"]').click().catch(() => {});
  await sleep(1200);
  const atHome = await win.evaluate(() => ({
    home: Boolean(document.querySelector('.empty-home, .home-resume')),
    sessGone: !document.querySelector('.sess-page'),
    homeBtn: Boolean(document.querySelector('.pt-bar1 .pt-btn[aria-label="返回首页"]'))
  }));
  check('点「返回首页」进首页，且按钮只在会话页出现',
    atHome.home && atHome.sessGone && atHome.homeBtn === false, JSON.stringify(atHome));

  check('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 手机端第 17 批契约：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });