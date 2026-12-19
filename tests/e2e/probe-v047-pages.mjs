import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 10 批 · 多页工程验收（标签条内的新建/首页按钮 + 页面卡片栏 + 会话页分组 + 动效类）
//
// 用法：node tests/e2e/probe-v047-pages.mjs
//
// 为什么这条探针必须存在：多页是**唯一会动工程文件形状**的功能，而且这一批把
// "页"的入口从画布上方的细页栏搬到了顶部标签条 —— 第 10 批又把细页栏**整条删掉**，
// 加页只剩标签上的单/多页 SVG 标识。纯函数单测验不了这些，所以用真 Electron 走一遍：
//   ① 标签条新形态：新建 / 返回首页两个按钮**紧跟最后一张卡片**、旧 .tab-add-btn 与
//      细页栏 .page-bar 都不再存在、标签恒有浮入动画
//   ② 单页加页入口 = 标签上的 SVG 标识（平时 opacity:0，点击仍有效）→ 全屏说明 → 转多页
//   ③ 进卡片的动画按 data-phase 走三档：in-sink（其他标签下沉）→ in-burst（分裂）→ in-ready
//   ④ 卡片：切页 / 双击改名 / ＋ 新页 / hover × 删页（确认与撤销语义都保留）
//   ⑤ 返回同样是三档：out-fade（按钮淡出）→ out-merge（页面聚合）→ out-rise（标签升回）
//   ⑥ 返回：标签条回来、**仍停在返回前那页**；再次点该多页项目的标签 → 又进卡片
//   ⑦ 关标签先挂 .is-closing（150ms 后才真关）
//   ⑧ 存盘 → 重开：两页都在、名字在、manifest 标成「网站项目」；单页工程**没有** pages 字段
//   ⑨ 会话页：多页工程各页装在**一张大框**里（外层唯一边框，内层只描边零投影）
//   ⑩ 会话卡片长按菜单：单页才有「转为多页项目」（多页不出现任何"不能变单"的提示）
//   ⑪ 移动端：新建 → 卡片先"出现"、再放大进入编辑器；进入项目同样是放大进入
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  → ' + detail : ''}`);
};

/** 标签条 + 卡片栏 + store 的合并快照（一次 evaluate 拿全，避免断言之间状态漂移） */
const snap = () => {
  const txt = (el) => (el?.textContent || '').trim();
  const rect = (el) => (el ? el.getBoundingClientRect() : null);
  const tabBar = document.querySelector('.project-tab-bar');
  const tr = rect(tabBar);
  const cards = [...document.querySelectorAll('.page-cards .page-card')];
  const activeCard = cards.find((c) => c.getAttribute('data-active') === '1');
  const stripTabs = [...document.querySelectorAll('.tab-strip .tab-item')];
  const actions = document.querySelector('.tab-strip-actions');
  const st = window.__sceneStore.getState();
  const tst = window.__tabStore.getState();
  return {
    // 顶部那一条
    tabBarHeight: tr ? Math.round(tr.height) : 0,
    barMode: tabBar?.getAttribute('data-bar') || '',
    barClass: tabBar?.className || '',
    // 页面卡片现在也是 .tab-item（为了和项目标签一模一样）→ 项目标签只在 .tab-strip 里数
    tabItems: stripTabs.length,
    stripTabs: stripTabs.length,
    actionsExists: !!actions,
    actionsInStrip: !!actions && !!actions.closest('.tab-strip'),
    // 「紧跟最后一张标签」：DOM 里 actions 的直接前一个兄弟就是最后那张标签
    actionsAfterLastTab: Boolean(actions && stripTabs.length && actions.previousElementSibling === stripTabs[stripTabs.length - 1]),
    actionsCount: actions ? actions.children.length : 0,
    // 旧入口 / 旧细页栏都该消失
    hasLegacyAdd: !!document.querySelector('.tab-add-btn'),
    legacyPageBar: document.querySelectorAll('.page-bar').length,
    // 单/多页标识
    badgePages: document.querySelector('.tab-item.active .tab-pages-badge')?.getAttribute('data-pages') || '',
    badgeOpacity: (() => {
      const b = document.querySelector('.tab-item.active .tab-pages-badge');
      return b ? parseFloat(getComputedStyle(b).opacity) : -1;
    })(),
    // 卡片栏
    cardsMode: !!document.querySelector('.page-cards'),
    cardCount: cards.length,
    cardNames: cards.map((c) => txt(c.querySelector('.page-card-name'))),
    cardPaths: cards.map((c) => txt(c.querySelector('.page-card-path'))),
    activeCardName: txt(activeCard?.querySelector('.page-card-name')),
    hasAddCard: !!document.querySelector('.page-card-add'),
    hasBack: !!document.querySelector('.page-cards-back'),
    backBadge: document.querySelector('.page-cards-back .tab-pages-badge')?.getAttribute('data-pages') || '',
    infoBadge: document.querySelector('.page-cards-info .tab-pages-badge')?.getAttribute('data-pages') || '',
    editingCard: !!document.querySelector('.page-card-input'),
    // 场景事实
    pageCount: st.pageCount(),
    activePageId: st.scene.activePageId || '',
    rootKids: st.scene.root.children.length,
    firstText: st.scene.root.children[0]?.text || '',
    past: st.history.past.length,
    tabCount: tst.tabs.length,
    activeTabId: tst.activeTabId || ''
  };
};

/** 计算样式里的动画名（不依赖时间：动画播完 animationName 仍在） */
const animNames = () => {
  const tab = document.querySelector('.tab-strip .tab-item');
  const strip = document.querySelector('.page-cards-strip');
  return {
    animMode: document.documentElement.getAttribute('data-bc-anim') || '',
    tabAnim: tab ? getComputedStyle(tab).animationName : '',
    stripAnim: strip ? getComputedStyle(strip).animationName : ''
  };
};

/**
 * 开始盯某个元素的 class 变化（用来抓 .is-closing / is-splitting，别死等 sleep）。
 * ⚠ 这两个函数是**页面内函数**（会被 evaluate 序列化进去），所以里面只用 DOM/window，
 *   不能引用这个文件里的任何变量。
 */
const startClassWatch = (selector) => {
  const el = document.querySelector(selector);
  if (!el) return false;
  window.__probeCls = [el.className || ''];
  const push = () => {
    const c = el.className || '';
    if (!window.__probeCls.includes(c)) window.__probeCls.push(c);
  };
  const mo = new MutationObserver(push);
  mo.observe(el, { attributes: true, attributeFilter: ['class'] });
  window.__probeMo = mo;
  return true;
};

const readClassWatch = () => {
  try { window.__probeMo?.disconnect(); } catch { /* 忽略 */ }
  const out = window.__probeCls || [];
  window.__probeCls = [];
  return out;
};

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-pages');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(320, 480); w.setSize(1440, 900);  });
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await win.waitForSelector('.tab-item', { timeout: 15000 });
  await win.waitForSelector('.tab-strip-actions', { timeout: 15000 });
  // 启动收尾：全局单例遮罩（.bc-global-scrim）比加载页多亮 220ms —— 不等它归零，
  // 第一次真实点击会被它拦掉（Playwright 会一直重试到超时）。best-effort，不等就继续。
  await win.waitForSelector('.bc-global-scrim[data-on="0"]', { timeout: 4000 }).catch(() => {});
  await sleep(600);

  // ── ① 标签条新形态：两个按钮紧跟最后一张卡片；旧入口已删 ──────────────────
  // 鼠标先移开：单页标识是 hover 才显形的，别让光标停在标签上把 opacity 变成 1
  await win.mouse.move(700, 520);
  await sleep(300);
  const s1 = await win.evaluate(snap);
  check('标签条里两个动作按钮都在（新建 / 返回首页）',
    s1.actionsExists && s1.actionsCount === 2 && s1.actionsInStrip === true,
    `count=${s1.actionsCount} inStrip=${s1.actionsInStrip}`);
  check('①「新建 / 返回首页」紧跟在最后一张标签之后（DOM 顺序，不是浮在最右）',
    s1.actionsAfterLastTab === true, `actions=${s1.actionsExists} after=${s1.actionsAfterLastTab}`);
  check('旧的最右侧 .tab-add-btn 已删除（被标签条内的按钮取代）', s1.hasLegacyAdd === false);
  check('画布上方的细页栏整条已删（.page-bar 不再存在于 DOM）', s1.legacyPageBar === 0, `page-bar=${s1.legacyPageBar}`);
  check('单页时没有页面卡片栏（还是项目标签条）',
    s1.cardsMode === false && s1.barMode === 'tabs' && s1.cardCount === 0,
    `cards=${s1.cardsMode} bar=${s1.barMode}`);
  check('加页入口 = 标签上的单/多页 SVG 标识（单页态 is-single）',
    s1.badgePages === 'single', `badge=${s1.badgePages}`);
  check('单页标识平时不显形（opacity 0，hover 才出现）',
    s1.badgeOpacity === 0, `opacity=${s1.badgeOpacity}`);
  const floatAnim = await win.evaluate(() => {
    const tab = document.querySelector('.tab-strip .tab-item');
    if (!tab) return null;
    const plain = getComputedStyle(tab).animationName;
    // v0.4.7 第 14 批：浮入动画收窄到「真正新开的标签」(.is-entering)。
    // 以前挂在 .tab-item 公共类上，页面卡片也带着这个类 → 相位一变就从 0 重播（"闪烁很多下"）。
    tab.classList.add('is-entering');
    const entering = getComputedStyle(tab).animationName;
    tab.classList.remove('is-entering');
    return { plain, entering };
  });
  check('浮入动画只给"新开的标签"（.is-entering），普通标签不再常挂',
    Boolean(floatAnim) && floatAnim.plain === 'none' && floatAnim.entering.includes('bcTabFloatIn'),
    `plain=${floatAnim?.plain} entering=${floatAnim?.entering}`);

  // ── ② 第二个标签（用标签条里的新建按钮）+ 单页 → 多页 ────────────────────
  await win.locator('.tab-add-inline').click();
  await sleep(600);
  const s2 = await win.evaluate(snap);
  check('点标签条里的新建按钮多出一个标签', s2.tabCount === 2 && s2.stripTabs === 2, `${s2.tabCount}/${s2.stripTabs}`);
  // 回到第一个项目
  await win.evaluate(() => document.querySelectorAll('.tab-strip .tab-item')[0]?.click());
  await sleep(600);
  const s3 = await win.evaluate(snap);
  check('可以在两个标签之间切换，且仍是标签条（没进卡片）',
    s3.stripTabs === 2 && s3.cardsMode === false, `tabs=${s3.stripTabs} cards=${s3.cardsMode}`);
  const tabBarH = s3.tabBarHeight;

  // 进入多页的三档动画：标签下沉 → 卡片分裂 → 返回/＋ 淡入
  // （第 13 批按用户口述重排；用 data-phase 抓顺序，不靠死等）
  await win.locator('.tab-item.active .tab-pages-badge').first().click({ force: true });
  await sleep(450);
  const modalText = await win.evaluate(() => (document.querySelector('.bc-multipage')?.textContent || '').replace(/\s+/g, ''));
  check('点标识弹出全屏「转为多页项目」说明', modalText.includes('转为多页项目'), modalText.slice(0, 40));
  check('说明里写清了"不能变回单页"', modalText.includes('不能变回单页'), '');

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
  const s4 = await win.evaluate(snap);
  check('转换后 store 里是 2 页', s4.pageCount === 2, `${s4.pageCount}`);
  check('③ 进入多页按「标签下沉 → 分裂 → 按钮淡入」三档推进',
    enterSeq.bar[0] === 'in-sink' && enterSeq.bar[1] === 'in-burst' && enterSeq.bar[2] === 'in-ready',
    enterSeq.bar.join(' > '));
  check('③b 页面标签逐张「分裂」入场（bcPageCardIn，按 --i 错开）',
    enterSeq.anims.includes('bcPageCardIn'), enterSeq.anims.join(','));
  check('③c 返回 / ＋ 要等分裂播完才淡入（burst → ready 分两档）',
    enterSeq.cards.join('>') === 'burst>ready', enterSeq.cards.join('>'));

  // ── ③ 卡片栏本体 ──────────────────────────────────────────────────────
  check('顶部整条换成页面卡片（其他项目标签不再显示）',
    s4.cardsMode === true && s4.barMode === 'pages' && s4.tabItems === 0 && s4.hasBack === true,
    `cards=${s4.cardsMode} bar=${s4.barMode} tabs=${s4.tabItems}`);
  check('卡片数 = 页数，且当前是新建的那页', s4.cardCount === 2 && s4.activeCardName === '第 2 页',
    JSON.stringify(s4.cardNames) + ' active=' + s4.activeCardName);
  check('每张卡片都带导出文件名', s4.cardPaths.length === 2 && s4.cardPaths.every((p) => /\.html?$/i.test(p)),
    JSON.stringify(s4.cardPaths));
  check('卡片栏有「＋ 新页」与「返回」', s4.hasAddCard === true && s4.hasBack === true);
  check('当前项目的单/多页标识在右侧信息区（不再挤在返回按钮上，避免误点）',
    s4.infoBadge === 'multi', `badge=${s4.infoBadge} backBadge=${s4.backBadge}`);
  check('卡片栏与项目标签条同高（不改变外壳预算）', Math.abs(s4.tabBarHeight - tabBarH) <= 1, `${s4.tabBarHeight} vs ${tabBarH}`);
  check('多页时也没有细页栏（整条已删，不是收起）', s4.legacyPageBar === 0, `page-bar=${s4.legacyPageBar}`);
  check('标签条里的新建按钮在卡片模式下不渲染（入口是卡片末尾的 ＋ 新页）',
    s4.actionsExists === false, `actions=${s4.actionsExists}`);
  check('卡片栏右侧不再重复写「N 页」（页数已在标识里）',
    await win.evaluate(() => !document.querySelector('.page-cards-info-num')
      && !!document.querySelector('.page-cards-info .tab-pages-badge')));

  // ── ④ 卡片操作：切页 / 改名 / ＋新页 / 删页 + 撤销 ───────────────────────
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '首页');
    c?.click();
  });
  await sleep(450);
  const s5 = await win.evaluate(snap);
  check('点卡片切到「首页」', s5.activeCardName === '首页' && s5.activePageId === 'p_default', `${s5.activeCardName}/${s5.activePageId}`);
  check('切页清空撤销栈（撤销不该跨页）', s5.past === 0, `past=${s5.past}`);

  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '第 2 页');
    c?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(300);
  const editingCard = await win.evaluate(() => !!document.querySelector('.page-card-input'));
  check('双击卡片进入就地改名', editingCard === true, String(editingCard));
  await win.locator('.page-card-input').fill('关于');
  await win.locator('.page-card-input').press('Enter');
  await sleep(400);
  const s6 = await win.evaluate(snap);
  check('改名生效（卡片上就是新名字）', s6.cardNames.includes('关于'), JSON.stringify(s6.cardNames));

  // 两页内容互不串
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.click();
  });
  await sleep(450);
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('div');
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setText(id, '只在关于页');
  });
  await sleep(300);
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '首页');
    c?.click();
  });
  await sleep(450);
  const s7 = await win.evaluate(snap);
  check('「首页」看不到「关于」页的元素（内容没串）', s7.rootKids === 0, `kids=${s7.rootKids}`);
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.click();
  });
  await sleep(450);
  const s8 = await win.evaluate(snap);
  check('切回「关于」后元素还在', s8.rootKids === 1 && s8.firstText === '只在关于页', `${s8.rootKids}/${s8.firstText}`);

  await win.locator('.page-card-add').click();
  await sleep(400);
  const s9 = await win.evaluate(snap);
  check('点「＋ 新页」多出一页', s9.pageCount === 3 && s9.cardCount === 3, `${s9.pageCount}/${s9.cardCount}`);
  check('新建页直接进入改名态（不用再双击）', s9.editingCard === true);
  await win.locator('.page-card-input').fill('联系');
  await win.locator('.page-card-input').press('Enter');
  await sleep(400);
  const s10 = await win.evaluate(snap);
  check('新页改名生效', s10.cardNames.includes('联系'), JSON.stringify(s10.cardNames));

  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '联系');
    c?.querySelector('.tab-close-btn')?.click();
  });
  await sleep(500);
  const s11 = await win.evaluate(snap);
  const noConfirm = await win.evaluate(() => !document.querySelector('.bc-confirm'));
  check('删空页不弹确认、直接删掉（3 → 2）', s11.pageCount === 2 && noConfirm, `${s11.pageCount} confirm=${!noConfirm}`);
  check('删页进了撤销栈', s11.past > 0, `past=${s11.past}`);
  await win.evaluate(() => window.__sceneStore.getState().undo());
  await sleep(400);
  const s12 = await win.evaluate(snap);
  check('Ctrl+Z 能把删掉的页撤回来', s12.pageCount === 3, `${s12.pageCount}`);

  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '联系');
    c?.querySelector('.tab-close-btn')?.click();
  });
  await sleep(450);
  const beforeDel = await win.evaluate(() => window.__sceneStore.getState().pageCount());
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.querySelector('.tab-close-btn')?.click();
  });
  await sleep(500);
  const confirmShown = await win.evaluate(() => {
    const m = document.querySelector('.bc-confirm');
    return { shown: !!m, text: (m?.textContent || '').replace(/\s+/g, ' ').slice(0, 100) };
  });
  check('删有内容的页先弹确认框', confirmShown.shown === true, confirmShown.text);
  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.bc-confirm button')].find((b) => (b.textContent || '').trim() === '删除');
    btn?.click();
  });
  await sleep(600);
  const s13 = await win.evaluate(snap);
  check('删页成功（2 → 1）', beforeDel === 2 && s13.pageCount === 1, `${beforeDel} → ${s13.pageCount}`);
  await win.evaluate(() => window.__sceneStore.getState().undo());
  await sleep(400);
  const s14 = await win.evaluate(snap);
  check('撤销把删掉的那页（含内容）恢复回来', s14.pageCount === 2 && s14.cardNames.includes('关于'),
    `${s14.pageCount} ${JSON.stringify(s14.cardNames)}`);
  // 停在「关于」再返回（下面要验"返回保持页"）
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.click();
  });
  await sleep(450);

  // ── ⑤ 返回（split-out）+ 再进入 ────────────────────────────────────────
  const beforeBack = await win.evaluate(snap);
  const backAnim = await win.evaluate(async () => {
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
  const s15 = await win.evaluate(snap);
  check('点返回 → 回到项目标签条（所有标签都在）', s15.cardsMode === false && s15.stripTabs === 2,
    `cards=${s15.cardsMode} tabs=${s15.stripTabs}`);
  check('返回后仍停在返回前那一页（页面没被重置）',
    s15.activePageId === beforeBack.activePageId && s15.firstText === '只在关于页',
    `${s15.activePageId} / ${s15.firstText}`);
  check('退出多页按「按钮淡出 → 页面聚合 → 标签升回」三档推进（第 13 批新顺序）',
    backAnim.bar[0] === 'out-fade' && backAnim.bar[1] === 'out-merge' && backAnim.bar[2] === 'out-rise',
    backAnim.bar.join(' > '));
  check('聚合前返回 / ＋ 先淡出，页面再向原位置收拢',
    backAnim.cards.join('>') === 'fade>merge', backAnim.cards.join('>'));
  check('标签条里的新建/返回首页按钮回来了（卡片模式外一直都在）',
    s15.actionsExists === true && s15.actionsAfterLastTab === true);

  // 切到单页项目：不出现卡片栏
  await win.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tab-strip .tab-item')];
    tabs.find((t) => !t.querySelector('.tab-pages-badge[data-pages="multi"]'))?.click();
  });
  await sleep(600);
  const s16 = await win.evaluate(snap);
  check('切到单页项目：仍是标签条、没有卡片栏、也没有细页栏',
    s16.cardsMode === false && s16.cardCount === 0 && s16.legacyPageBar === 0,
    `cards=${s16.cardsMode} chips=${s16.cardCount} bar=${s16.legacyPageBar}`);

  // 再次点那个多页项目的标签 → 又进卡片栏，且还是「关于」那页
  await win.evaluate(() => {
    document.querySelector('.tab-strip .tab-pages-badge[data-pages="multi"]')?.closest('.tab-item')?.click();
  });
  await sleep(700);
  const s17 = await win.evaluate(snap);
  check('再次点该多页项目的标签 → 卡片栏再次出现', s17.cardsMode === true && s17.cardCount === 2,
    `cards=${s17.cardsMode} n=${s17.cardCount}`);
  check('再次进入时仍是上次停留的那一页', s17.activeCardName === '关于' && s17.firstText === '只在关于页',
    `${s17.activeCardName} / ${s17.firstText}`);
  check('卡片模式下仍只有当前项目一个"标签"代表（切换项目必须先返回）', s17.tabItems === 0 && s17.hasBack === true, `tabs=${s17.tabItems} back=${s17.hasBack}`);

  // ── ⑥ 关闭标签：先挂 .is-closing 再真关 ────────────────────────────────
  await win.evaluate(() => document.querySelector('.page-cards-back')?.click());
  await sleep(650);
  await win.locator('.tab-add-inline').click();
  await sleep(600);
  const s18 = await win.evaluate(snap);
  check('用标签条里的新建按钮再建一个标签（临时，马上关掉）', s18.tabCount === 3, `${s18.tabCount}`);
  const closingProbe = await win.evaluate(async () => {
    const el = [...document.querySelectorAll('.tab-strip .tab-item')].pop();
    if (!el) return { ok: false, cls: [] };
    const seen = [el.className || ''];
    const push = () => {
      const c = el.className || '';
      if (!seen.includes(c)) seen.push(c);
    };
    const mo = new MutationObserver(push);
    mo.observe(el, { attributes: true, attributeFilter: ['class'] });
    el.querySelector('.tab-close-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // 只盯 600ms：关闭动画 150ms，之后节点会被移除
    const t0 = performance.now();
    while (performance.now() - t0 < 600) {
      await new Promise((r) => setTimeout(r, 30));
    }
    mo.disconnect();
    return { ok: true, cls: seen };
  });
  check('② 关标签先挂 .is-closing（向下退出的动画先播，150ms 后才真关）',
    closingProbe.ok === true && closingProbe.cls.some((c) => String(c).includes('is-closing')),
    JSON.stringify(closingProbe.cls || []).slice(0, 120));
  await sleep(500);
  const s19 = await win.evaluate(snap);
  check('关闭动画之后标签真的被关掉（3 → 2）', s19.tabCount === 2, `${s19.tabCount}`);

  // ── ⑦ 返回首页按钮（bc:go-home → 会话页），会话都保留 ──────────────────
  // 关完标签后多页项目重新成为当前标签 → 又进了卡片模式；按钮只在标签条里，先返回
  await win.evaluate(() => document.querySelector('.page-cards-back')?.click());
  await sleep(700);
  const beforeHome = await win.evaluate(() => window.__tabStore.getState().tabs.length);
  await win.evaluate(() => document.querySelector('.tab-home-inline')?.click());
  await sleep(900);
  const home = await win.evaluate(() => ({
    home: !!document.querySelector('.empty-home'),
    sess: !!document.querySelector('.sess-page'),
    workspace: !!document.querySelector('.workspace'),
    tabs: window.__tabStore.getState().tabs.length
  }));
  check('点「返回首页」切到真正的首页（不是会话页）', home.home === true && home.sess === false && home.workspace === false, JSON.stringify(home));
  check('返回首页不动会话（标签一个不少）', home.tabs === beforeHome, `${home.tabs}/${beforeHome}`);

  // 从首页回来：点「继续当前会话」回到编辑器（进去前那次返回的状态会保留，所以先是标签条）
  await win.evaluate(() => document.querySelector('.home-resume')?.click());
  await sleep(1100);
  const afterResume = await win.evaluate(snap);
  check('从首页能回到编辑器，且标签一个不少', afterResume.tabItems >= 2, `tabs=${afterResume.tabItems}`);
  // 再点那个多页项目的标签，重新进入卡片模式（用户要求：再次点击就再次进入）
  await win.evaluate(() => {
    const multi = [...document.querySelectorAll('.tab-strip .tab-item')]
      .find((t) => t.querySelector('.tab-pages-badge[data-pages="multi"]'));
    multi.click();
  });
  await sleep(1000);
  const s20 = await win.evaluate(snap);
  check('再次点多页标签会重新进入卡片模式', s20.cardsMode === true && s20.cardCount >= 1,
    `cards=${s20.cardsMode} n=${s20.cardCount}`);

  // ── ⑧ 存盘 → 重开 ─────────────────────────────────────────────────────
  const target = join(DATA_DIR, 'projects', '多页测试.bcproj');
  const saved = await win.evaluate(([p]) => {
    const scene = window.__sceneStore.getState().scene;
    return window.bc.saveProject({ name: '多页测试', scene }, false, p);
  }, [target]);
  check('多页工程保存成功', saved.ok === true, JSON.stringify(saved));

  const reopened = await win.evaluate((p) => window.bc.openProjectFile(p), target);
  const og = JSON.stringify(reopened.project?.scene || {});
  check('重开后读得出工程', reopened.ok === true, String(reopened.error || ''));
  check('重开后是 2 页', Array.isArray(reopened.project?.scene?.pages) && reopened.project.scene.pages.length === 2,
    `${reopened.project?.scene?.pages?.length}`);
  check('重开后两页名字都在',
    (reopened.project?.scene?.pages || []).map((p) => p.name).join(',') === '首页,关于',
    (reopened.project?.scene?.pages || []).map((p) => p.name).join(','));
  check('重开后两页的树各自独立',
    og.includes('只在关于页') && (reopened.project?.scene?.pages?.[0]?.root?.children?.length === 0),
    `首页 kids=${reopened.project?.scene?.pages?.[0]?.root?.children?.length}`);

  const listed = await win.evaluate(() => window.bc.listProjects());
  const mine = (listed || []).find((p) => p.fileName === '多页测试.bcproj');
  check('列表侧识别成「网站项目」', mine?.kind === 'site' && mine?.pageCount === 2,
    JSON.stringify({ kind: mine?.kind, pageCount: mine?.pageCount }));

  const singlePath = join(DATA_DIR, 'projects', '单页测试.bcproj');
  const singleScene = await win.evaluate(() => ({
    root: { id: 'root', type: 'div', style: {}, children: [] }, selectedId: null, selectedIds: [], tokens: []
  }));
  await win.evaluate(([p, scene]) => window.bc.saveProject({ name: '单页测试', scene }, false, p), [singlePath, singleScene]);
  const singleBack = await win.evaluate((p) => window.bc.openProjectFile(p), singlePath);
  const singleJson = JSON.stringify(singleBack.project?.scene || {});
  check('单页工程存盘后**没有** pages 字段（形状仍是 v2）', !singleJson.includes('"pages"'), singleJson.slice(0, 100));
  check('单页工程读回与原场景一致（往返不增字段）',
    JSON.stringify(singleBack.project?.scene) === JSON.stringify(singleScene));

  // ── ⑨ 会话页：多页工程 = 一张大框（内层不重复投影） ──────────────────────
  // 上面 openProjectFile 只是读了文件、没开标签；把场景装回当前标签
  await win.evaluate((scene) => { window.__tabStore.getState().loadSceneSilently(scene); }, reopened.project.scene);
  await sleep(400);
  await waitSplashGone(win);

  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(412, 860);
    
  });
  await sleep(900);
  await waitSplashGone(win);
  const inStackDefault = await win.evaluate(() => {
    const bar = document.querySelector('.page-bar');
    return {
      shell: document.querySelector('.app')?.getAttribute('data-shell'),
      hasPageBar: Boolean(bar),
      pageCount: window.__sceneStore.getState().pageCount()
    };
  });
  /**
   * v0.4.7 第 17 批（用户改口径）：「把这类切换全部放到会话，保持画布的整洁统一」
   * → 竖屏这条细页栏改成**设置项、默认关**。所以先断言"默认确实没有"，
   * 再用 __ptPrefs 把开关拨开、断言"打开后有，且按触摸尺寸"。
   */
  check('竖屏默认不显示页栏（第 17 批：改成设置项、默认关，页面切换都进会话）',
    inStackDefault.shell === 'stack' && inStackDefault.hasPageBar === false,
    JSON.stringify(inStackDefault));

  await win.evaluate(() => window.__ptPrefs?.set({ pageBar: true }));
  await sleep(700);
  const inStack = await win.evaluate(() => {
    const bar = document.querySelector('.page-bar');
    const chips = [...document.querySelectorAll('.page-bar .page-chip')];
    const h = chips[0]?.getBoundingClientRect().height ?? 0;
    return {
      shell: document.querySelector('.app')?.getAttribute('data-shell'),
      hasPageBar: Boolean(bar),
      chipCount: chips.length,
      chipH: Math.round(h),
      cardsMode: !!document.querySelector('.page-cards'),
      pageCount: window.__sceneStore.getState().pageCount()
    };
  });
  check('打开设置项后：多页工程有切页入口（细页栏回来）',
    inStack.shell === 'stack' && inStack.hasPageBar === true && inStack.chipCount >= 1,
    JSON.stringify(inStack));
  check('竖屏的页签按触摸目标定尺寸（≥30px 高，手指点得准）',
    inStack.chipH >= 30, `${inStack.chipH}px`);

  await win.evaluate(() => {
    const btns = [...document.querySelectorAll('.pt-bar1 .pt-btn')];
    btns.find((b) => (b.getAttribute('aria-label') || '').includes('管理会话'))?.click();
  });
  await sleep(1100);
  const sess = await win.evaluate(() => {
    const txt = (el) => (el?.textContent || '').trim();
    const multi = document.querySelector('.sess-card.is-multi');
    const folds = multi ? [...multi.querySelectorAll('.sess-fold-card')] : [];
    const outer = multi?.getBoundingClientRect();
    const outerCs = multi ? getComputedStyle(multi) : null;
    const gridCols = getComputedStyle(document.querySelector('.sess-grid') || document.body).gridTemplateColumns;
    return {
      exists: !!multi,
      pages: multi?.getAttribute('data-pages'),
      foldCount: folds.length,
      foldNames: folds.map((f) => txt(f.querySelector('.sess-fold-name')).replace(/^当前/, '')),
      foldShadow: folds[0] ? getComputedStyle(folds[0]).boxShadow : '',
      // ⚠ 边框宽度要 parseFloat：1.5 缩放屏上 1px 会算成 0.667px
      outerBorderWidth: outerCs ? parseFloat(outerCs.borderTopWidth) : 0,
      outerBorderStyle: outerCs ? outerCs.borderTopStyle : '',
      outerW: outer ? Math.round(outer.width) : 0,
      gridCols,
      vw: window.innerWidth,
      hasClose: !!multi?.querySelector('.sess-close'),
      thumbs: folds.filter((f) => !!f.querySelector('.sess-thumb')).length
    };
  });
  check('会话页里多页工程是一张整体大框', sess.exists === true && sess.pages === '2', `pages=${sess.pages}`);
  check('大框内每一页各有一格（2 格，名字都在）',
    sess.foldCount === 2 && sess.foldNames.includes('关于'), JSON.stringify(sess.foldNames));
  check('内层小卡不重复投影（box-shadow: none）', sess.foldShadow === 'none', sess.foldShadow);
  check('外层卡保留唯一一层边框',
    sess.outerBorderStyle === 'solid' && sess.outerBorderWidth > 0.3,
    `${sess.outerBorderWidth}px ${sess.outerBorderStyle}`);
  check('大框横跨整行、比半行宽（真的"包在一起"）',
    sess.outerW > sess.vw * 0.8, `w=${sess.outerW} vw=${sess.vw} cols=${sess.gridCols}`);
  check('每页都有缩略图、卡片上仍有关闭键', sess.thumbs === 2 && sess.hasClose === true, `thumbs=${sess.thumbs}`);

  // ── ⑩ 移动端：新建项目 → 卡片先出现 → 放大进入编辑器 ─────────────────────
  const arrived = await win.evaluate(async () => {
    const btn = document.querySelector('.sess-addnew');
    if (!btn) return { ok: false, why: 'no .sess-addnew' };
    btn.click();
    const t0 = performance.now();
    let sawArrived = false;
    while (performance.now() - t0 < 900) {
      if (document.querySelector('.sess-card.is-arrived')) { sawArrived = true; break; }
      await new Promise((r) => setTimeout(r, 40));
    }
    return { ok: sawArrived };
  });
  check('点「新建页面」先出现一张新卡片（有出现动画类）', arrived.ok === true, JSON.stringify(arrived));

  const zoom = await win.evaluate(async () => {
    const t0 = performance.now();
    let sawZoom = '';
    let sawEditor = false;
    while (performance.now() - t0 < 2500) {
      sawZoom = sawZoom || document.documentElement.dataset.vtzoom || '';
      if (document.querySelector('.pt-bar2') && !document.querySelector('.sess-page')) sawEditor = true;
      if (sawZoom && sawEditor) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    return { sawZoom, sawEditor, tabs: window.__tabStore.getState().tabs.length };
  });
  check('新建后自动进入编辑器', zoom.sawEditor === true, JSON.stringify(zoom));
  check('进入编辑器挂了「放大进入」标记（data-vtzoom=in）', zoom.sawZoom === 'in', zoom.sawZoom);

  // ── ⑪ 会话卡片长按菜单：单页才有「转为多页项目」 ─────────────────────────
  await win.evaluate(() => {
    const btns = [...document.querySelectorAll('.pt-bar1 .pt-btn')];
    btns.find((b) => (b.getAttribute('aria-label') || '').includes('管理会话'))?.click();
  });
  await sleep(1100);

  const openMenu = async (selector) => {
    await win.evaluate((sel) => {
      const card = document.querySelector(sel);
      card?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    }, selector);
    await sleep(650);
    return win.evaluate(() => ({
      open: !!document.querySelector('.sess-menu'),
      items: [...document.querySelectorAll('.sess-menu button')].map((b) => (b.textContent || '').trim())
    }));
  };

  const singleMenu = await openMenu('.sess-card[data-pages="1"]');
  check('单页会话卡的长按菜单有「转为多页项目」',
    singleMenu.open === true && singleMenu.items.includes('转为多页项目'), JSON.stringify(singleMenu.items));

  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.sess-menu button')].find((b) => (b.textContent || '').trim() === '转为多页项目');
    btn?.click();
  });
  await sleep(500);
  const convModal = await win.evaluate(() => {
    const m = document.querySelector('.bc-multipage');
    const scrim = document.querySelector('.bc-multipage-scrim');
    return m
      ? { text: (m.textContent || '').replace(/\s+/g, ''), atBody: scrim?.parentElement === document.body }
      : null;
  });
  check('移动端转多页用的是和电脑端同一个全屏说明（Portal 到 body）',
    Boolean(convModal) && convModal.text.includes('转为多页项目') && convModal.atBody === true,
    convModal ? convModal.text.slice(0, 30) : 'no modal');
  await win.locator('.bc-multipage-actions button', { hasText: '转为多页项目' }).first().click();
  await sleep(900);
  const afterConv = await win.evaluate(() => ({
    pageCount: window.__sceneStore.getState().pageCount(),
    multi: document.querySelectorAll('.sess-card.is-multi').length,
    modalGone: !document.querySelector('.bc-multipage')
  }));
  check('确认后真的转成多页（2 页）并关闭弹层', afterConv.pageCount === 2 && afterConv.modalGone === true,
    JSON.stringify(afterConv));
  check('会话卡立刻变成"大框包多页"', afterConv.multi >= 2, `multi cards=${afterConv.multi}`);

  const multiMenu = await openMenu('.sess-card.is-multi');
  check('多页会话卡的菜单里没有「转为多页项目」（多不可变单，提示也不写）',
    multiMenu.open === true && !multiMenu.items.includes('转为多页项目') && !multiMenu.items.some((t) => t.includes('单页')),
    JSON.stringify(multiMenu.items));

  check('整个过程中没有页面异常', errs.length === 0, errs.slice(0, 3).join(' | '));

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n===== ${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) {
    for (const f of failed) console.log(' - ' + f.name);
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });