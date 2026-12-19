import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.5 媒体元素验收：video / audio 能插入、能在画布渲染、带 src 与控件
// 用法：node tests/e2e/probe-v045-media.mjs
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';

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

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-media');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1440, 900);  });
  await win.waitForSelector('.empty-home', { timeout: 20000 });
  await sleep(600);

  await win.locator('.eh-btn', { hasText: '新建项目' }).click();
  await sleep(1000);
  await win.waitForSelector('.project-tab-bar', { timeout: 15000 });

  // 元素面板里应该能看到「视频」「音频」两个入口
  const panelLabels = await win.evaluate(() =>
    [...document.querySelectorAll('.elem-btn-name')].map((e) => (e.textContent || '').trim())
  );
  check('元素面板有「视频」入口', panelLabels.includes('视频'), panelLabels.join('/'));
  check('元素面板有「音频」入口', panelLabels.includes('音频'), '');

  // ── ① 视频：新插入的元素默认被选中 → 画布里必须挂真的 <video> ──────────
  // v0.4.7 第 15 批（用户："画布上的视频把 GPU 吃满了，没在播放的视频也在吃"）：
  // 口径从"每个视频都挂 <video>（未选中也不挂控制条）"改成"只有选中 / 播放锁 /
  // 自动播放才挂"。所以下面按"选中 / 未选中"两个状态分别断言。
  const videoId = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const before = new Set((st.scene.root.children || []).map((c) => c.id));
    st.addElement('video');
    const s2 = window.__sceneStore.getState();
    const v = (s2.scene.root.children || []).find((c) => !before.has(c.id));
    if (!v) return null;
    s2.updateAttr(v.id, 'src', 'https://example.com/clip.mp4');
    s2.updateAttr(v.id, 'loop', '1');
    return v.id;
  });
  if (!videoId) { console.log('插入视频失败'); process.exit(1); }
  await sleep(900);

  const boxOf = (id) => win.evaluate((eid) => {
    const el = document.querySelector(`.canvas [data-bc-id="${eid}"]`);
    const r = el ? el.getBoundingClientRect() : null;
    return {
      tag: el ? el.tagName.toLowerCase() : '',
      src: el ? el.getAttribute('src') || '' : '',
      controls: el ? el.hasAttribute('controls') : null,
      loop: el ? el.hasAttribute('loop') : null,
      isPlaceholder: !!el && el.classList.contains('bc-video-ph'),
      w: r ? Math.round(r.width) : 0,
      h: r ? Math.round(r.height) : 0
    };
  }, id);

  const selVideo = await boxOf(videoId);
  console.log('选中态:', JSON.stringify(selVideo));
  check('插入视频（默认选中）→ 画布里挂的是真的 <video> 且带 src',
    selVideo.tag === 'video' && selVideo.src.includes('clip.mp4'),
    `${selVideo.tag} src=${selVideo.src}`);
  check('选中的视频带 loop 属性，并露出控制条（可就地预览）',
    selVideo.loop === true && selVideo.controls === true,
    `loop=${selVideo.loop} controls=${selVideo.controls}`);

  // ── ② 选中别的元素 → 这个视频不再挂 <video>，但盒子还在、尺寸不变 ────────
  await win.evaluate(() => window.__sceneStore.getState().selectElement(null));
  await sleep(500);
  const unselVideo = await boxOf(videoId);
  const anyVideo = await win.evaluate(() => document.querySelectorAll('.canvas video').length);
  console.log('未选中:', JSON.stringify({ unselVideo, anyVideo }));
  check('未选中的视频**不再挂 <video>**（没在播的也不吃 GPU）',
    unselVideo.tag !== 'video' && anyVideo === 0,
    `tag=${unselVideo.tag} 画布 video 数=${anyVideo}`);
  check('同位置的占位盒子还在（不是"元素消失"），尺寸与选中时一致（±2px）',
    unselVideo.isPlaceholder === true
      && Math.abs(unselVideo.w - selVideo.w) <= 2
      && Math.abs(unselVideo.h - selVideo.h) <= 2,
    `占位 ${unselVideo.w}×${unselVideo.h} vs 视频 ${selVideo.w}×${selVideo.h}`);

  // ── ③ 音频照旧：外壳承载、点得中、真 audio 常挂 ─────────────────────────
  const audioId = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const before = new Set((st.scene.root.children || []).map((c) => c.id));
    st.addElement('audio');
    const s2 = window.__sceneStore.getState();
    const a = (s2.scene.root.children || []).find((c) => !before.has(c.id));
    if (!a) return null;
    s2.updateAttr(a.id, 'src', 'https://example.com/tone.mp3');
    return a.id;
  });
  if (!audioId) { console.log('插入音频失败'); process.exit(1); }
  await sleep(900);

  const dom = await win.evaluate(() => {
    const slot = document.querySelector('.canvas .bc-audio-slot');
    const inner = slot ? slot.querySelector('audio') : null;
    const pick = (el) => (el ? {
      src: el.getAttribute('src') || '',
      controls: el.hasAttribute('controls'),
      loop: el.hasAttribute('loop')
    } : null);
    return { audio: pick(inner), hasSlot: !!slot };
  });
  console.log('DOM:', JSON.stringify(dom));

  // 音频：编辑器用 .bc-audio-slot 外壳承载（UA 规则让无 controls 的 <audio> 永远 display:none，
  // 而 <audio controls> 的 shadow DOM 又会吃掉点击 → 只能套外壳）
  check('canvas 里音频由 .bc-audio-slot 外壳承载（可点中）', dom.hasSlot === true, `hasSlot=${dom.hasSlot}`);
  check('刚插入的音频是选中态 → 外壳里露出真 audio 且带 src',
    !!dom.audio && dom.audio.controls && dom.audio.src.includes('tone.mp3'),
    JSON.stringify(dom.audio));
  // 取消选中 → 外壳退回"♪ 音频"占位条。
  // v0.4.7 第 14 批（用户："放着放着就从头开始"）：真实的 <audio> **不再卸载**，
  // 改成常挂 + CSS 隐藏 —— 卸载会让播放进度归零。所以这里断言"元素还在、但不可见"。
  await win.evaluate(() => window.__sceneStore.getState().selectElement(null));
  await sleep(450);
  const deselected = await win.evaluate(() => {
    const slot = document.querySelector('.canvas .bc-audio-slot');
    const au = slot?.querySelector('audio');
    return {
      hasSlot: !!slot,
      isReal: !!slot && slot.classList.contains('is-real'),
      innerAudio: !!au,
      audioHidden: au ? getComputedStyle(au).display === 'none' : false,
      h: slot ? Math.round(slot.getBoundingClientRect().height) : 0
    };
  });
  check('未选中时外壳显示占位条；audio 仍挂在 DOM 里但被隐藏（保住播放进度）',
    deselected.hasSlot && deselected.isReal === false
      && deselected.innerAudio === true && deselected.audioHidden === true && deselected.h > 10,
    JSON.stringify(deselected));

  // ── ④ 插两个视频、只选中其中一个 → 全页 <video> 只能有 1 个 ────────────────
  // 这是用户抱怨的量化版本："画布上十个视频就是十条解码链路"。
  const secondVideoId = await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    const before = new Set((st.scene.root.children || []).map((c) => c.id));
    st.addElement('video');
    const s2 = window.__sceneStore.getState();
    const v = (s2.scene.root.children || []).find((c) => !before.has(c.id));
    if (!v) return null;
    s2.updateAttr(v.id, 'src', 'https://example.com/clip2.mp4');
    // 只留它被选中（addElement 已经选中它），第一个视频保持未选中
    return v.id;
  });
  await sleep(700);
  const twoVideo = await win.evaluate(() => ({
    videos: document.querySelectorAll('video').length,
    canvasVideos: document.querySelectorAll('.canvas video').length,
    placeholders: document.querySelectorAll('.canvas .bc-video-ph').length,
    audioMounted: document.querySelectorAll('.canvas .bc-audio-slot audio').length
  }));
  check('两个视频只选中一个 → 全页 <video> 数量为 1（其余是占位块）',
    twoVideo.videos === 1 && twoVideo.canvasVideos === 1 && twoVideo.placeholders >= 1,
    JSON.stringify(twoVideo));
  check('audio 不回归：未选中的 <audio> 依然挂在 DOM 里（只是被隐藏）',
    twoVideo.audioMounted === 1, JSON.stringify(twoVideo));

  // 换选第一个视频 → 挂载点跟着换（同时说明占位 <-> 真 video 是可逆的）
  await win.evaluate((eid) => window.__sceneStore.getState().selectElement(eid), videoId);
  await sleep(600);
  const swapped = await win.evaluate((ids) => ({
    canvasVideos: document.querySelectorAll('.canvas video').length,
    first: document.querySelector(`.canvas [data-bc-id="${ids[0]}"]`)?.tagName.toLowerCase() || '',
    second: document.querySelector(`.canvas [data-bc-id="${ids[1]}"]`)?.tagName.toLowerCase() || ''
  }), [videoId, secondVideoId]);
  check('换选另一个视频：真 <video> 跟着选中项走（数量仍是 1）',
    swapped.canvasVideos === 1 && swapped.first === 'video' && swapped.second === 'div',
    JSON.stringify(swapped));

  // ── ⑤ 自动播放例外：没选中也要挂（它得真的播起来）────────────────────────
  await win.evaluate((eid) => {
    const st = window.__sceneStore.getState();
    st.updateAttr(eid, 'autoplay', '1');
    st.selectElement(null);
  }, secondVideoId);
  await sleep(700);
  const autoMounted = await win.evaluate((ids) => ({
    canvasVideos: document.querySelectorAll('.canvas video').length,
    first: document.querySelector(`.canvas [data-bc-id="${ids[0]}"]`)?.tagName.toLowerCase() || '',
    second: document.querySelector(`.canvas [data-bc-id="${ids[1]}"]`)?.tagName.toLowerCase() || ''
  }), [videoId, secondVideoId]);
  check('自动播放的视频即使没选中也会挂 <video>（不然画布上看不到在播）',
    autoMounted.canvasVideos === 1 && autoMounted.second === 'video' && autoMounted.first === 'div',
    JSON.stringify(autoMounted));

  // 图层树能标出这两个元素（说明类型系统认得它们）
  await win.locator('.tab-btn', { hasText: '图层' }).click();
  await sleep(500);
  const layerNames = await win.evaluate(() =>
    [...document.querySelectorAll('.layer-name')].map((e) => (e.textContent || '').trim())
  );
  check('图层树能显示视频/音频节点', layerNames.some((n) => /video|audio|视频|音频/i.test(n)),
    layerNames.join('/'));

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