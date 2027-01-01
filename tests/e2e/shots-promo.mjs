import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 宣传页截图（v0.4.8）：用**当前版本**的编辑器重拍 4 张界面图
// 用法：node tests/e2e/shots-promo.mjs  → 输出到临时目录，再由 ffmpeg 转成 webp
// 注意：BC_NO_FOCUS=1 → 主进程会把窗口移到屏幕外、不进任务栏，全程不抢前台。
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = resolve(tmpdir(), 'bc-promo-shots');

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const DATA_DIR = resolve(tmpdir(), 'bc-shots-promo');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(600);

  const size = async (w, h) => {
    await app.evaluate(({ BrowserWindow }, s) => {
      const win2 = BrowserWindow.getAllWindows()[0];
      win2.setContentSize(s.w, s.h);
    }, { w, h });
    await sleep(700);
  };

  // ── 造一份"像真落地页"的内容 ───────────────────────────────────────────
  await win.evaluate(() => {
    const S = () => window.__sceneStore.getState();
    const mk = (type, parent, o) => {
      S().addElement(type, parent || S().scene.root.id);
      const id = S().scene.selectedId;
      if (!id) return null;
      if (o && o.text) S().setText(id, o.text);
      if (o && o.attrs) for (const k of Object.keys(o.attrs)) S().updateAttr(id, k, o.attrs[k]);
      if (o && o.style) S().updateStyle(id, o.style);
      return id;
    };
    // 页面底色
    S().setQuickCss({ bodyBg: '#fffdf8', textColor: '#211e1a', bodyFont: '"Noto Sans SC", system-ui, sans-serif' });

    const root = S().scene.root.id;
    // 顶栏
    const nav = mk('div', root, {
      style: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        paddingTop: '18px', paddingBottom: '18px', paddingLeft: '56px', paddingRight: '56px',
        backgroundColor: 'rgba(255,255,255,0.72)', borderBottomWidth: '1px',
        borderBottomStyle: 'solid', borderBottomColor: '#eee6d8'
      }
    });
    mk('span', nav, { text: 'BlockCanvas', style: { fontSize: '16px', fontWeight: '700', letterSpacing: '0.02em' } });
    const navRight = mk('div', nav, { style: { display: 'flex', gap: '22px', alignItems: 'center' } });
    mk('span', navRight, { text: '产品', style: { fontSize: '13px', color: '#6b6157' } });
    mk('span', navRight, { text: '模板', style: { fontSize: '13px', color: '#6b6157' } });
    mk('span', navRight, { text: '文档', style: { fontSize: '13px', color: '#6b6157' } });
    mk('button', navRight, { text: '开始使用', style: { fontSize: '13px', fontWeight: '600', color: '#fff', backgroundColor: '#2b2621', paddingLeft: '16px', paddingRight: '16px', paddingTop: '8px', paddingBottom: '8px', borderRadius: '999px' } });

    // 主视觉
    const hero = mk('section', root, {
      style: { display: 'flex', gap: '48px', paddingLeft: '56px', paddingRight: '56px', paddingTop: '64px', paddingBottom: '56px', alignItems: 'center' }
    });
    const heroCopy = mk('div', hero, { style: { flex: '1 1 0', display: 'flex', flexDirection: 'column', gap: '18px' } });
    mk('span', heroCopy, { text: '桌面端 · 网页版', style: { fontSize: '12px', letterSpacing: '0.18em', color: '#b4552e', textTransform: 'uppercase' } });
    mk('h1', heroCopy, { text: '把网页\n拖出来。', style: { fontSize: '58px', lineHeight: '1.06', fontWeight: '800', color: '#1d1a16', whiteSpace: 'pre-line' } });
    mk('p', heroCopy, { text: '不用先学代码。画布上摆的每一块都是真实的 HTML 元素，右边调的是会写进导出文件的 CSS。', style: { fontSize: '15px', lineHeight: '1.9', color: '#6b6157' } });
    const btns = mk('div', heroCopy, { style: { display: 'flex', gap: '10px', marginTop: '10px' } });
    mk('button', btns, { text: '下载桌面版', style: { fontSize: '13px', fontWeight: '600', color: '#fff', backgroundColor: '#c2552c', paddingLeft: '18px', paddingRight: '18px', paddingTop: '11px', paddingBottom: '11px', borderRadius: '10px' } });
    mk('button', btns, { text: '在线体验', style: { fontSize: '13px', color: '#3a332c', backgroundColor: '#fff', borderWidth: '1px', borderStyle: 'solid', borderColor: '#e2d7c6', paddingLeft: '18px', paddingRight: '18px', paddingTop: '11px', paddingBottom: '11px', borderRadius: '10px' } });

    const heroArt = mk('div', hero, {
      style: {
        flex: '0 0 420px', height: '300px', borderRadius: '16px',
        backgroundImage: 'linear-gradient(135deg, #ffd9b8 0%, #f7b267 52%, #d96b3a 100%)',
        boxShadow: '0 18px 40px rgba(120, 80, 40, 0.18)'
      }
    });
    mk('div', heroArt, { style: { width: '62%', height: '18px', marginLeft: '26px', marginTop: '34px', borderRadius: '999px', backgroundColor: 'rgba(255,255,255,0.72)' } });

    // 三张卡
    const grid = mk('section', root, {
      style: { display: 'flex', gap: '18px', paddingLeft: '56px', paddingRight: '56px', paddingBottom: '60px' }
    });
    ['所见即所得', '语义化标签', '导出干净'].forEach((t, i) => {
      const card = mk('div', grid, {
        style: {
          flex: '1 1 0', padding: '22px', borderRadius: '14px',
          backgroundColor: '#fff', borderWidth: '1px', borderStyle: 'solid', borderColor: '#ece2d3'
        }
      });
      mk('span', card, { text: '0' + (i + 1), style: { fontSize: '11px', letterSpacing: '0.16em', color: '#c2552c' } });
      mk('h2', card, { text: t, style: { fontSize: '19px', fontWeight: '700', marginTop: '12px', color: '#1d1a16' } });
      mk('p', card, { text: '画布上的每一块都对应真实标签，改完直接导出。', style: { fontSize: '13px', lineHeight: '1.8', color: '#6b6157', marginTop: '8px' } });
      if (i === 0) S().updateAttr(card, 'className', 'card');
      if (i === 1) S().updateAttr(card, 'className', 'card');
      if (i === 2) S().updateAttr(card, 'className', 'card');
    });

    // 选中中间那张卡，让右侧属性面板有内容
    const cards = S().scene.root.children.find((c) => c.type === 'section' && c.children.length === 3);
    if (cards && cards.children[1]) S().selectMany([cards.children[1].id]);
  });
  await sleep(900);

  // ① 编辑器全景（1800×995）
  await size(1800, 995);
  await win.evaluate(() => {
    let el = document.querySelector('.canvas');
    const start = el;
    while (el && el !== document.body) {
      if (el.scrollHeight > el.clientHeight + 40) break;
      el = el.parentElement;
    }
    if (el && el !== document.body) el.scrollTop = 210;
    return Boolean(start && el);
  });
  await sleep(500);
  await win.screenshot({ path: resolve(OUT, 'ui-editor2.png'), timeout: 30000 }).catch(() => {});
  console.log('shot ui-editor2');

  // ② 渐变编辑器：属性 → 页面 → 页面背景 → 渐变
  await win.evaluate(() => {
    const tab = [...document.querySelectorAll('.inspector button, .insp-tabs button')].find((b) => (b.textContent || '').trim() === '页面');
    if (tab) tab.click();
  });
  await sleep(600);
  const gradBtn = win.locator('button', { hasText: /^渐变$/ }).first();
  if (await gradBtn.count()) { await gradBtn.click().catch(() => {}); }
  // 把属性面板滚到底，让渐变方向盘 / 色标 / 实时预览一起进画面
  await win.evaluate(() => {
    const cands = ['.inspector', '.inspector-body', '.pane-right', '.workspace'];
    for (const sel of cands) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.scrollHeight > el.clientHeight + 60) el.scrollTop = el.scrollHeight;
      }
    }
  });
  await sleep(600);
  await sleep(900);
  await win.screenshot({ path: resolve(OUT, 'ui-gradient.png'), timeout: 30000 }).catch(() => {});
  console.log('shot ui-gradient');

  // ③ 平板断点（1700×940）
  await size(1700, 940);
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:set-device', { detail: 'tablet' })));
  await sleep(1100);
  await win.screenshot({ path: resolve(OUT, 'ui-device.png'), timeout: 30000 }).catch(() => {});
  console.log('shot ui-device');

  // ④ 类名面板
  await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:set-device', { detail: 'desktop' })));
  await sleep(700);
  await win.evaluate(() => {
    const tab = [...document.querySelectorAll('.inspector button, .insp-tabs button')].find((b) => (b.textContent || '').trim() === '类名');
    if (tab) tab.click();
  });
  await sleep(900);
  await win.screenshot({ path: resolve(OUT, 'ui-classes.png'), timeout: 30000 }).catch(() => {});
  console.log('shot ui-classes');

  console.log('pageerrors', errs.length ? errs.slice(0, 4) : 'none');
  console.log('OUT', OUT);
  await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });