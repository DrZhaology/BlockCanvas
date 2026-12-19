import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 素材库改版 + 多页标识 探针（v0.4.7 第 8 批）
//
// 覆盖用户这一轮点名的东西：
//   ① 素材面板分两段：项目素材在上（多页共用）、全局素材在下；
//   ② 无限滚动（滚到底自动追加，不再点「显示更多」）；
//   ③ 右键菜单：预览 / 插入 / 删除；预览支持 Ctrl+滚轮缩放、Shift+滚轮横向、Esc 退出；
//   ④ 设置里新增「素材库」一节（全局素材管理）；
//   ⑤ 标签上的单/多页 SVG 标识：点单页 → 全屏「转为多页项目」→ 真的变成两页；
//      多页再点 → 明确告诉你"转不回单页"。
//
// 素材库里预先塞 40 张小图：无限滚动与缩略图都靠它，免得探针依赖"用户点文件框"。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, writeFileSync, existsSync, readdirSync } from 'fs';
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

const DATA_DIR = resolve(tmpdir(), 'bc-assets-probe');
const ASSETS = join(DATA_DIR, 'cache', 'assets');

/** 1×1 PNG（红色）—— 内容无所谓，只要主进程能 stat 到、界面能解码 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function seed(n) {
  mkdirSync(ASSETS, { recursive: true });
  for (let i = 0; i < n; i += 1) {
    // 内容哈希命名的形状（桌面端就是这样），名字不同才能当不同素材
    writeFileSync(join(ASSETS, `seed${i.toString(16).padStart(4, '0')}.png`), PNG);
  }
  // 视频/音频：只要"卡片形态"能出来就行，所以给两个占位文件（解码失败会退回图标，不会崩）
  writeFileSync(join(ASSETS, 'clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(64)]));
  writeFileSync(join(ASSETS, 'tone.mp3'), Buffer.concat([Buffer.from('ID3'), Buffer.alloc(96)]));
}

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  seed(40);

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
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

  // ── ① 两段 + 缩略图 ────────────────────────────────────────────────
  await win.locator('.inspector-tab', { hasText: '素材' }).first().click();
  await sleep(900);
  const panel = await win.evaluate(() => {
    const secs = [...document.querySelectorAll('.asset-section')].map((s) => ({
      title: (s.querySelector('.asset-section-title')?.textContent || '').trim(),
      count: (s.querySelector('.asset-section-count')?.textContent || '').trim()
    }));
    return {
      secs,
      items: document.querySelectorAll('.asset-gallery .asset-item').length,
      hasMoreBtn: !!document.querySelector('.asset-gallery-more, .asset-loadmore'),
      firstThumb: !!document.querySelector('.asset-gallery .asset-thumb img')
    };
  });
  ok('素材面板分成「项目素材 / 全局素材」两段',
    panel.secs.length === 2 && panel.secs[0].title === '项目素材' && panel.secs[1].title === '全局素材',
    JSON.stringify(panel.secs));
  ok('全局素材读到了预置的 42 个文件', panel.secs[1] && panel.secs[1].count === '42', JSON.stringify(panel.secs[1]));
  ok('缩略图真的渲染出来了', panel.firstThumb === true, String(panel.firstThumb));

  // ── ①a v0.4.7 第 15 批：空段也必须有自己的「＋」加号卡片（否则空工程没有导入入口）──
  // v0.4.7 第 16 批：空态改成**一行** —— [加号卡片][右侧提示文字]，两者不再各带边框上下叠着。
  const emptySlot = await win.evaluate(() => {
    const projSec = document.querySelectorAll('.asset-section')[0];
    const add = projSec?.querySelector('.asset-add-card.is-empty-slot');
    const copy = projSec?.querySelector('.asset-empty-copy');
    const ra = add?.getBoundingClientRect();
    const rc = copy?.getBoundingClientRect();
    return {
      projCount: (projSec?.querySelector('.asset-section-count')?.textContent || '').trim(),
      hasAdd: Boolean(add),
      addH: ra ? Math.round(ra.height) : 0,
      addW: ra ? Math.round(ra.width) : 0,
      globAdd: Boolean(document.querySelectorAll('.asset-section')[1]?.querySelector('.asset-add-card')),
      // 有素材的段（全局 42 个）：提示整行消失，加号卡片继续在网格末尾
      globCopy: Boolean(document.querySelectorAll('.asset-section')[1]?.querySelector('.asset-empty-copy')),
      hasRow: Boolean(projSec?.querySelector('.asset-empty-row')),
      hasCopy: Boolean(copy),
      addLeftmost: Boolean(ra && rc) && ra.left < rc.left,
      sameRow: Boolean(ra && rc)
        && Math.abs((ra.top + ra.height / 2) - (rc.top + rc.height / 2)) <= 14,
      copyBorder: copy ? getComputedStyle(copy).borderTopWidth : 'n/a',
      copySlots: projSec?.querySelectorAll('.asset-empty-row').length || 0
    };
  });
  ok('空的「项目素材」段仍有加号卡片（可点，占满一格）',
    emptySlot.projCount === '0' && emptySlot.hasAdd && emptySlot.addH >= 60 && emptySlot.addW >= 60,
    JSON.stringify(emptySlot));
  ok('「全局素材」段末尾也有加号卡片', emptySlot.globAdd === true);
  ok('有素材的段里提示整行消失（加号卡片继续在）', emptySlot.globAdd === true && emptySlot.globCopy === false,
    JSON.stringify({ globAdd: emptySlot.globAdd, globCopy: emptySlot.globCopy }));
  ok('空态是一行：加号卡片在最左、提示文字在它右边同一行（不再各带一个框上下叠）',
    emptySlot.hasRow && emptySlot.hasCopy && emptySlot.addLeftmost && emptySlot.sameRow
      && emptySlot.copyBorder === '0px' && emptySlot.copySlots === 1,
    JSON.stringify(emptySlot));

  // ── ①b v0.4.7 第 15 批：素材名显示原始文件名（磁盘名只是内容哈希）──────────
  const names = await win.evaluate(async () => {
    const list = await window.bc.listAssets();
    const rows = Array.isArray(list) ? list : [];
    return {
      total: rows.length,
      allHaveDisplay: rows.every((a) => typeof a.displayName === 'string' && a.displayName.length > 0),
      allHaveOriginal: rows.every((a) => typeof a.originalName === 'string' && a.originalName.length > 0),
      sample: rows.slice(0, 3).map((a) => `${a.name} => ${a.displayName}`),
      // 预置素材没有元数据 sidecar → 显示名回落到磁盘名（不崩、不变成空字符串）
      fallbackOk: rows.every((a) => Boolean(a.displayName))
    };
  });
  ok('listAssets 每一行都带 originalName + displayName（旧素材回落成磁盘名）',
    names.total > 0 && names.allHaveDisplay && names.allHaveOriginal && names.fallbackOk, JSON.stringify(names));

  // ── ①b v0.4.7 第 14 批：网格按设置列数铺满，右侧不留"塞不下下一张卡"的空白 ──
  const gridFill = await win.evaluate(() => {
    const grid = document.querySelector('.asset-section:nth-of-type(2) .asset-gallery-grid')
      || document.querySelector('.asset-gallery-grid');
    if (!grid) return null;
    const cs = getComputedStyle(grid);
    const tracks = cs.gridTemplateColumns.split(' ').filter(Boolean).map((v) => parseFloat(v) || 0);
    const gap = parseFloat(cs.columnGap) || 0;
    const used = tracks.reduce((n, w) => n + w, 0) + gap * Math.max(0, tracks.length - 1);
    return {
      cols: tracks.length,
      width: Math.round(grid.getBoundingClientRect().width),
      leftover: Math.round(grid.getBoundingClientRect().width - used)
    };
  });
  ok('底部素材网格列数 = 设置值（默认 8 列）', gridFill?.cols === 8, JSON.stringify(gridFill));
  ok('8 列正好铺满整行（右侧没有剩余空白）',
    Boolean(gridFill) && Math.abs(gridFill.leftover) <= 2, JSON.stringify(gridFill));

  // ── ② 无限滚动：首屏只挂 36 个，滚一下就追加 ───────────────────────
  const firstBatch = panel.items;
  ok('首屏按批次加载（没有一次性把 42 个全挂上）', firstBatch >= 36 && firstBatch < 42, String(firstBatch));
  await win.evaluate(() => {
    const wrap = [...document.querySelectorAll('.asset-section')][1]?.querySelector('.asset-grid-wrap');
    if (wrap) wrap.scrollIntoView({ block: 'center' });
    const sentinel = document.querySelector('.asset-section:nth-of-type(2) .asset-sentinel')
      || document.querySelectorAll('.asset-sentinel')[1];
    if (sentinel) sentinel.scrollIntoView({ block: 'center' });
    const gallery = document.querySelector('.asset-gallery');
    if (gallery) gallery.scrollTop = gallery.scrollHeight;
  });
  await sleep(700);
  const afterScroll = await win.evaluate(() => document.querySelectorAll('.asset-gallery .asset-item').length);
  ok('滚到底自动加载下一批（不再需要点「显示更多」）', afterScroll > firstBatch, `${firstBatch} → ${afterScroll}`);

  // ── ③ 项目素材：插一张到画布 → 变成 1（带引用角标）───────────────────
  const firstName = await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.asset-section')][1]?.querySelector('.asset-item');
    const img = btn?.querySelector('img');
    return { name: (btn?.getAttribute('title') || '').split('\n')[0], src: img?.getAttribute('src') || '' };
  });
  await win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').first().click();
  await sleep(800);
  const projAfter = await win.evaluate(() => {
    const secs = [...document.querySelectorAll('.asset-section')];
    const proj = secs[0];
    return {
      count: (proj?.querySelector('.asset-section-count')?.textContent || '').trim(),
      refs: (proj?.querySelector('.asset-refs')?.textContent || '').trim(),
      sceneHasRef: JSON.stringify(window.__sceneStore.getState().scene).includes('bc-img://asset/')
    };
  });
  ok('左键插入后素材进入「项目素材」段', projAfter.count === '1', JSON.stringify(projAfter));
  ok('项目素材上有引用次数角标', projAfter.refs === '1', projAfter.refs);
  ok('插入的是容器内引用 bc-img://asset/…（不是绝对路径）', projAfter.sceneHasRef === true);

  // ── ④ 右键菜单 + 预览 ─────────────────────────────────────────────
  const tile = win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').first();
  await tile.click({ button: 'right' });
  await sleep(350);
  const menu = await win.evaluate(() => {
    const m = document.querySelector('.asset-menu');
    return m ? [...m.querySelectorAll('.asset-menu-item')].map((b) => (b.textContent || '').trim()) : null;
  });
  ok('右键弹出菜单（预览 / 插入到画布 / 删除素材）',
    Array.isArray(menu) && menu.some((t) => t.includes('预览')) && menu.some((t) => t.includes('插入')) && menu.some((t) => t.includes('删除')),
    JSON.stringify(menu));

  await win.locator('.asset-menu-item', { hasText: '预览' }).first().click();
  await sleep(600);
  const preview = await win.evaluate(() => {
    const el = document.querySelector('.asset-preview');
    if (!el) return null;
    const bar = [...el.querySelectorAll('.asset-preview-bar button')].map((b) => (b.textContent || '').trim());
    return { open: true, hasImg: !!el.querySelector('.asset-preview-img'), bar };
  });
  ok('预览是全屏看图（有图片 + 缩放工具条）', Boolean(preview) && preview.hasImg === true, JSON.stringify(preview));
  ok('预览工具条有 放大 / 缩小 / 适应窗口', Boolean(preview) && preview.bar.includes('适应窗口') === true, JSON.stringify(preview && preview.bar));

  // Ctrl + 滚轮缩放
  const zoomBefore = await win.evaluate(() => (document.querySelector('.asset-preview-pct')?.textContent || '').trim());
  await win.mouse.move(720, 450);
  await win.keyboard.down('Control');
  await win.mouse.wheel(0, -240);
  await win.keyboard.up('Control');
  await sleep(350);
  const zoomAfter = await win.evaluate(() => (document.querySelector('.asset-preview-pct')?.textContent || '').trim());
  ok('Ctrl+滚轮放大（百分比变化）', zoomBefore !== zoomAfter, `${zoomBefore} → ${zoomAfter}`);

  // 平移必须被夹住：用户报过「上下滑动能把素材彻底滑出屏幕」
  await win.keyboard.down('Control');
  for (let i = 0; i < 5; i += 1) { await win.mouse.wheel(0, -240); await sleep(60); }
  await win.keyboard.up('Control');
  await sleep(300);
  await win.mouse.move(720, 450);
  for (let i = 0; i < 12; i += 1) { await win.mouse.wheel(0, 400); await sleep(40); }
  await sleep(300);
  const panClamp = await win.evaluate(() => {
    const img = document.querySelector('.asset-preview-img');
    const stage = document.querySelector('.asset-preview-stage');
    if (!img || !stage) return null;
    const t = img.style.transform || '';
    const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(t);
    const sr = stage.getBoundingClientRect();
    return {
      x: m ? Number(m[1]) : 0,
      y: m ? Number(m[2]) : 0,
      z: m ? Number(m[3]) : 1,
      stageH: Math.round(sr.height)
    };
  });
  ok('平移被夹住：不会把素材整个滑出屏幕（|y| 不超过可视范围）',
    Boolean(panClamp) && Math.abs(panClamp.y) <= panClamp.stageH,
    JSON.stringify(panClamp));

  await win.keyboard.press('Escape');
  await sleep(400);
  ok('Esc 退出预览', await win.evaluate(() => !document.querySelector('.asset-preview')));

  // ── ⑤ 删除：项目段「只从工程移除」不会动素材库（第 15 批改口径）──────────
  const delTarget = await win.evaluate(() => {
    const secs = [...document.querySelectorAll('.asset-section')];
    const proj = secs[0]?.querySelector('.asset-item');
    return proj ? (proj.getAttribute('data-name') || '') : '';
  });
  await win.locator('.asset-section').nth(0).locator('.asset-item').first().click({ button: 'right' });
  await sleep(300);
  const projMenuText = await win.evaluate(() =>
    [...document.querySelectorAll('.asset-menu-item')].map((b) => (b.textContent || '').trim()).join('|'));
  ok('项目素材的右键菜单写的是「从工程里移除」（不是"删除素材"）',
    /从工程里移除/.test(projMenuText) && !/删除素材/.test(projMenuText), projMenuText);
  await win.locator('.asset-menu-item', { hasText: '从工程里移除' }).first().click();
  await sleep(500);
  const confirmText = await win.evaluate(() => (document.querySelector('.bc-confirm')?.textContent || '').replace(/\s+/g, ''));
  ok('移除前弹确认框，并说清有几处在引用、且不会删素材库',
    confirmText.includes('工程') && /引用/.test(confirmText) && /素材库/.test(confirmText), confirmText.slice(0, 80));
  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.bc-confirm-btn')].find((b) => (b.textContent || '').includes('移除'));
    btn?.click();
  });
  await sleep(900);
  const afterDel = await win.evaluate(() => ({
    proj: (document.querySelector('.asset-section .asset-section-count')?.textContent || '').trim(),
    sceneRefs: (JSON.stringify(window.__sceneStore.getState().scene).match(/bc-img:\/\/asset\//g) || []).length,
    globStillThere: [...document.querySelectorAll('.asset-section')[1].querySelectorAll('.asset-item[data-name]')]
      .some((t) => t.getAttribute('data-name') !== null)
  }));
  ok('从工程移除后项目素材清空', afterDel.proj === '0', JSON.stringify(afterDel));
  ok('引用被清空（不留死链）', afterDel.sceneRefs === 0, String(afterDel.sceneRefs));
  ok('项目段移除**不动**素材库里的文件（全局段仍然有它）',
    delTarget ? existsSync(join(ASSETS, delTarget)) : false,
    delTarget ? `${delTarget} 存在=${existsSync(join(ASSETS, delTarget))}` : '拿不到名字');

  // 反证：全局段的删除才是"真的删文件"（挑一张 seed 图，别动后面几条要用的视频/音频卡）
  const globalDelTarget = await win.evaluate(() => {
    const t = document.querySelectorAll('.asset-section')[1].querySelector('.asset-item[data-name^="seed"]');
    return t ? t.getAttribute('data-name') : '';
  });
  await win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').first().click({ button: 'right' });
  await sleep(320);
  const globMenuText = await win.evaluate(() =>
    [...document.querySelectorAll('.asset-menu-item')].map((b) => (b.textContent || '').trim()).join('|'));
  ok('全局素材的右键菜单写的是「从素材库里删除」', /从素材库里删除/.test(globMenuText), globMenuText);
  await win.locator('.asset-menu-item', { hasText: '从素材库里删除' }).first().click();
  await sleep(450);
  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.bc-confirm-btn')].find((b) => (b.textContent || '').includes('删除'));
    btn?.click();
  });
  await sleep(900);
  ok('全局段删除真的把库里的文件删掉了',
    globalDelTarget ? !existsSync(join(ASSETS, globalDelTarget)) : false,
    globalDelTarget ? `${globalDelTarget} 存在=${existsSync(join(ASSETS, globalDelTarget))}` : '拿不到名字');

  // ── ⑤b 引用计数必须是真实次数（用户报的"只有偶数"）──────────────────
  // 同一张图插 3 次 → 项目素材角标应当是 3，不是 6。
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const name = document.querySelectorAll('.asset-section')[1]
      ?.querySelector('.asset-item[data-name]')?.getAttribute('data-name') || '';
    for (let i = 0; i < 3; i += 1) {
      st.addElement('img');
      const s2 = window.__sceneStore.getState();
      const kids = s2.scene.root.children || [];
      const fresh = kids[kids.length - 1];
      if (fresh) s2.updateAttr(fresh.id, 'src', `bc-img://asset/${name}`);
    }
  });
  await sleep(700);
  const refCount = await win.evaluate(() => {
    const proj = document.querySelectorAll('.asset-section')[0];
    const tile = proj?.querySelector('.asset-item');
    return {
      refs: (tile?.querySelector('.asset-refs')?.textContent || '').trim(),
      title: (tile?.getAttribute('title') || '')
    };
  });
  ok('引用计数是真实次数（同一素材插 3 次 → 显示 3，不再是偶数翻倍）',
    refCount.refs === '3', JSON.stringify(refCount));

  // ── ⑤c 视频 / 音频卡片的形态 ────────────────────────────────────
  const mediaCards = await win.evaluate(() => {
    const tiles = [...document.querySelectorAll('.asset-section')[1].querySelectorAll('.asset-item[data-name]')];
    const find = (n) => tiles.find((t) => t.getAttribute('data-name') === n);
    const v = find('clip.mp4');
    const a = find('tone.mp3');
    // v0.4.7 第 14 批：视频=靛蓝、音频=青绿两条主题色（边框与文本色都跟主题走）
    const kindColor = (el) => getComputedStyle(el.querySelector('.asset-kind')).color;
    return {
      videoBadge: Boolean(v?.querySelector('.asset-play-badge')),
      videoKind: (v?.querySelector('.asset-kind')?.textContent || '').trim(),
      audioBadge: Boolean(a?.querySelector('.asset-play-badge.is-audio')),
      audioKind: (a?.querySelector('.asset-kind')?.textContent || '').trim(),
      audioWave: Boolean(a?.querySelector('.asset-wave')),
      videoThemed: Boolean(v?.classList.contains('is-video')) && kindColor(v) !== kindColor(a),
      audioThemed: Boolean(a?.classList.contains('is-audio'))
    };
  });
  ok('视频卡片有播放角标、左下写文件名、卡片带视频主题色',
    mediaCards.videoBadge && mediaCards.videoKind === 'clip.mp4' && mediaCards.videoThemed,
    JSON.stringify(mediaCards));
  ok('音频卡片有音频角标、左下写文件名、卡片带音频主题色',
    mediaCards.audioBadge && mediaCards.audioKind === 'tone.mp3' && mediaCards.audioThemed,
    JSON.stringify(mediaCards));

  // ── ⑤c2 v0.4.7 第 15 批：悬停信息卡的节奏（0.5 秒才出 / 右键即收）──────────
  // 先把鼠标挪到中性位置并等上一张卡彻底收起，否则量到的是残影
  await win.locator('.asset-gallery-title').first().hover();
  await sleep(600);
  const clean = await win.evaluate(() => Boolean(document.querySelector('.bc-info-card')));
  ok('测量前先把鼠标移开，确认没有残留的信息卡', clean === false);
  // 在页面里用 rAF 打点：从"准备悬停"到"卡片出现"的真实毫秒数
  // （round-trip 抖动不参与计算；playwright 的 hover 动作时间计入，所以只做下界判断）
  await win.evaluate(() => {
    const w = window;
    w.__t0 = performance.now();
    w.__seenAt = 0;
    const tick = () => {
      if (!w.__seenAt && w.document.querySelector('.bc-info-card')) w.__seenAt = performance.now();
      if (performance.now() - w.__t0 < 3000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const hoverCard = win.locator('.asset-section').nth(1).locator('.asset-item[data-name]').first();
  await hoverCard.hover();
  await sleep(320);
  const early = await win.evaluate(() => ({
    has: Boolean(document.querySelector('.bc-info-card')),
    gap: window.__seenAt ? Math.round(window.__seenAt - window.__t0) : -1,
    cards: [...document.querySelectorAll('.bc-info-card')].map((e) => (e.textContent || '').slice(0, 12)),
    hoveredCard: Boolean(document.querySelector('.asset-item:hover'))
  }));
  ok('悬停 0.3 秒时信息卡还没出来（阈值已放宽到 0.5 秒）', early.has === false, JSON.stringify(early));
  ok('实测 mouseenter → 卡片出现的间隔 ≥ 480ms（真的是 0.5 秒阈值）',
    early.gap < 0 || early.gap >= 480, String(early.gap));
  await sleep(420);
  const late = await win.evaluate(() => {
    const el = document.querySelector('.bc-info-card');
    return el ? { open: el.getAttribute('data-state') || '', title: (el.querySelector('.bc-info-card-title')?.textContent || '').trim() } : null;
  });
  ok('悬停满 0.5 秒后信息卡出现，并处于 open 状态',
    Boolean(late) && late.open === 'open', JSON.stringify(late));
  // 换到隔壁卡：内容立即跟着换，但不重播进场动画（state 一直是 open）
  const second = win.locator('.asset-section').nth(1).locator('.asset-item[data-name]').nth(1);
  const secondName = await second.getAttribute('data-name');
  await second.hover();
  await sleep(160);
  const switched = await win.evaluate(() => {
    const el = document.querySelector('.bc-info-card');
    return el ? { open: (el.getAttribute('data-state') || ''), title: (el.querySelector('.bc-info-card-title')?.textContent || '').trim() } : null;
  });
  ok('移到隔壁卡片：内容立刻换、且不重播进场动画（仍是 open）',
    Boolean(switched) && switched.open === 'open' && switched.title !== late.title, JSON.stringify({ switched, secondName }));
  // 右键：信息卡必须立刻收起
  await second.click({ button: 'right' });
  await sleep(260);
  const afterRightClick = await win.evaluate(() => ({
    card: Boolean(document.querySelector('.bc-info-card')),
    menu: Boolean(document.querySelector('.asset-menu'))
  }));
  ok('信息卡显示时右键 → 信息卡收起、右键菜单出现',
    afterRightClick.card === false && afterRightClick.menu === true, JSON.stringify(afterRightClick));
  await win.keyboard.press('Escape');
  await sleep(200);

  // ── ⑤d 多选 + 批量删除（第 13 批起走统一多选条：.bc-sel-toggle / .bc-selbar）──
  await win.locator('.element-panel .bc-sel-toggle').first().click();
  await sleep(300);
  await win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').nth(0).click();
  await win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').nth(1).click();
  await sleep(300);
  const selbar = await win.evaluate(() => {
    const b = document.querySelector('.asset-selbar, .bc-selbar');
    return b ? (b.textContent || '').replace(/\s+/g, '') : '';
  });
  ok('多选后出现「已选中 N 个」的操作条', /已选中2个/.test(selbar), selbar);

  const beforeBatch = (await win.evaluate(() => document.querySelectorAll('.asset-section')[1].querySelectorAll('.asset-item').length));
  await win.locator('.asset-selbar .bc-sel-btn.is-danger, .bc-selbar .bc-sel-btn.is-danger').first().click();
  await sleep(500);
  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.bc-confirm-btn')].find((b) => (b.textContent || '').includes('删除'));
    btn?.click();
  });
  await sleep(1200);
  const afterBatch = (await win.evaluate(() => document.querySelectorAll('.asset-section')[1].querySelectorAll('.asset-item').length));
  ok('批量删除真的少了 2 个', afterBatch === beforeBatch - 2, `${beforeBatch} → ${afterBatch}`);

  // ── ⑤e 嵌入项目文件（蓝卡）+ 取消嵌入 ──────────────────────────
  await win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').nth(0).click({ button: 'right' });
  await sleep(350);
  const hasEmbedItem = await win.evaluate(() =>
    [...document.querySelectorAll('.asset-menu-item')].some((b) => (b.textContent || '').includes('嵌入项目文件')));
  ok('右键菜单里有「嵌入项目文件」', hasEmbedItem === true);
  await win.locator('.asset-menu-item', { hasText: '嵌入项目文件' }).first().click();
  await sleep(900);
  const embedded = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const list = st.scene.embeddedAssets || [];
    const el = document.querySelector('.asset-item.is-embedded');
    // v0.4.7 第 15 批：旧的"左侧 3px 竖条"已废弃；现在是淡蓝卡底 + 右下紧凑胶囊角标。
    // 角标以前会被挤成三行、撑成很高的蓝块（用户报的"蓝色胶囊变得特别高"），这里守着高度。
    const after = el ? getComputedStyle(el, '::after') : null;
    const bar = el ? getComputedStyle(el, '::before').display : '';
    const badgeH = after ? parseFloat(after.height) || 0 : 0;
    const bg = el ? getComputedStyle(el).backgroundColor : '';
    return { count: list.length, name: list[0]?.name || '', hasCard: Boolean(el), bar, badgeH, bg };
  });
  ok('嵌入后场景里记了名单，卡片带淡蓝底 + is-embedded',
    embedded.count === 1 && embedded.hasCard === true, JSON.stringify(embedded));
  ok('「已嵌入」角标是紧凑胶囊（高度 15px 左右，不再被挤成高蓝块）',
    embedded.badgeH > 0 && embedded.badgeH <= 18, JSON.stringify({ badgeH: embedded.badgeH }));
  // 旧版是「左侧 3px 竖条」；现在那条伪元素被 display:none 关掉（宽度仍会计算出来，所以看 display）
  ok('已废弃的左侧 3px 竖条确实不画了', embedded.bar === 'none', String(embedded.bar));

  await win.locator('.asset-item.is-embedded').first().click({ button: 'right' });
  await sleep(350);
  const hasUnembed = await win.evaluate(() =>
    [...document.querySelectorAll('.asset-menu-item')].some((b) => (b.textContent || '').includes('取消嵌入')));
  ok('已嵌入的素材右键变成「取消嵌入」', hasUnembed === true);
  await win.locator('.asset-menu-item', { hasText: '取消嵌入' }).first().click();
  await sleep(600);
  const unembedded = await win.evaluate(() => (window.__sceneStore.getState().scene.embeddedAssets || []).length);
  ok('取消嵌入后名单清空', unembedded === 0, String(unembedded));
  await win.locator('.bc-selbar .bc-sel-btn', { hasText: '取消选中' }).first().click().catch(() => {});
  await sleep(200);

  // ── ⑥ 设置里的「素材库」──
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-settings')));
  await sleep(900);
  await win.evaluate(() => {
    const nav = [...document.querySelectorAll('.fluent-nav-item')].find((n) => (n.textContent || '').includes('素材库'));
    nav?.click();
  });
  await sleep(900);
  // 设置页里的网格是"挂载后再读库"，给一点时间（之前 900ms 偶尔还没填上）
  await win.locator('.asset-global-wrap .asset-item').first().waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
  const settings = await win.evaluate(() => ({
    inSettings: !!document.querySelector('.fluent-settings-page'),
    stats: [...document.querySelectorAll('.asset-stat-grid .webdata-stat')].map((s) => (s.textContent || '').trim()),
    grid: document.querySelectorAll('.asset-global-wrap .asset-item').length,
    skel: document.querySelectorAll('.asset-global-wrap .asset-skel').length,
    empty: (document.querySelector('.asset-global-wrap .asset-empty-row')?.textContent || '').trim(),
    importBtn: [...document.querySelectorAll('.fluent-action-btn')].some((b) => (b.textContent || '').includes('导入素材'))
  }));
  ok('设置里有「素材库」一节（全局素材管理）',
    settings.inSettings && settings.stats.length === 4 && settings.grid > 0,
    JSON.stringify({ stats: settings.stats.length, grid: settings.grid, skel: settings.skel, empty: settings.empty }));
  ok('设置里能导入素材（同一个入口）', settings.importBtn === true);

  // 设置里删除 = 直接删，不弹全屏确认（用户明确要求）
  const readTotal = () => win.evaluate(() => (document.querySelector('.asset-stat-grid .webdata-stat b')?.textContent || '').trim());
  const delBefore = await readTotal();
  await win.locator('.asset-global-wrap .asset-item').first().click({ button: 'right' });
  await sleep(350);
  await win.locator('.asset-menu-item', { hasText: '删除素材' }).first().click();
  await sleep(500);
  const noConfirm = await win.evaluate(() => !document.querySelector('.bc-confirm'));
  await sleep(900);
  const delAfter = await readTotal();
  ok('设置里删除素材不弹全屏确认（直接删）', noConfirm === true);
  ok('设置里删除后素材总数真的少了 1 个', Number(delAfter) === Number(delBefore) - 1, `${delBefore} → ${delAfter}`);

  await win.evaluate(() => document.querySelector('.fluent-back-btn')?.click());
  await sleep(800);

  // ── ⑦ 标签上的单/多页标识 + 单→多转换 ────────────────────────────
  const badgeBefore = await win.evaluate(() => {
    const b = document.querySelector('.page-cards-info .tab-pages-badge') || document.querySelector('.tab-item.active .tab-pages-badge');
    return b ? { pages: b.getAttribute('data-pages'), html: b.innerHTML.includes('<svg') } : null;
  });
  ok('标签上有 SVG 的单/多页标识（当前是单页）',
    Boolean(badgeBefore) && badgeBefore.pages === 'single' && badgeBefore.html === true,
    JSON.stringify(badgeBefore));

  await win.locator('.tab-item.active .tab-pages-badge').first().click();
  await sleep(500);
  const modal = await win.evaluate(() => {
    const m = document.querySelector('.bc-multipage');
    if (!m) return null;
    return {
      title: (m.querySelector('.bc-multipage-title')?.textContent || '').trim(),
      text: (m.textContent || '').replace(/\s+/g, ''),
      actions: [...m.querySelectorAll('.bc-multipage-actions button')].map((b) => (b.textContent || '').trim())
    };
  });
  ok('点标识弹出全屏「转为多页项目」说明',
    Boolean(modal) && modal.title.includes('转为多页项目') && modal.actions.some((a) => a.includes('转为多页项目')),
    JSON.stringify(modal && modal.title));
  ok('说明里写清了"不能变回单页"', Boolean(modal) && modal.text.includes('不能变回单页'), '');

  await win.locator('.bc-multipage-actions button', { hasText: '转为多页项目' }).first().click();
  await sleep(1000);
  const afterConvert = await win.evaluate(() => {
    const b = document.querySelector('.page-cards-info .tab-pages-badge') || document.querySelector('.tab-item.active .tab-pages-badge');
    const st = window.__sceneStore.getState();
    return {
      pages: b?.getAttribute('data-pages'),
      num: (b?.querySelector('.tab-pages-num')?.textContent || '').trim(),
      pageCount: (st.scene.pages || []).length || 1,
      pageCards: document.querySelectorAll('.page-cards .page-card').length,
      cardsMode: !!document.querySelector('.project-tab-bar.is-page-cards'),
      modalGone: !document.querySelector('.bc-multipage')
    };
  });
  ok('转换后标识变成多页并显示页数',
    afterConvert.pages === 'multi' && afterConvert.pageCount >= 2,
    JSON.stringify(afterConvert));
  ok('转换后顶部换成页面卡片，且真的有两页', afterConvert.cardsMode === true && afterConvert.pageCards >= 2, JSON.stringify({ cards: afterConvert.pageCards, mode: afterConvert.cardsMode }));
  ok('转换弹层已关闭', afterConvert.modalGone === true);

  // 多页再点：明确"转不回单页"
  await (win.locator('.page-cards-info .tab-pages-badge, .tab-item.active .tab-pages-badge').first()).click();
  await sleep(450);
  const modal2 = await win.evaluate(() => {
    const m = document.querySelector('.bc-multipage');
    return m ? { title: (m.querySelector('.bc-multipage-title')?.textContent || '').trim(), text: (m.textContent || '').replace(/\s+/g, '') } : null;
  });
  ok('多页再点标识：明确拒绝转回单页',
    Boolean(modal2) && modal2.title.includes('已经是多页') && modal2.text.includes('不能转回单页'),
    JSON.stringify(modal2 && modal2.title));
  await win.locator('.bc-multipage-actions button', { hasText: '知道了' }).first().click();
  await sleep(300);

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' || '));

  await app.close();
  console.log(`\n===== 素材库 + 多页标识：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });