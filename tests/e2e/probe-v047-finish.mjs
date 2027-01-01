import './quiet-window.mjs';
// v0.4.7 第 23 批收尾 · 回归探针
//   ① 全局素材零复制（源文件引用、不写 cache/assets、删除不删源）
//   ② 项目素材导入不污染全局库
//   ③ 源缺失后自动搜索 / 从上次导出副本找回 / 清理旧导出前保护
//   ④ 显式冻结到项目：保存进 .bcproj，删掉源与导出副本后仍能读
//   ⑤ 项目库卡片缩略图（网页顶部渲染）
//   ⑥ 右侧面板板块顺序真实生效
//   ⑦ 橙色选中框单层浮层 + 更明显呼吸 + 悬停自动隐藏
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, renameSync, unlinkSync, statSync, readdirSync } from 'fs';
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

function bmpBase64(r, g, b) {
  const bmp = Buffer.alloc(58);
  bmp.write('BM', 0); bmp.writeUInt32LE(58, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18); bmp.writeInt32LE(1, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(4, 34); bmp.writeInt32LE(2835, 38); bmp.writeInt32LE(2835, 42);
  bmp[54] = b; bmp[55] = g; bmp[56] = r;
  return bmp.toString('base64');
}

async function main() {
  const DATA = resolve(tmpdir(), 'bc-probe-finish');
  const SRC = join(DATA, 'sources');
  const MOVED = join(SRC, 'moved');
  const EXPORT = join(DATA, 'export');
  const PROJECTS = join(DATA, 'projects');
  rmSync(DATA, { recursive: true, force: true });
  for (const d of [DATA, SRC, MOVED, EXPORT, join(EXPORT, 'assets', 'images'), PROJECTS, join(DATA, 'cache', 'assets')]) mkdirSync(d, { recursive: true });
  const photo = join(SRC, 'photo.bmp');
  const heal = join(SRC, 'heal.bmp');
  writeFileSync(photo, Buffer.from(bmpBase64(30, 160, 220), 'base64'));
  writeFileSync(heal, Buffer.from(bmpBase64(220, 120, 30), 'base64'));

  const env = { ...process.env, BC_DATA_DIR: DATA };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BC_AUTO_EXPORT_PATH;
  delete env.BC_AUTO_EXPORT_DIR;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  win.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(500);

  // ① 全局素材零复制
  const g = await win.evaluate(async (p) => {
    const r = await window.bc.importAssetPath(p);
    const list = await window.bc.listAssets();
    return { r, list };
  }, photo);
  const gName = g.r?.item?.name || '';
  check('① 全局素材导入成功并出现在全局库', Boolean(g.r?.ok && gName && g.list.some((x) => x.name === gName)), JSON.stringify(g.r));
  check('① 全局库卡片标记为「源文件引用」', g.list.find((x) => x.name === gName)?.sourceKind === 'file' && g.list.find((x) => x.name === gName)?.sourcePath === photo, JSON.stringify(g.list.find((x) => x.name === gName)));
  check('① 没有把全局素材复制进 cache/assets', !existsSync(join(DATA, 'cache', 'assets', gName)), gName);
  const gStore = existsSync(join(DATA, 'global-assets.json')) ? JSON.parse(readFileSync(join(DATA, 'global-assets.json'), 'utf8')) : null;
  check('① global-assets.json 记录了源文件路径', gStore?.items?.[gName]?.sourcePath === photo, JSON.stringify(gStore?.items?.[gName]));
  const del = await win.evaluate(async (n) => await window.bc.deleteAsset(n), gName);
  check('① 删除全局素材只从库里移除，不删用户源文件', del?.ok === true && existsSync(photo), JSON.stringify({ del, sourceExists: existsSync(photo) }));
  check('① 删除后全局库列表为空', (await win.evaluate(async () => (await window.bc.listAssets()).length)) === 0, '');

  // ② 项目素材导入不污染全局库
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] });
  }, heal);
  const pf = await win.evaluate(async () => await window.bc.pickProjectFiles());
  const item = pf?.items?.[0] || null;
  check('② 「导入到当前项目」拿到文件指纹（不登记全局）', Boolean(pf?.ok && item?.name), JSON.stringify(pf));
  check('② 导入项目素材后全局库仍然为空', (await win.evaluate(async () => (await window.bc.listAssets()).length)) === 0, '');
  check('② 项目素材也没有复制进 cache/assets', Boolean(item?.name) && !existsSync(join(DATA, 'cache', 'assets', item.name)), item?.name || '');

  // ③ 源缺失自动搜索 / 导出副本找回 / 清理前保护
  if (item?.name) {
    await win.evaluate(async ({ it, srcDir, expDir }) => {
      await window.bc.registerAssetSources?.([{
        name: it.name, sourceKind: 'file', originalPath: it.originalPath, hash: it.hash,
        bytes: it.bytes, label: it.originalName, mime: it.mime
      }], { projectDir: srcDir, exportDir: expDir });
    }, { it: item, srcDir: SRC, expDir: EXPORT });
    const moved = join(MOVED, item.originalName);
    renameSync(heal, moved);
    const st1 = await win.evaluate(async (n) => (await window.bc.assetSourceStatus([n])).items[0], item.name);
    check('③ 源文件改名/移动后自动搜索，按内容 hash 找回', st1?.ok === true && st1.recoveredFrom === 'search' && String(st1.resolvedPath || '').replace(/\\/g, '/').endsWith('sources/moved/heal.bmp'), JSON.stringify(st1));
    const expCopy = join(EXPORT, 'assets', 'images', item.name);
    writeFileSync(expCopy, readFileSync(moved));
    unlinkSync(moved);
    const st2 = await win.evaluate(async (n) => (await window.bc.assetSourceStatus([n])).items[0], item.name);
    check('③ 源删除且之前导出过：从上次导出副本按 hash 找回', st2?.ok === true && st2.recoveredFrom === 'export', JSON.stringify(st2));
    const clean = await win.evaluate(async ({ dir, n }) => await window.bc.cleanExportFiles({ dir, files: ['assets/images/' + n] }), { dir: EXPORT, n: item.name });
    check('③ 旧导出目录是最后一份副本时，清理被阻止', clean?.blocked === true && Array.isArray(clean.assets) && clean.assets.includes(item.name), JSON.stringify(clean));

    // ④ 冻结到项目：保存进 .bcproj 后删掉导出副本仍可读
    const frozenPath = join(PROJECTS, '冻结测试.bcproj');
    const saved = await win.evaluate(async ({ name, it, target, expDir }) => {
      const base = window.__sceneStore.getState().scene;
      const scene = {
        ...base, assetMode: 'ref',
        projectAssets: [{ name, src: `assets/${name}`, originalPath: it.originalPath, sourceKind: 'file', hash: it.hash, bytes: it.bytes, label: it.originalName, mime: it.mime, frozen: true }]
      };
      return await window.bc.saveProject({ name: '冻结测试', scene }, false, target);
    }, { name: item.name, it: item, target: frozenPath, expDir: EXPORT });
    check('④ 带冻结素材的 ref 工程保存成功', saved?.ok === true && existsSync(frozenPath), JSON.stringify(saved));
    unlinkSync(expCopy);
    const opened = await win.evaluate(async (p) => await window.bc.openProjectFile(p), frozenPath);
    const st3 = await win.evaluate(async (n) => (await window.bc.assetSourceStatus([n])).items[0], item.name);
    check('④ 源与导出副本都没了，冻结在工程里的素材仍可读', opened?.ok === true && st3?.ok === true && (st3.sourceKind === 'frozen' || st3.frozen === true), JSON.stringify(st3));
  } else {
    check('③/④ 需要项目素材指纹（上一步失败）', false, 'no item');
  }

  // ⑤ 项目卡片缩略图
  const thumbProj = join(PROJECTS, '缩略图测试.bcproj');
  await win.evaluate(() => {
    const ts = window.__tabStore.getState();
    ts.newTab('缩略图测试');
    const st = window.__sceneStore.getState();
    st.addElement('h1');
    const id = window.__sceneStore.getState().scene.selectedId;
    if (id) window.__sceneStore.getState().updateStyle(id, { fontSize: '72px', color: '#cc3344', background: '#eef2ff', padding: '30px' });
  });
  await sleep(400);
  const savedThumb = await win.evaluate(async (p) => {
    const st = window.__sceneStore.getState();
    return await window.bc.saveProject({ name: '缩略图测试', scene: st.scene }, false, p);
  }, thumbProj);
  check('⑤ 测试工程保存成功', savedThumb?.ok === true && existsSync(thumbProj), JSON.stringify(savedThumb));
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-projects')));
  await win.waitForSelector('.pc-page', { timeout: 8000 });
  await win.waitForSelector('.pc-card', { timeout: 8000 });
  let thumbOk = false; let thumbDetail = '';
  for (let i = 0; i < 80; i += 1) {
    const info = await win.evaluate(() => {
      const img = document.querySelector('.pc-card-cover .pc-cover-thumb');
      return { has: Boolean(img), w: img?.naturalWidth || 0, src: (img?.getAttribute('src') || '').slice(0, 30), labels: [...document.querySelectorAll('.pc-badge')].map((x) => x.textContent) };
    });
    if (info.has && info.w > 0) { thumbOk = true; thumbDetail = JSON.stringify(info); break; }
    await sleep(250);
  }
  check('⑤ 项目库卡片显示网页顶部缩略图（真实渲染出的图片）', thumbOk, thumbDetail);
  const labelTexts = await win.evaluate(() => [...document.querySelectorAll('.pc-badge')].map((x) => x.textContent));
  check('⑤ 项目类型用词改成「单页项目 / 多页项目」', labelTexts.includes('单页项目') && !labelTexts.some((t) => t === '网页项目' || t === '网站项目'), JSON.stringify(labelTexts));
  const thumbFiles = existsSync(join(DATA, 'cache', 'project-thumbs')) ? readdirSync(join(DATA, 'cache', 'project-thumbs')).filter((f) => f.endsWith('.jpg')) : [];
  check('⑤ 缩略图写入了 project-thumbs 缓存', thumbFiles.length > 0, JSON.stringify(thumbFiles));
  await win.locator('.pc-back-btn').click().catch(() => {});
  await sleep(300);

  // ⑥ 右侧板块顺序真实生效
  await win.evaluate(() => {
    const ts = window.__tabStore.getState();
    const t = ts.tabs.find((x) => x.id === ts.activeTabId);
    if (t?.scene?.root) window.__sceneStore.getState().setScene(t.scene);
  });
  await sleep(300);
  await win.evaluate(() => {
    try { localStorage.setItem('bc-inspector-no-record', '0'); localStorage.setItem('bc-inspector-sec-order', JSON.stringify(['css', 'identity', 'pseudo', 'layout'])); } catch { /* ignore */ }
    window.dispatchEvent(new Event('bc:inspector-prefs-changed'));
  });
  const h1Id = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const find = (n) => n.type === 'h1' ? n : (n.children || []).map(find).find(Boolean);
    const el = find(st.scene.root);
    if (el) st.selectElement(el.id);
    return el?.id || '';
  });
  await sleep(800);
  const tops = await win.evaluate(() => {
    const out = {};
    for (const el of document.querySelectorAll('.insp-tab-anim.is-element > [data-sec]')) {
      out[el.getAttribute('data-sec')] = Math.round(el.getBoundingClientRect().top);
    }
    return out;
  });
  check('⑥ 设置里的板块顺序作用到右侧面板真实渲染顺序', Boolean(tops.css < tops.identity && tops.identity < tops.pseudo && tops.pseudo < tops.layout), JSON.stringify(tops));

  // ⑦ 橙色选中框：单层浮层、元素自身 outline 关闭、呼吸更明显、鼠标进入后隐藏/离开恢复
  await win.evaluate(() => localStorage.setItem('bc-import-sel-autohide', '1'));
  await win.evaluate(() => window.dispatchEvent(new Event('bc:import-sel-autohide-changed')));
  await sleep(500);
  const selInfo = await win.evaluate((id) => {
    // 静默探针默认落在性能档 lite（动画压到 0.01ms）——这里临时切回 full 量真实呼吸时长
    document.documentElement.setAttribute('data-bc-anim', 'full');
    const el = document.querySelector('.canvas [data-bc-id="' + CSS.escape(id) + '"]');
    const ov = document.querySelector('.bc-sel-overlay.is-fixed');
    if (!el || !ov) return { el: !!el, ov: !!ov };
    const er = el.getBoundingClientRect(); const or = ov.getBoundingClientRect();
    const st = getComputedStyle(ov);
    return {
      framed: el.getAttribute('data-bc-framed'), elOutline: getComputedStyle(el).outlineStyle,
      anim: st.animationName, dur: st.animationDuration, border: st.borderTopColor, borderW: st.borderTopWidth,
      halo: document.querySelectorAll('.bc-sel-halo.is-fixed').length,
      haloShadow: (() => { const h = document.querySelector('.bc-sel-halo.is-fixed'); return h ? getComputedStyle(h).boxShadow : ''; })(),
      haloAnim: (() => { const h = document.querySelector('.bc-sel-halo.is-fixed'); return h ? getComputedStyle(h).animationName : ''; })(),
      dx: Math.abs(er.left - or.left), dy: Math.abs(er.top - or.top), dw: Math.abs(er.width - or.width), dh: Math.abs(er.height - or.height),
      glowOld: document.querySelectorAll('.canvas-sel-glow').length
    };
  }, h1Id);
  check('⑦ 选中框只在父层画一层（元素自身 outline 关掉，没有旧光圈层）', selInfo.framed === '1' && selInfo.elOutline === 'none' && selInfo.glowOld === 0, JSON.stringify(selInfo));
  check('⑦ 浮层与元素矩形重合（≤2px 偏差）', selInfo.dx <= 2 && selInfo.dy <= 2 && selInfo.dw <= 2 && selInfo.dh <= 2, JSON.stringify(selInfo));
  check('⑦ 选中先淡入再 2 秒呼吸、4px 粗橙框、大光晕层', /bcSelEnter/.test(selInfo.anim) && /bcImportSelPulse/.test(selInfo.anim) && /2s/.test(selInfo.dur) && /\.65s/.test(selInfo.dur)
    && selInfo.border === 'rgb(249, 115, 22)' && selInfo.borderW === '4px' && selInfo.halo === 1 && /88px/.test(selInfo.haloShadow) && /bcSelHaloPulse/.test(selInfo.haloAnim), JSON.stringify(selInfo));
  const hideFlow = await win.evaluate(async (id) => {
    const el = document.querySelector('.canvas [data-bc-id="' + CSS.escape(id) + '"]');
    const r = el.getBoundingClientRect();
    const cnt = () => document.querySelectorAll('.bc-sel-overlay.is-fixed:not(.is-hidden)').length;
    const before = cnt();
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
    await new Promise((r2) => setTimeout(r2, 80));
    const insideStill = cnt();
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left - 120, clientY: r.top - 80, bubbles: true }));
    await new Promise((r2) => setTimeout(r2, 80));
    const outside = cnt();
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
    await new Promise((r2) => setTimeout(r2, 80));
    const secondInside = cnt();
    const fadeEl = document.querySelector('.bc-sel-fade.is-fixed');
    const opacityMid = fadeEl ? parseFloat(getComputedStyle(fadeEl).opacity) : 0;
    await new Promise((r2) => setTimeout(r2, 320));
    const opacityEnd = fadeEl ? parseFloat(getComputedStyle(fadeEl).opacity) : 0;
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left - 120, clientY: r.top - 80, bubbles: true }));
    await new Promise((r2) => setTimeout(r2, 80));
    return { before, insideStill, outside, secondInside, opacityMid, opacityEnd, after: cnt() };
  }, h1Id);
  check('⑦ 刚选中时鼠标在元素上不隐藏；离开一次后再进来才隐藏（淡出），离开外扩 50px 才恢复',
    hideFlow.before === 1 && hideFlow.insideStill === 1 && hideFlow.outside === 1 && hideFlow.secondInside === 0
      && hideFlow.opacityMid > 0.01 && hideFlow.opacityEnd < 0.05 && hideFlow.after === 1, JSON.stringify(hideFlow));

  // ⑦b 新插入元素的入场动画（translate/scale 200ms）期间，浮层必须逐帧跟着元素，不能停在起始位置
  const fresh = await win.evaluate(async () => {
    const st = window.__sceneStore.getState();
    st.addElement('div');
    const id = window.__sceneStore.getState().scene.selectedId;
    let best = null; let sawRunning = false;
    for (let i = 0; i < 14; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      const el = document.querySelector('.canvas [data-bc-id="' + CSS.escape(id) + '"]');
      const ov = document.querySelector('.bc-sel-overlay.is-fixed');
      if (!el || !ov) continue;
      const running = el.getAttribute('data-bc-new') === '1';
      if (running) sawRunning = true;
      if (!running) continue;
      const er = el.getBoundingClientRect(); const or = ov.getBoundingClientRect();
      const diff = Math.max(Math.abs(er.left - or.left), Math.abs(er.top - or.top), Math.abs(er.width - or.width), Math.abs(er.height - or.height));
      if (best === null || diff < best.diff) {
        best = { i, newAttr: el.getAttribute('data-bc-new'), framed: el.getAttribute('data-bc-framed'), diff: +diff.toFixed(2),
          dx: +Math.abs(er.left - or.left).toFixed(2), dy: +Math.abs(er.top - or.top).toFixed(2), dw: +Math.abs(er.width - or.width).toFixed(2), dh: +Math.abs(er.height - or.height).toFixed(2) };
      }
    }
    return { id, sawRunning, best };
  });
  check('⑦b 刚插入元素在入场动画期间选中框仍逐帧重合（不再偏移）',
    fresh.sawRunning && fresh.best?.newAttr === '1' && fresh.best?.framed === '1' && fresh.best.diff <= 1, JSON.stringify(fresh));

  // ⑦c 越界箭头：纯橙色 SVG「↑」造型（64px），不是字体字符
  await win.evaluate((id) => {
    window.__sceneStore.getState().updateStyle(id, { height: '2000px' });
    document.querySelector('.canvas [data-bc-id="' + CSS.escape(id) + '"]')?.scrollIntoView({ block: 'start' });
  }, fresh.id);
  await sleep(400);
  const arrowInfo = await win.evaluate(() => {
    const b = document.querySelector(".bc-sel-arrow[data-bc-sel-arrow='down']");
    if (!b) return { has: false };
    const st = getComputedStyle(b);
    const e = document.querySelector(".bc-sel-edge[data-bc-sel-edge='down']");
    const es = e ? getComputedStyle(e) : null;
    const svg = b.querySelector('svg');
    const path = b.querySelector('svg path');
    return { has: true, w: st.width, h: st.height, bg: st.backgroundColor, color: st.color, text: (b.textContent || '').trim(), radius: st.borderRadius, clip: st.clipPath,
      svg: Boolean(svg), svgW: svg ? getComputedStyle(svg).width : '', svgH: svg ? getComputedStyle(svg).height : '',
      path: path?.getAttribute('d') || '', stroke: path ? getComputedStyle(path).stroke : '', strokeW: path?.getAttribute('stroke-width') || '',
      edge: Boolean(e), edgeH: es?.height || '', edgeShadow: es?.boxShadow || '' };
  });
  check('⑦c 越界箭头是 64px 纯橙色 SVG「↑」（无字体字符/方块），同侧边缘有闪烁橙色光晕',
    arrowInfo.has && arrowInfo.w === '64px' && arrowInfo.h === '64px' && /rgba\(0, 0, 0, 0\)/.test(arrowInfo.bg) && arrowInfo.color === 'rgb(249, 115, 22)'
      && arrowInfo.text === '' && arrowInfo.radius === '0px' && arrowInfo.clip === 'none'
      && arrowInfo.svg && arrowInfo.svgW === '64px' && arrowInfo.svgH === '64px'
      && /M32 54V10/.test(arrowInfo.path) && arrowInfo.stroke === 'rgb(249, 115, 22)' && arrowInfo.strokeW === '8'
      && arrowInfo.edge && arrowInfo.edgeH === '6px' && /42px/.test(arrowInfo.edgeShadow), JSON.stringify(arrowInfo));

  // ⑦d 比视口还长的元素：中心在视口内 → 上下不再各画一个箭头（同一轴最多一个），越界边光晕也不出现
  await win.evaluate((id) => { window.__sceneStore.getState().updateStyle(id, { height: '4000px' }); }, fresh.id);
  await sleep(250); // 等新高度渲染完成，再按 4000px 的高度居中滚动
  await win.evaluate((id) => {
    document.querySelector('.canvas [data-bc-id="' + CSS.escape(id) + '"]')?.scrollIntoView({ block: 'center' });
  }, fresh.id);
  await sleep(500);
  const tallFlow = await win.evaluate((id) => {
    const el = document.querySelector('.canvas [data-bc-id="' + CSS.escape(id) + '"]');
    if (!el) return { has: false };
    const er = el.getBoundingClientRect();
    const wrap = document.querySelector('.canvas-wrap').getBoundingClientRect();
    const count = (sel) => document.querySelectorAll(sel).length;
    return {
      has: true, h: er.height, wrapH: wrap.height, spansTop: er.top < wrap.top, spansBottom: er.bottom > wrap.bottom,
      midInside: (er.top + er.height / 2) > wrap.top && (er.top + er.height / 2) < wrap.bottom,
      up: count(".bc-sel-arrow[data-bc-sel-arrow='up']"), down: count(".bc-sel-arrow[data-bc-sel-arrow='down']"),
      edgeUp: count(".bc-sel-edge[data-bc-sel-edge='up']"), edgeDown: count(".bc-sel-edge[data-bc-sel-edge='down']")
    };
  }, fresh.id);
  check('⑦d 比视口还长的元素中心在视口内时，上下不再同时出现箭头与边光晕',
    tallFlow.has && tallFlow.spansTop && tallFlow.spansBottom && tallFlow.midInside
      && tallFlow.up === 0 && tallFlow.down === 0 && tallFlow.edgeUp === 0 && tallFlow.edgeDown === 0, JSON.stringify(tallFlow));

  check('无 page 错误', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\n===== 第 23 批收尾探针：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
