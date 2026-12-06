// v0.4.7 第 9 批 · 多页工程验收（页面卡片栏 + 返回保持页 + 会话页分组 + 放大进入）
//
// 用法：node tests/e2e/probe-v047-pages.mjs
//
// 为什么这条探针必须存在：多页是**唯一会动工程文件形状**的功能，而且这一批把
// "页"的入口从画布上方的细页栏**搬到了顶部标签条**（整条变成页面卡片）。
// 纯函数单测验不了"点了卡片到底切没切""返回后还是不是原来那页"，所以用真 Electron 走一遍：
//   ① 单页：细页栏一页、没有删除键、独立一行不压画布、不进卡片模式
//   ② 点标签上的多页标识 → 全屏说明 → 转多页 → 顶部整条换成页面卡片
//   ③ 卡片：切页 / 双击改名 / ＋ 新页 / hover × 删页（保留确认与撤销语义）
//   ④ 宽屏下细页栏收起（两处都列页会重复），竖屏保留（它是唯一的切页入口）
//   ⑤ 返回：标签条回来、**仍停在返回前那页**；切到别的项目再回来 → 卡片栏又出现、页还是那页
//   ⑥ 存盘 → 重开：两页都在、名字在、manifest 标成「网站项目」；单页工程**没有** pages 字段
//   ⑦ 会话页：多页工程各页装在**一张大框**里（外层唯一投影，内层只描边）
//   ⑧ 会话卡片右键：单页才有「转为多页项目」（多页不出现任何"不能变单"的提示）
//   ⑨ 移动端：新建 → 卡片先"出现"、再放大进入编辑器；进入项目同样是放大进入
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

/** 页表 + 卡片栏 + 标签条的合并快照（一次 evaluate 拿全，避免断言之间状态漂移） */
const snap = () => {
  const txt = (el) => (el?.textContent || '').trim();
  const rect = (el) => (el ? el.getBoundingClientRect() : null);
  const bar = document.querySelector('.page-bar');
  const br = rect(bar);
  const tabBar = document.querySelector('.project-tab-bar');
  const tr = rect(tabBar);
  const cv = document.querySelector('.canvas-area');
  const cr = rect(cv);
  const cards = [...document.querySelectorAll('.page-cards .page-card')];
  const st = window.__sceneStore.getState();
  const activeCard = cards.find((c) => c.getAttribute('data-active') === '1');
  return {
    // 细页栏
    barVisible: !!bar && getComputedStyle(bar).display !== 'none' && br.height > 0,
    barHeight: br ? Math.round(br.height) : 0,
    barOverlapsCanvas: br && cr ? br.bottom > cr.top + 1 : false,
    chips: [...document.querySelectorAll('.page-bar .page-chip')].map((c) => ({
      id: c.getAttribute('data-page-id'),
      name: txt(c.querySelector('.page-chip-name')),
      active: c.getAttribute('data-active') === '1',
      hasX: !!c.querySelector('.page-chip-x')
    })),
    // 顶部：标签条 / 卡片栏
    tabBarHeight: tr ? Math.round(tr.height) : 0,
    tabItems: document.querySelectorAll('.project-tab-bar .tab-item').length,
    cardsMode: !!document.querySelector('.page-cards'),
    cardCount: cards.length,
    cardNames: cards.map((c) => txt(c.querySelector('.page-card-name'))),
    cardPaths: cards.map((c) => txt(c.querySelector('.page-card-path'))),
    activeCardName: txt(activeCard?.querySelector('.page-card-name')),
    hasAddCard: !!document.querySelector('.page-card-add'),
    hasBack: !!document.querySelector('.page-cards-back'),
    editingCard: !!document.querySelector('.page-card-input'),
    // 场景事实
    pageCount: st.pageCount(),
    activePageId: st.scene.activePageId || '',
    rootKids: st.scene.root.children.length,
    firstText: st.scene.root.children[0]?.text || '',
    past: st.history.past.length
  };
};

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-pages');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_NO_FOCUS: '1', BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setMinimumSize(320, 480); w.setSize(1440, 900); w.center(); });
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await win.waitForSelector('.page-bar', { timeout: 15000 });
  await sleep(600);

  // 先建第二个项目：后面要验"返回后能选别的项目 / 再次点这个多页项目的标签又进去"
  await win.locator('.tab-add-btn').click();
  await sleep(500);
  await win.locator('.tab-item').first().click();
  await sleep(500);
  const twoTabs = await win.evaluate(() => document.querySelectorAll('.tab-item').length);
  check('准备了两个标签（一个稍后转多页，一个单页对照）', twoTabs === 2, `tabs=${twoTabs}`);

  // ── ① 单页：细页栏一页、没有删除键、不压画布、不进卡片模式 ────────────────
  const s1 = await win.evaluate(snap);
  check('单页时细页栏有且只有一页', s1.chips.length === 1 && s1.chips[0].name === '首页' && s1.chips[0].active, JSON.stringify(s1.chips));
  check('只剩一页时没有删除键（否则会删成 0 页）', s1.chips[0].hasX === false);
  check('细页栏是独立一行、不压画布、可见',
    s1.barVisible && s1.barHeight >= 24 && s1.barHeight <= 40 && !s1.barOverlapsCanvas,
    `h=${s1.barHeight} visible=${s1.barVisible} overlaps=${s1.barOverlapsCanvas}`);
  check('单页工程不进页面卡片模式（顶部还是项目标签）', s1.cardsMode === false && s1.tabItems === 2, `cards=${s1.cardsMode} tabs=${s1.tabItems}`);

  // ── ② 标签上的多页标识 → 全屏说明 → 转多页 → 顶部换成页面卡片 ──────────────
  const tabBarH = s1.tabBarHeight;
  await win.locator('.tab-item.active .tab-pages-badge').first().click();
  await sleep(400);
  const modalText = await win.evaluate(() => (document.querySelector('.bc-multipage')?.textContent || '').replace(/\s+/g, ''));
  check('点标识弹出全屏「转为多页项目」说明', modalText.includes('转为多页项目'), modalText.slice(0, 40));
  check('说明里写清了"不能变回单页"', modalText.includes('不能变回单页'), '');
  await win.locator('.bc-multipage-actions button', { hasText: '转为多页项目' }).first().click();
  await sleep(700);

  const s2 = await win.evaluate(snap);
  check('转换后 store 里是 2 页', s2.pageCount === 2, `${s2.pageCount}`);
  check('顶部整条标签栏换成页面卡片（其他项目标签不再显示）',
    s2.cardsMode === true && s2.tabItems === 1, `cards=${s2.cardsMode} tabItems=${s2.tabItems}`);
  check('卡片数 = 页数，且当前是新建的那页', s2.cardCount === 2 && s2.activeCardName === '第 2 页',
    JSON.stringify(s2.cardNames) + ' active=' + s2.activeCardName);
  check('每张卡片都带导出文件名', s2.cardPaths.length === 2 && s2.cardPaths.every((p) => /\.html?$/i.test(p)),
    JSON.stringify(s2.cardPaths));
  check('卡片栏有「＋ 新页」与「返回」', s2.hasAddCard === true && s2.hasBack === true);
  check('卡片栏与项目标签条同高（不改变外壳预算）', Math.abs(s2.tabBarHeight - tabBarH) <= 1,
    `${s2.tabBarHeight} vs ${tabBarH}`);
  check('多页时画布上方的细页栏收起（两处都列页会重复）',
    s2.barVisible === false && s2.chips.length === 2, `visible=${s2.barVisible} chips=${s2.chips.length}`);

  // ── ③ 卡片操作：切页 / 改名 / ＋ 新页 / 删页 + 撤销 ───────────────────────
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '首页');
    c?.click();
  });
  await sleep(450);
  const s3 = await win.evaluate(snap);
  check('点卡片切到「首页」', s3.activeCardName === '首页' && s3.activePageId === 'p_default', `${s3.activeCardName}/${s3.activePageId}`);
  check('切页清空撤销栈（撤销不该跨页）', s3.past === 0, `past=${s3.past}`);

  // 改名：双击「第 2 页」→ 就地输入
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
  const s4 = await win.evaluate(snap);
  check('改名生效（卡片上就是新名字）', s4.cardNames.includes('关于'), JSON.stringify(s4.cardNames));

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
  const s5 = await win.evaluate(snap);
  check('「首页」看不到「关于」页的元素（内容没串）', s5.rootKids === 0, `kids=${s5.rootKids}`);
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.click();
  });
  await sleep(450);
  const s6 = await win.evaluate(snap);
  check('切回「关于」后元素还在', s6.rootKids === 1 && s6.firstText === '只在关于页', `${s6.rootKids}/${s6.firstText}`);

  // ＋ 新页：默认进改名态
  await win.locator('.page-card-add').click();
  await sleep(400);
  const s7 = await win.evaluate(snap);
  check('点「＋ 新页」多出一页', s7.pageCount === 3 && s7.cardCount === 3, `${s7.pageCount}/${s7.cardCount}`);
  check('新建页直接进入改名态（不用再双击）', s7.editingCard === true);
  await win.locator('.page-card-input').fill('联系');
  await win.locator('.page-card-input').press('Enter');
  await sleep(400);
  const s8 = await win.evaluate(snap);
  check('新页改名生效', s8.cardNames.includes('联系'), JSON.stringify(s8.cardNames));

  // 删空页：直接删（不弹确认），撤销能回来
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '联系');
    c?.querySelector('.page-card-x')?.click();
  });
  await sleep(500);
  const s9 = await win.evaluate(snap);
  const noConfirm = await win.evaluate(() => !document.querySelector('.bc-confirm'));
  check('删空页不弹确认、直接删掉（3 → 2）', s9.pageCount === 2 && noConfirm, `${s9.pageCount} confirm=${!noConfirm}`);
  check('删页进了撤销栈', s9.past > 0, `past=${s9.past}`);
  await win.evaluate(() => window.__sceneStore.getState().undo());
  await sleep(400);
  const s10 = await win.evaluate(snap);
  check('Ctrl+Z 能把删掉的页撤回来', s10.pageCount === 3, `${s10.pageCount}`);

  // 删有内容的页：先弹确认，撤销仍能恢复
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '联系');
    c?.querySelector('.page-card-x')?.click();
  });
  await sleep(450);
  const beforeDel = await win.evaluate(() => window.__sceneStore.getState().pageCount());
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.querySelector('.page-card-x')?.click();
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
  const s11 = await win.evaluate(snap);
  check('删页成功（2 → 1）', beforeDel === 2 && s11.pageCount === 1, `${beforeDel} → ${s11.pageCount}`);
  await win.evaluate(() => window.__sceneStore.getState().undo());
  await sleep(400);
  const s12 = await win.evaluate(snap);
  check('撤销把删掉的那页（含内容）恢复回来', s12.pageCount === 2 && s12.cardNames.includes('关于'),
    `${s12.pageCount} ${JSON.stringify(s12.cardNames)}`);

  // ── ④ 返回：标签条回来、页不变；切走再回来 → 卡片栏又出现、还是那页 ────────
  // 先停在「关于」
  await win.evaluate(() => {
    const c = [...document.querySelectorAll('.page-cards .page-card')]
      .find((x) => (x.querySelector('.page-card-name')?.textContent || '').trim() === '关于');
    c?.click();
  });
  await sleep(450);
  const beforeBack = await win.evaluate(snap);
  await win.evaluate(() => document.querySelector('.page-cards-back')?.click());
  await sleep(500);
  const s13 = await win.evaluate(snap);
  check('点返回 → 回到项目标签条（所有标签都在）', s13.cardsMode === false && s13.tabItems === 2,
    `cards=${s13.cardsMode} tabs=${s13.tabItems}`);
  check('返回后仍停在返回前那一页（页面没被重置）',
    s13.activePageId === beforeBack.activePageId && s13.firstText === '只在关于页',
    `${s13.activePageId} / ${s13.firstText}`);
  check('返回后细页栏仍然收起（多页工程的页由卡片栏代表）', s13.barVisible === false, `visible=${s13.barVisible}`);

  // 切到另一个（单页）项目：细页栏重新出现
  await win.evaluate(() => {
    const tabs = [...document.querySelectorAll('.project-tab-bar .tab-item')];
    tabs.find((t) => !t.querySelector('.tab-pages-badge[data-pages="multi"]'))?.click();
  });
  await sleep(600);
  const s14 = await win.evaluate(snap);
  check('切到单页项目后细页栏重新出现（只有多页才收起）',
    s14.barVisible === true && s14.chips.length === 1 && s14.cardsMode === false,
    `visible=${s14.barVisible} chips=${s14.chips.length}`);

  // 再次点那个多页项目的标签 → 又进卡片栏，且还是「关于」那页
  await win.evaluate(() => {
    document.querySelector('.project-tab-bar .tab-pages-badge[data-pages="multi"]')?.closest('.tab-item')?.click();
  });
  await sleep(600);
  const s15 = await win.evaluate(snap);
  check('再次点该多页项目的标签 → 卡片栏再次出现', s15.cardsMode === true && s15.cardCount === 2,
    `cards=${s15.cardsMode} n=${s15.cardCount}`);
  check('再次进入时仍是上次停留的那一页', s15.activeCardName === '关于' && s15.firstText === '只在关于页',
    `${s15.activeCardName} / ${s15.firstText}`);
  check('卡片模式下仍然只有当前项目一个标签代表（切换项目必须先返回）', s15.tabItems === 1, `${s15.tabItems}`);

  // ── ⑤ 存盘 → 重开 ─────────────────────────────────────────────────────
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

  // ── ⑥ 会话页：多页工程 = 一张大框（内层不重复投影） ──────────────────────
  // 回到刚才那个多页标签（上面的 openProjectFile 只是读了文件，没开标签）
  await win.evaluate((scene) => { window.__tabStore.getState().loadSceneSilently(scene); }, reopened.project.scene);
  await sleep(400);
  await waitSplashGone(win);

  // 切到竖屏外壳（会话页是竖屏的入口）
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setContentSize(412, 860);
    w.center();
  });
  await sleep(900);
  await waitSplashGone(win);
  const inStack = await win.evaluate(() => ({
    shell: document.querySelector('.app')?.getAttribute('data-shell'),
    barVisible: (() => { const b = document.querySelector('.page-bar'); return !!b && getComputedStyle(b).display !== 'none'; })(),
    chips: document.querySelectorAll('.page-bar .page-chip').length,
    cardsMode: !!document.querySelector('.page-cards')
  }));
  check('竖屏外壳：细页栏**保留**（那里没有卡片栏，它是唯一切页入口）',
    inStack.shell === 'stack' && inStack.chips === 2, JSON.stringify(inStack));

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
      foldNames: folds.map((f) => txt(f.querySelector('.sess-fold-name'))),
      foldShadow: folds[0] ? getComputedStyle(folds[0]).boxShadow : '',
      // ⚠ 边框宽度要 parseFloat：整套界面在 1.5 缩放屏上 1px 会算成 0.667px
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

  // ── ⑦ 移动端：新建项目 → 卡片先出现 → 放大进入编辑器 ─────────────────────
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

  // ── ⑧ 会话卡片右键：单页才有「转为多页项目」 ─────────────────────────────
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