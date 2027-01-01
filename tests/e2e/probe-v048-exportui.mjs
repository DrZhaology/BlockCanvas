import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.8 · 多页项目「导出」二级菜单 / 切换文件夹全屏弹窗 / 全屏进度验收
//
// 用户原话：
//   「导出 HTML 在多页面项目，修改成叫“导出”的二级菜单，之前没有导出过，也就是第一次导出的时候，
//     显示成“选择文件夹”，然后选择完了按钮变成“导出”二级菜单，两个选项：“切换文件夹”和“导出到文件夹”，
//     切换文件夹点击后全屏弹窗，选择是否清除旧文件夹内容，没有导出操作，导出到文件夹就是导出，
//     导出后先全屏弹窗显示进度。」
//
// 用法：node tests/e2e/probe-v048-exportui.mjs（先 pnpm exec electron-vite build）
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'fs';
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

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-exportui');
  const OUT1 = join(DATA_DIR, 'out1');
  const OUT2 = join(DATA_DIR, 'out2');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(OUT1, { recursive: true });
  mkdirSync(OUT2, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BC_AUTO_EXPORT_PATH;
  delete env.BC_AUTO_EXPORT_DIR;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1280, 800); });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(600);

  // 两页项目，才能进入「导出」二级菜单模式
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addPage('第二页');
  });
  await sleep(500);
  // 让主进程的目录选择器直接返回指定文件夹（真实点击流程走的是同一段 export:pick-dir）
  await app.evaluate(({ dialog }, [d1, d2]) => {
    let n = 0;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [n++ === 0 ? d1 : d2] });
  }, [OUT1, OUT2]);

  const btn = win.locator('.toolbar .tb-export-main');
  check('多页项目：还没导出过时，工具栏导出按钮显示「选择文件夹」',
    (await btn.count()) === 1 && ((await btn.innerText()).includes('选择文件夹')),
    (await btn.count()) ? await btn.innerText() : 'missing');

  await btn.click();
  await sleep(700);
  const afterPick = await win.evaluate(() => ({
    dir: window.__sceneStore.getState().scene.site?.exportDir || '',
    label: [...document.querySelectorAll('.toolbar .tb-export-main')].map((b) => (b.textContent || '').trim()).join('|')
  }));
  check('第一次点「选择文件夹」只绑定目录、不执行导出；按钮变成「导出」',
    afterPick.dir === OUT1 && afterPick.label.includes('导出') && !afterPick.label.includes('选择文件夹')
      && readdirSync(OUT1).length === 0,
    JSON.stringify(afterPick) + ' out1=' + JSON.stringify(readdirSync(OUT1)));

  await btn.click();
  await sleep(500);
  const menu = await win.evaluate(() => ({
    items: [...document.querySelectorAll('.tb-export-menu .tb-more-item')].map((b) => (b.textContent || '').trim())
  }));
  check('点「导出」出现二级菜单，两个选项：切换文件夹 / 导出到文件夹',
    menu.items.length === 2 && menu.items.includes('切换文件夹') && menu.items.includes('导出到文件夹'),
    JSON.stringify(menu));

  // 切换文件夹 → 全屏弹窗；取消不产生任何导出
  await win.locator('.tb-export-menu .tb-more-item', { hasText: '切换文件夹' }).click();
  await sleep(500);
  const sw = await win.evaluate(() => {
    const sc = document.querySelector('.exp-switch-scrim');
    const card = document.querySelector('.exp-switch-card');
    const r = sc?.getBoundingClientRect();
    return {
      open: Boolean(sc) && Boolean(card),
      full: r ? (Math.round(r.width) === window.innerWidth && Math.round(r.height) === window.innerHeight) : false,
      title: (document.querySelector('.exp-switch-title')?.textContent || '').trim(),
      hasCheck: Boolean(document.querySelector('.exp-switch-check input')),
      checkDisabled: document.querySelector('.exp-switch-check input')?.disabled
    };
  });
  check('「切换文件夹」打开全屏弹窗（含清除旧文件夹内容选项），但不会导出',
    sw.open && sw.full && sw.title.includes('切换') && sw.title.includes('文件夹') && sw.hasCheck === true
      && readdirSync(OUT1).length === 0,
    JSON.stringify(sw));
  await win.locator('.exp-switch-actions .btn-secondary').click();
  await sleep(400);
  check('取消切换后弹窗关闭、工程仍指向旧目录', (await win.locator('.exp-switch-scrim').count()) === 0
    && (await win.evaluate(() => window.__sceneStore.getState().scene.site?.exportDir)) === OUT1, '');

  // 导出到文件夹 → 全屏进度弹窗 → 成功提示 → 干净目录
  await btn.click();
  await sleep(400);
  await win.locator('.tb-export-menu .tb-more-item', { hasText: '导出到文件夹' }).click();
  let sawProgress = false;
  for (let i = 0; i < 40; i += 1) {
    const p = await win.evaluate(() => {
      const s = document.querySelector('.exp-prog-scrim');
      return s ? { open: true, text: (document.querySelector('.exp-prog-title')?.textContent || '') + '|' + (document.querySelector('.exp-prog-detail')?.textContent || '') } : null;
    });
    if (p?.open) { sawProgress = true; break; }
    await sleep(100);
  }
  await win.waitForSelector('.bc-confirm', { timeout: 20000 });
  await sleep(200);
  const outFiles = readdirSync(OUT1);
  check('导出时出现全屏进度弹窗', sawProgress, `sawProgress=${sawProgress}`);
  check('导出目录干净（只有页面与资源，无 .bc-site.json / .bcproj）',
    outFiles.includes('index.html') && outFiles.includes('第二页.html')
      && !outFiles.some((f) => /\.bc-site\.json$|\.bcproj$/i.test(f)), JSON.stringify(outFiles));
  const dialogTitle = await win.evaluate(() => (document.querySelector('.bc-confirm-title')?.textContent || '').trim());
  await win.evaluate(() => [...document.querySelectorAll('.bc-confirm button')].pop()?.click());
  await sleep(300);
  check('导出成功提示正常弹出', dialogTitle === '导出成功', dialogTitle);
  await waitSplashGone(win);

  // 切换到 OUT2 并勾选「清除旧文件夹内容」→ 只清旧目录导出文件，不向新目录导出
  await btn.click();
  await sleep(400);
  await win.locator('.tb-export-menu .tb-more-item', { hasText: '切换文件夹' }).click();
  await sleep(500);
  await win.locator('.exp-switch-pick').click();
  await sleep(600);
  const sw2 = await win.evaluate(() => ({
    newPath: (document.querySelectorAll('.exp-switch-path')[1]?.textContent || '').trim(),
    checkDisabled: document.querySelector('.exp-switch-check input')?.disabled,
    confirmDisabled: document.querySelector('.exp-switch-actions .btn-primary')?.disabled
  }));
  check('选择新文件夹后，旧目录有导出记录 → 可勾选「清除旧文件夹内容」并确认切换',
    sw2.newPath.includes('out2') && sw2.checkDisabled === false && sw2.confirmDisabled === false,
    JSON.stringify(sw2));
  await win.locator('.exp-switch-check input').check();
  await win.locator('.exp-switch-actions .btn-primary').click();
  await sleep(700);
  const afterSwitch = await win.evaluate(() => ({
    dir: window.__sceneStore.getState().scene.site?.exportDir || '',
    scrim: Boolean(document.querySelector('.exp-switch-scrim'))
  }));
  check('确认切换后：绑到新目录、弹窗关闭、旧目录导出文件被清掉、新目录仍未导出',
    afterSwitch.dir === OUT2 && afterSwitch.scrim === false
      && readdirSync(OUT1).length === 0 && readdirSync(OUT2).length === 0,
    JSON.stringify(afterSwitch) + ' out1=' + JSON.stringify(readdirSync(OUT1)) + ' out2=' + JSON.stringify(readdirSync(OUT2)));

  check('全程零页面错误', errs.length === 0, errs.slice(0, 3).join(' | '));
  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\n===== 多页项目导出二级菜单：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
