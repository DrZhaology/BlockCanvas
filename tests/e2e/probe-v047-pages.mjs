// v0.4.7 第 4 批 · 多页工程验收（页面栏 + 切页 + 存读 + 删页 + 撤销）
//
// 用法：node tests/e2e/probe-v047-pages.mjs
//
// 为什么要有这条探针：多页是**唯一会动工程文件形状**的功能，光靠单测不够 ——
// 单测只验纯函数，验不了"页栏点了到底有没有切过去""存盘后重开是不是还在"。
// 这里用真 Electron 走一遍：
//   ① 单页时页栏只有一页、没有删除键
//   ② ＋ 新页 → 直接进入改名态 → 改名生效
//   ③ 两页的内容互不串（在第二页加元素，回第一页看不到）
//   ④ 切页清空撤销栈（撤销不该跨页）
//   ⑤ 存盘 → 重开：两页都在、名字在、manifest 标成「网站项目」
//   ⑥ 单页工程存盘后**没有** pages 字段（文件形状必须还是 v2）
//   ⑦ 删页（有内容时先确认）→ 撤销能把它恢复回来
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

/** 页栏快照（名字 / 当前页 / 是否有删除键） */
const barState = () => {
  const chips = [...document.querySelectorAll('.page-bar .page-chip')].map((c) => ({
    id: c.getAttribute('data-page-id'),
    name: (c.querySelector('.page-chip-name')?.textContent || '').trim(),
    active: c.getAttribute('data-active') === '1',
    hasX: !!c.querySelector('.page-chip-x')
  }));
  const bar = document.querySelector('.page-bar');
  const r = bar?.getBoundingClientRect();
  return {
    chips,
    editing: !!document.querySelector('.page-bar .page-chip-input'),
    hasAdd: !!document.querySelector('.page-bar .page-add'),
    height: r ? Math.round(r.height) : 0,
    // 页栏不能压在画布上（它是独立一行）
    overlapsCanvas: (() => {
      const cv = document.querySelector('.canvas-area');
      if (!r || !cv) return false;
      const cr = cv.getBoundingClientRect();
      return r.bottom > cr.top + 1;
    })()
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
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 900); w.center(); });
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await win.waitForSelector('.page-bar', { timeout: 15000 });
  await sleep(600);

  // ── ① 单页：一页、没有删除键 ────────────────────────────────────────────
  const s1 = await win.evaluate(barState);
  check('页栏渲染出来了', s1.chips.length === 1 && s1.hasAdd, JSON.stringify(s1.chips.map((c) => c.name)));
  check('单页时那一页叫「首页」且是当前页',
    s1.chips[0]?.name === '首页' && s1.chips[0]?.active === true, JSON.stringify(s1.chips[0]));
  check('只剩一页时没有删除键（否则会删成 0 页）', s1.chips[0]?.hasX === false);
  check('页栏是独立一行、不压画布', s1.height >= 24 && s1.height <= 40 && !s1.overlapsCanvas,
    `height=${s1.height} overlaps=${s1.overlapsCanvas}`);

  // ── ② 加第二页 → 自动进入改名态 ───────────────────────────────────────
  await win.locator('.page-bar .page-add').click();
  await sleep(400);
  const s2 = await win.evaluate(barState);
  check('点 ＋ 多出一页', s2.chips.length === 2, JSON.stringify(s2.chips.map((c) => c.name)));
  check('新建页直接进入改名态（不用再双击）', s2.editing === true);
  await win.locator('.page-bar .page-chip-input').fill('关于');
  await win.locator('.page-bar .page-chip-input').press('Enter');
  await sleep(400);
  const s3 = await win.evaluate(barState);
  check('改名生效', s3.chips.some((c) => c.name === '关于'), JSON.stringify(s3.chips.map((c) => c.name)));
  check('改名后当前页是「关于」', s3.chips.find((c) => c.active)?.name === '关于');
  check('两页时出现删除键', s3.chips.every((c) => c.hasX === true));

  const storeAfterAdd = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return { pageCount: st.pageCount(), activePageId: st.scene.activePageId, rootKids: st.scene.root.children.length };
  });
  check('store 里的页表也更新了（2 页）', storeAfterAdd.pageCount === 2, JSON.stringify(storeAfterAdd));
  check('新页是空的（root 没有子元素）', storeAfterAdd.rootKids === 0);

  // ── ③ 两页内容互不串 ───────────────────────────────────────────────────
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addElement('div');           // 在「关于」页加一个 div
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setText(id, '只在关于页');
  });
  await sleep(300);
  await win.evaluate(() => {
    const chips = [...document.querySelectorAll('.page-bar .page-chip')];
    chips.find((c) => (c.querySelector('.page-chip-name')?.textContent || '').trim() === '首页')?.click();
  });
  await sleep(500);
  const onHome = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return {
      activeName: (document.querySelector('.page-chip.is-active .page-chip-name')?.textContent || '').trim(),
      kids: st.scene.root.children.length,
      past: st.history.past.length
    };
  });
  check('切回「首页」后当前页正确', onHome.activeName === '首页', onHome.activeName);
  check('「首页」看不到「关于」页的元素（内容没串）', onHome.kids === 0, `kids=${onHome.kids}`);
  check('切页清空撤销栈（撤销不该跨页）', onHome.past === 0, `past=${onHome.past}`);

  await win.evaluate(() => {
    const chips = [...document.querySelectorAll('.page-bar .page-chip')];
    chips.find((c) => (c.querySelector('.page-chip-name')?.textContent || '').trim() === '关于')?.click();
  });
  await sleep(500);
  const backAbout = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return { kids: st.scene.root.children.length, text: st.scene.root.children[0]?.text || '' };
  });
  check('切回「关于」后元素还在', backAbout.kids === 1 && backAbout.text === '只在关于页', JSON.stringify(backAbout));

  // ── ④ 存盘 → 重开 ─────────────────────────────────────────────────────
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

  // 列表侧：manifest.meta.pageCount = 2 → 项目中心标成「网站项目」
  const listed = await win.evaluate(() => window.bc.listProjects());
  const mine = (listed || []).find((p) => p.fileName === '多页测试.bcproj');
  check('列表侧识别成「网站项目」', mine?.kind === 'site' && mine?.pageCount === 2,
    JSON.stringify({ kind: mine?.kind, pageCount: mine?.pageCount }));

  // ── ⑤ 单页工程：文件形状必须还是 v2（没有 pages 字段） ──────────────────
  const singlePath = join(DATA_DIR, 'projects', '单页测试.bcproj');
  const singleScene = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return { root: { id: 'root', type: 'div', style: {}, children: [] }, selectedId: null, selectedIds: [], tokens: [] };
  });
  await win.evaluate(([p, scene]) => window.bc.saveProject({ name: '单页测试', scene }, false, p), [singlePath, singleScene]);
  const singleBack = await win.evaluate((p) => window.bc.openProjectFile(p), singlePath);
  const singleJson = JSON.stringify(singleBack.project?.scene || {});
  check('单页工程存盘后**没有** pages 字段（形状仍是 v2）', !singleJson.includes('"pages"'), singleJson.slice(0, 120));
  check('单页工程读回与原场景一致（往返不增字段）',
    JSON.stringify(singleBack.project?.scene) === JSON.stringify(singleScene));

  // ── ⑥ 删页 + 撤销 ─────────────────────────────────────────────────────
  await win.evaluate((p) => window.bc.openProjectFile(p), target);
  await sleep(300);
  // 页栏反映的是**当前标签**的场景，这里直接用 store 装入刚打开的场景
  await win.evaluate((scene) => { window.__tabStore.getState().loadSceneSilently(scene); }, reopened.project.scene);
  await sleep(400);
  await waitSplashGone(win);

  const beforeDel = await win.evaluate(() => window.__sceneStore.getState().pageCount());
  await win.evaluate(() => {
    const chips = [...document.querySelectorAll('.page-bar .page-chip')];
    // 删「关于」页（它里面有元素 → 会先弹确认框）
    chips.find((c) => (c.querySelector('.page-chip-name')?.textContent || '').trim() === '关于')
      ?.querySelector('.page-chip-x')?.click();
  });
  await sleep(500);
  const confirmShown = await win.evaluate(() => {
    const m = document.querySelector('.bc-confirm');
    const btns = [...document.querySelectorAll('.bc-confirm button')].map((b) => (b.textContent || '').trim());
    return { shown: !!m, text: (m?.textContent || '').replace(/\s+/g, ' ').slice(0, 120), btns };
  });
  check('删有内容的页先弹确认框', confirmShown.shown === true, confirmShown.text);
  // 点「删除」
  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.bc-confirm button')]
      .find((b) => (b.textContent || '').trim() === '删除');
    btn?.click();
  });
  await sleep(600);
  const afterDel = await win.evaluate(() => ({
    count: window.__sceneStore.getState().pageCount(),
    chips: document.querySelectorAll('.page-bar .page-chip').length,
    past: window.__sceneStore.getState().history.past.length
  }));
  check('删页成功（2 → 1）', beforeDel === 2 && afterDel.count === 1, `${beforeDel} → ${afterDel.count}`);
  check('页栏同步（只剩一个 chip）', afterDel.chips === 1, `${afterDel.chips}`);
  check('删页进了撤销栈', afterDel.past > 0, `past=${afterDel.past}`);

  await win.evaluate(() => window.__sceneStore.getState().undo());
  await sleep(400);
  const undid = await win.evaluate(() => window.__sceneStore.getState().pageCount());
  check('Ctrl+Z 能把删掉的页撤回来', undid === 2, `${undid}`);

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
