import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.7 第 17 批 · 手机端适配的视觉留证 + 几何硬指标
// 用法：node tests/e2e/shots-pt17.mjs
//
// 截什么：
//   17-desktop-pocket        桌面底部布局、模板口袋撑开 → 「收拢口袋」按钮必须看得见字
//   17-pt-canvas             手机端默认（多页横条**关**）→ 画布上方没有那条横条
//   17-pt-pagebar-on         手机端打开设置项 → 横条（高 46、页签 38、叉号常显）
//   17-pt-panel-element      抽屉里的元素面板（三个按钮在**下方**横排）
//   17-pt-panel-templates    模板（每行 1 个）
//   17-pt-panel-assets       素材（每行 3 个）
//   17-pt-panel-top          设置改成"上方" → 切换栏跑到顶上
//   17-pt-sessions           会话页：多页项目大卡片 + 当前页焦点 + 「新建页」虚线小卡
//   17-pt-sessions-bar       会话页第一条栏最左的「返回首页」小房子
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
const OUT = resolve(ROOT, 'tests/e2e/shots-pt17');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function seedAssets(dataDir, n) {
  const dir = join(dataDir, 'cache', 'assets');
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < n; i += 1) {
    writeFileSync(join(dir, `seed${i.toString(16).padStart(4, '0')}.png`), PNG);
  }
}

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-shots-pt17');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  seedAssets(DATA_DIR, 7);
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));

  const size = async (w, h) => {
    await app.evaluate(({ BrowserWindow }, [ww, hh]) => {
      const bw = BrowserWindow.getAllWindows()[0];
      bw.setMinimumSize(300, 400);
      bw.setContentSize(ww, hh);
      b
    }, [w, h]);
    await sleep(700);
  };

  const shot = async (name, sel, pad = 6) => {
    let clip = null;
    if (sel) {
      clip = await win.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.max(0, r.x), y: Math.max(0, r.y), width: r.width, height: r.height };
      }, sel).catch(() => null);
    }
    const opts = { path: resolve(OUT, `${name}.png`), timeout: 20000 };
    if (clip) {
      opts.clip = {
        x: Math.max(0, clip.x - pad),
        y: Math.max(0, clip.y - pad),
        width: Math.min(clip.width + pad * 2, 1600),
        height: Math.min(clip.height + pad * 2, 900)
      };
    }
    await win.screenshot(opts).catch(() => {});
    console.log('shot', name + (clip ? '' : ' (whole window)'));
  };

  const setPrefs = async (patch) => {
    await win.evaluate((p) => {
      let cur = {};
      try { cur = JSON.parse(localStorage.getItem('bc-pt-prefs') || '{}'); } catch { /* ignore */ }
      localStorage.setItem('bc-pt-prefs', JSON.stringify({ ...cur, ...p }));
    }, patch);
    await win.reload();
    await ensureEditor(win);
    await win.waitForSelector('.pt-bar1', { timeout: 20000 }).catch(() => {});
    await sleep(900);
  };

  const clickTab = async (label) => {
    await win.evaluate((l) => {
      const b = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
        .find((x) => (x.textContent || '').trim() === l);
      b?.click();
    }, label);
    await sleep(700);
  };

  // ── ① 桌面：口袋按钮（撑开状态必须是主色底 + 白字，不能被白底白字吃掉） ──────
  await size(1440, 900);
  await ensureEditor(win);
  await win.evaluate(() => { localStorage.setItem('bc-layout', JSON.stringify('bottom')); });
  await win.reload();
  await ensureEditor(win);
  await sleep(900);
  await clickTab('模板');
  await win.locator('.element-panel .tpl-pocket-btn').first().click().catch(() => {});
  await sleep(900);
  const pocket = await win.evaluate(() => {
    const b = document.querySelector('.element-panel .tpl-pocket-btn');
    if (!b) return null;
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    return {
      text: (b.textContent || '').trim(),
      bg: cs.backgroundColor,
      color: cs.color,
      w: Math.round(r.width), h: Math.round(r.height)
    };
  });
  console.log('  pocket →', JSON.stringify(pocket));
  await shot('17-desktop-pocket', '.element-panel .elem-actionbar', 4);

  // ── ② 手机端：默认没有页栏 ───────────────────────────────────────────────
  await size(412, 868);
  await setPrefs({ pageBar: false, panelSide: 'bottom' });
  await shot('17-pt-canvas', null);
  const noBar = await win.evaluate(() => ({
    shell: document.querySelector('.app')?.getAttribute('data-shell'),
    bar: document.querySelectorAll('.page-bar').length,
    ptabs: document.querySelector('.app')?.getAttribute('data-ptabs')
  }));
  console.log('  默认态 →', JSON.stringify(noBar));

  // ── ③ 手机端：打开页栏（多页）+ 几何 ────────────────────────────────────
  await setPrefs({ pageBar: true });
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addPage('关于我们');
    st.addPage('产品页');
  });
  await sleep(900);
  const barGeo = await win.evaluate(() => {
    const r = (s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const chip = document.querySelector('.page-chip');
    const bar = document.querySelector('.page-bar');
    const x = document.querySelector('.page-chip .page-chip-x');
    const br = bar?.getBoundingClientRect();
    const cr = chip?.getBoundingClientRect();
    return {
      bar: r('.page-bar'),
      chip: r('.page-chip'),
      add: r('.page-add'),
      chipGapToBarBottom: br && cr ? Math.round(br.bottom - cr.bottom) : null,
      xOpacity: x ? getComputedStyle(x).opacity : null,
      chipLineHeight: chip ? getComputedStyle(chip).lineHeight : null,
      count: document.querySelectorAll('.page-chip').length
    };
  });
  console.log('  页栏几何 →', JSON.stringify(barGeo));
  await shot('17-pt-pagebar-on', '.page-bar', 4);

  // ── ④ 手机端：元素面板抽屉（三个按钮在下方横排） ──────────────────────────
  await win.locator('.shell-drawer-btn.is-left').first().click().catch(() => {});
  await sleep(900);
  await clickTab('元素');
  const panelGeo = await win.evaluate(() => {
    const r = (s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
    };
    const tabs = document.querySelector('.element-panel .elem-tabs');
    const col = document.querySelector('.element-panel .elem-col');
    const rows = new Set([...document.querySelectorAll('.elem-actionbar > *')]
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => Math.round(el.getBoundingClientRect().top)));
    const grid = document.querySelector('.asset-gallery-grid');
    return {
      tabs: r('.element-panel .elem-tabs'),
      col: r('.element-panel .elem-col'),
      tabsBelowCol: tabs && col ? tabs.getBoundingClientRect().top >= col.getBoundingClientRect().top : null,
      actionbarRows: rows.size,
      assetCols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : null
    };
  });
  console.log('  抽屉元素页 →', JSON.stringify(panelGeo));
  await shot('17-pt-panel-element', '.element-panel', 2);
  await clickTab('模板');
  const tplCols = await win.evaluate(() => {
    const g = document.querySelector('.tpl-grid');
    return g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : null;
  });
  console.log('  模板列数 →', tplCols);
  await shot('17-pt-panel-templates', '.element-panel', 2);
  await clickTab('素材');
  const assetCols = await win.evaluate(() => {
    const g = document.querySelector('.asset-gallery-grid');
    return g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : null;
  });
  console.log('  素材列数 →', assetCols);
  await shot('17-pt-panel-assets', '.element-panel', 2);

  // ── ⑤ 上方档位 ──────────────────────────────────────────────────────────
  await setPrefs({ panelSide: 'top' });
  await win.locator('.shell-drawer-btn.is-left').first().click().catch(() => {});
  await sleep(900);
  const topGeo = await win.evaluate(() => {
    const tabs = document.querySelector('.element-panel .elem-tabs');
    const col = document.querySelector('.element-panel .elem-col');
    return tabs && col
      ? { tabsTop: Math.round(tabs.getBoundingClientRect().top), colTop: Math.round(col.getBoundingClientRect().top) }
      : null;
  });
  console.log('  上方档位（tabs 应在 col 之上）→', JSON.stringify(topGeo));
  await shot('17-pt-panel-top', '.element-panel', 2);

  // ── ⑥ 会话页：多页项目大卡片 + 当前页焦点 + 新建页 ────────────────────────
  await setPrefs({ panelSide: 'bottom', pageBar: false });
  await win.locator('.shell-drawer-btn.is-left').first().click().catch(() => {});
  await sleep(400);
  await win.evaluate(() => { window.__sceneStore.getState().addPage('第二页'); });
  await sleep(500);
  await win.locator('.pt-bar1 .pt-btn[aria-label^="管理会话"]').first().click().catch(() => {});
  await win.waitForSelector('.sess-page', { timeout: 15000 }).catch(() => {});
  await sleep(1400);
  const sessGeo = await win.evaluate(() => {
    const cur = document.querySelector('.sess-fold-card.is-current');
    const add = document.querySelector('.sess-fold-add');
    const badge = document.querySelector('.sess-fold-cur');
    const cs = cur ? getComputedStyle(cur) : null;
    return {
      multi: document.querySelectorAll('.sess-card.is-multi').length,
      foldCards: document.querySelectorAll('.sess-fold-card').length,
      current: Boolean(cur),
      badge: badge ? (badge.textContent || '').trim() : null,
      borderColor: cs ? cs.borderColor : null,
      shadow: cs ? cs.boxShadow.slice(0, 40) : null,
      addTile: Boolean(add)
    };
  });
  console.log('  会话多页卡片 →', JSON.stringify(sessGeo));
  await shot('17-pt-sessions', '.sess-page', 2);
  await shot('17-pt-sessions-bar', '.pt-bar1', 0);

  const homeBtn = await win.evaluate(() => {
    const b = document.querySelector('.pt-bar1 .pt-btn[aria-label="返回首页"]');
    return b ? { label: b.getAttribute('aria-label'), svg: b.querySelectorAll('svg path').length } : null;
  });
  console.log('  返回首页按钮 →', JSON.stringify(homeBtn));

  console.log('pageerrors:', errs.length ? errs.slice(0, 3) : 'none');
  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('\n输出目录：tests/e2e/shots-pt17/');
}

main().catch((e) => { console.error(e); process.exit(1); });