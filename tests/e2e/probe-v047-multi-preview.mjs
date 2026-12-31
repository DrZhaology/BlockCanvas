import './quiet-window.mjs';
// v0.4.7 第 23 批 · 多页项目预览（导出目录 + 本机静态服务器）探针
//   · 没导出 → 拒绝预览（提示先导出）
//   · 首次提示说明弹窗（有「下次不再提醒」）；之后不再弹
//   · 4173 被占用时自动 +1 到 4174
//   · 读的是导出目录的真实文件（200 + 页面内容），不是临时预览 HTML；/第二页.html 可访问；目录穿越被拒
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import net from 'node:net';
import http from 'node:http';
import { ensureEditor, waitSplashGone } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0; let fail = 0;
const check = (name, ok, detail) => { if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); } else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); } };
const httpGet = (url) => new Promise((res) => {
  http.get(url, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res({ status: r.statusCode, body: b, headers: r.headers })); }).on('error', (e) => res({ status: 0, body: String(e), headers: {} }));
});

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-multipreview');
  const OUT = join(DATA_DIR, 'out');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'index.html'), '<!doctype html><title>预览主页</title><h1>PREVIEW-HOME</h1><a href="第二页.html">go</a><img src="assets/images/x.png">', 'utf-8');
  writeFileSync(join(OUT, '第二页.html'), '<!doctype html><title>预览第二页</title><h1>PREVIEW-SECOND</h1>', 'utf-8');
  mkdirSync(join(OUT, 'assets', 'images'), { recursive: true });
  writeFileSync(join(OUT, 'assets', 'images', 'x.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64'));

  // 占住 4173，验证自动 +1
  const blocker = net.createServer();
  await new Promise((res, rej) => { blocker.once('error', rej); blocker.listen(4173, '127.0.0.1', res); });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(String(e.message || e)));
  await ensureEditor(win); await win.waitForSelector('.toolbar', { timeout: 20000 }); await sleep(500);
  // 桩：主进程 shell.openExternal 只记录 URL，不真的弹浏览器
  await app.evaluate(({ shell }) => { globalThis.__lastPreviewUrl = ''; shell.openExternal = async (u) => { globalThis.__lastPreviewUrl = String(u); }; });

  const clickPreview = async () => {
    await win.evaluate(() => {
      const all = [...document.querySelectorAll('.toolbar button')];
      const b = all.find((x) => (x.textContent || '').includes('预览')) || all.find((x) => /预览/.test(x.getAttribute('title') || ''));
      if (b) b.click();
    });
    await sleep(700);
  };

  // 多页 + 没导出过
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.addPage('第二页');
    try { localStorage.setItem('bc-multi-preview-notice-off', '1'); } catch { /* ignore */ }
  });
  await sleep(400);
  await clickPreview();
  const noExp = await win.evaluate(() => ({ title: document.querySelector('.bc-confirm-title')?.textContent || '', url: '' }));
  const noExpUrl = await app.evaluate(() => globalThis.__lastPreviewUrl);
  check('① 多页项目没导出过 → 拒绝预览并提示先导出', noExp.title.includes('还不能预览') && !noExpUrl, JSON.stringify({ ...noExp, url: noExpUrl }));
  await win.evaluate(() => [...document.querySelectorAll('.bc-confirm button')].pop()?.click());
  await sleep(300);

  // 绑定导出记录 + 清掉「不再提醒」→ 点预览应第一次弹说明
  await win.evaluate((out) => {
    try { localStorage.removeItem('bc-multi-preview-notice-off'); } catch { /* ignore */ }
    const st = window.__sceneStore.getState();
    st.setSite({ exportDir: out, lastExportDir: out, lastExportFiles: ['index.html', '第二页.html', 'assets/images/x.png'] });
  }, OUT);
  await sleep(400);
  await clickPreview();
  const notice = await win.evaluate(() => ({
    open: Boolean(document.querySelector('[data-preview-notice]')),
    text: document.querySelector('[data-preview-notice]')?.textContent || '',
    checkbox: Boolean(document.querySelector('[data-preview-notice] input[type="checkbox"]'))
  }));
  const urlAfterNotice = await app.evaluate(() => globalThis.__lastPreviewUrl);
  check('② 第一次预览前弹说明（含本机服务器/端口/只读导出目录 + 下次不再提醒）', notice.open && notice.checkbox && /4173/.test(notice.text) && /127\.0\.0\.1/.test(notice.text) && /导出/.test(notice.text) && !urlAfterNotice, JSON.stringify({ open: notice.open, checkbox: notice.checkbox }));
  // 勾选不再提醒并开始预览
  await win.locator('[data-preview-notice] input[type="checkbox"]').check();
  await win.locator('[data-preview-notice] .bc-confirm-btn.is-primary').click();
  await sleep(1200);
  const url = await app.evaluate(() => globalThis.__lastPreviewUrl);
  check('③ 4173 被占用时自动 +1 到 4174，打开的是当前活动页（第二页）的 URL', /^http:\/\/127\.0\.0\.1:4174\//.test(url) && /%E7%AC%AC%E4%BA%8C%E9%A1%B5\.html$/.test(url), url);
  const home = await httpGet('http://127.0.0.1:4174/index.html');
  check('④ 服务器读的是导出文件：首页 200 且内容来自导出目录', home.status === 200 && home.body.includes('PREVIEW-HOME') && /text\/html/.test(home.headers['content-type'] || ''), `status=${home.status}`);
  const second = await httpGet('http://127.0.0.1:4174/' + encodeURIComponent('第二页.html'));
  check('⑤ 导出目录里的其它页面（编码后的中文文件名）也可访问', second.status === 200 && second.body.includes('PREVIEW-SECOND'), `status=${second.status}`);
  const img = await httpGet('http://127.0.0.1:4174/assets/images/x.png');
  check('⑥ 导出目录里的图片资源可访问（正确 MIME）', img.status === 200 && /image\/png/.test(img.headers['content-type'] || ''), `status=${img.status}`);
  const trav = await httpGet('http://127.0.0.1:4174/..%2F..%2Fwindows/win.ini');
  check('⑦ 目录穿越被拒绝（403/404）', trav.status === 403 || trav.status === 404, `status=${trav.status}`);
  const rang = await new Promise((res) => { http.get(url, { headers: { Range: 'bytes=0-9' } }, (r) => { r.resume(); r.on('end', () => res(r.statusCode)); }).on('error', () => res(0)); });
  check('⑧ 支持 Range（206）', rang === 206, `status=${rang}`);

  // 已勾「下次不再提醒」→ 再点预览不再弹说明，直接开
  await app.evaluate(() => { globalThis.__lastPreviewUrl = ''; });
  await clickPreview();
  await sleep(800);
  const url2 = await app.evaluate(() => globalThis.__lastPreviewUrl);
  const notice2 = await win.evaluate(() => Boolean(document.querySelector('[data-preview-notice]')));
  check('⑨ 勾过「下次不再提醒」后再点预览不再弹说明、直接打开', !notice2 && url2.startsWith('http://127.0.0.1:4174/'), JSON.stringify({ notice2, url2 }));

  check('无 page 错误', errs.length === 0, errs.slice(0, 2).join(' | '));
  console.log(`\n===== 多页预览探针：${pass}/${pass + fail} 通过 =====`);
  await app.close();
  await new Promise((res) => blocker.close(res));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
