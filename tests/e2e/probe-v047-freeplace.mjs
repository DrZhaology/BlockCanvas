import './quiet-window.mjs'; // 唯一安静开关（BC_NO_FOCUS=1）
// v0.4.7 打磨批 · 「自由放置素材」导出探针
//
// 用户原话：「自由放置素材做一下，反正用户放哪都随意，程序自动改路径，导出时相对路径自动匹配。」
// 断言：
//   ① 素材放在工程目录的任意子目录（这里放 myfolder/pic.png），导出后**位置原样保留**
//      （outDir/myfolder/pic.png），页面里的引用写成相对路径 myfolder/pic.png；
//   ② 在资源管理器里把那个文件夹改名（myfolder → moved）后再导出：程序按文件名找回来，
//      导出路径变成 moved/pic.png，引用也跟着改。
// 用法：node tests/e2e/probe-v047-freeplace.mjs（先 npx electron-vite build）
import { createRequire } from 'module';
import { resolve, join, dirname } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, writeFileSync, readFileSync, renameSync } from 'fs';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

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

/** 1×1 透明 PNG */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function dismissAlert(win) {
  await win.waitForSelector('.bc-confirm', { timeout: 20000 }).catch(() => {});
  await win.evaluate(() => { [...document.querySelectorAll('.bc-confirm button')].pop()?.click(); });
  await sleep(300);
}

async function exportNow(win) {
  await win.evaluate(() => {
    const btn = [...document.querySelectorAll('.sitex-top button')].find((b) => /导出网站/.test(b.textContent || ''));
    if (btn) btn.click();
  });
  await sleep(1600);
  await dismissAlert(win);
  await sleep(600);
}

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-freeplace');
  const PROJ = join(DATA_DIR, 'proj', 'fp.bcproj');
  const PROJ_DIR = dirname(PROJ);
  const OUT_DIR = join(DATA_DIR, 'out');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(PROJ_DIR, { recursive: true });
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(join(PROJ_DIR, 'myfolder'), { recursive: true });
  writeFileSync(join(PROJ_DIR, 'myfolder', 'pic.png'), PNG);
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BC_AUTO_EXPORT_DIR;
  delete env.BC_AUTO_EXPORT_PATH;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(String(e.message)));
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setContentSize(1440, 900); });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await waitSplashGone(win);
  await sleep(600);

  // 保存工程到已知路径（导出侧 projectDir = dirname(工程文件)）
  const saved = await win.evaluate(async (p) => {
    const st = window.__sceneStore.getState();
    const r = await window.bc.saveProject({ name: '自由放置探针', scene: st.scene }, true, p);
    // 让 tab 记住工程路径 —— 导出时 projectDir = 工程文件所在目录（自由放置靠它解析相对路径）
    const ts = window.__tabStore.getState();
    ts.setTabSaved(ts.activeTabId, p, '自由放置探针');
    return r;
  }, PROJ);
  check('准备：工程已保存到探针目录', Boolean(saved && (saved.ok ?? true)), JSON.stringify(saved).slice(0, 160));
  await sleep(500);

  // 造一个引用 myfolder/pic.png 的图片元素（相对写法 + 权威绝对路径）
  await win.evaluate((abs) => {
    const st = window.__sceneStore.getState();
    st.addElement('img', st.scene.root.id);
    const id = window.__sceneStore.getState().scene.selectedId;
    window.__sceneStore.getState().setNodeAttr(id, 'src', 'myfolder/pic.png');
    window.__sceneStore.getState().setNodeAttr(id, 'srcAbs', abs);
    window.__sceneStore.getState().selectElement(null);
  }, join(PROJ_DIR, 'myfolder', 'pic.png').replace(/\\/g, '/'));
  await sleep(500);

  // 开自由放置 + 绑定导出目录，然后进网站结构页导出
  await win.evaluate((out) => {
    window.__sceneStore.getState().setSite({ freePlace: true, exportDir: out });
  }, OUT_DIR);
  await sleep(300);
  await win.evaluate(() => window.dispatchEvent(new Event('bc:open-sitemap')));
  await win.waitForSelector('.sitex', { timeout: 10000 });
  await sleep(700);
  await exportNow(win);

  const keptPath = join(OUT_DIR, 'myfolder', 'pic.png');
  const idx = join(OUT_DIR, 'index.html');
  const html1 = existsSync(idx) ? readFileSync(idx, 'utf-8') : '';
  check('素材保留在它原来所在的子目录（out/myfolder/pic.png）', existsSync(keptPath), keptPath);
  check('页面里的引用是相对路径 myfolder/pic.png',
    /src="myfolder\/pic\.png"/.test(html1) || /url\(myfolder\/pic\.png\)/.test(html1),
    (html1.match(/myfolder[^"')]*/g) || []).slice(0, 3).join(' | '));

  // 在磁盘上把文件夹改名 → 引用失效 → 再导出，程序按文件名找回
  renameSync(join(PROJ_DIR, 'myfolder'), join(PROJ_DIR, 'moved'));
  await sleep(300);
  await exportNow(win);
  const movedPath = join(OUT_DIR, 'moved', 'pic.png');
  const html2 = existsSync(idx) ? readFileSync(idx, 'utf-8') : '';
  check('文件夹改名后：素材按文件名找回并导出到 moved/pic.png', existsSync(movedPath), movedPath);
  check('旧位置 myfolder/pic.png 被清理（清单覆盖）', !existsSync(keptPath), keptPath);
  check('引用跟着改成 moved/pic.png',
    /src="moved\/pic\.png"/.test(html2) || /url\(moved\/pic\.png\)/.test(html2),
    (html2.match(/moved[^"')]*/g) || []).slice(0, 3).join(' | '));

  check('无 page 错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  console.log(`\n===== 自由放置素材：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
