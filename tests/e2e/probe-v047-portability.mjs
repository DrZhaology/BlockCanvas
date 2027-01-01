import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 素材 / 会话 / 壁纸 的「跨端跨机」可迁移性探针（v0.4.7 第 21 批）
//
// 用户报的三条 bug，逐条落成可复跑的断言：
//   ① 嵌入工程文件的图片转移到网页端 / 别的机器 → 无法加载
//   ② 备份 .bcbak 导入后"没有会话保持"
//   ③ 背景壁纸无法加载
//
// 覆盖的真实链路（不是模拟）：
//   A. 桌面端保存：绝对路径 / 相对+srcAbs / 老协议三种写法 → 都要变成容器内引用并带 assets/
//   B. 换机打开（只有 .bcproj，没有原图）→ 图片仍然能画出来
//   C. 桌面 .bcproj → 网页版导入 → 素材库 + 图片加载
//   D. 桌面端整站备份：带壁纸素材与会话 → 全新数据区导入 → 标签立刻出现、壁纸能画
//   E. 网页版导出 .bcbak → 桌面端导入 → 落盘 .bcproj 里带 assets/、图片能画
//   F. 桌面端 .bcbak → 网页版导入 → 会话写回 IndexedDB（session 键里有标签）
//
// 用法：node tests/e2e/probe-v047-portability.mjs
// ⚠ C/F 需要先 `pnpm build:web`（用的是 dist-web/index.html）。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, copyFileSync, readdirSync, statSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';
import { zipEntriesMeta, zipReadEntry } from '../../src/main/zip.ts';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  PASS ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail += 1; console.log('  FAIL ' + name + '  [' + extra ?? '' + ']'); }
};

const BASE = resolve(tmpdir(), 'bc-v047-portability');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const SINGLE = resolve(ROOT, 'dist-web/index.html');

function launchDesk(dataDir, extra = {}) {
  const env = { ...process.env, BC_DATA_DIR: dataDir, ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
}
async function launchWeb() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [resolve(ROOT, 'tests/e2e/web-shell.cjs'), SINGLE.replace(/\\/g, '/')],
    cwd: ROOT, executablePath: electronPath, env
  });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('  [web pageerror]', e.message));
  page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') console.log('  [web ' + m.type() + ']', m.text().slice(0, 300)); });
  await page.waitForFunction(() => Boolean(window.bc && window.bc.saveProject), null, { timeout: 20000 });
  await page.waitForTimeout(600);
  return { app, page };
}

/** 用当前真实场景做模板（手搓空场景会缺字段） */
const SCENE_WITH_IMG = `(ref) => {
  const base = JSON.parse(JSON.stringify(window.__sceneStore.getState().scene));
  base.root.children = [{ id: 'img-1', type: 'img', tag: 'img', style: { width: '40px', height: '30px' }, attrs: { src: ref }, children: [], text: '' }];
  return base;
}`;

async function main() {
  rmSync(BASE, { recursive: true, force: true });
  mkdirSync(join(BASE, 'a', 'pics'), { recursive: true });
  const imgPath = join(BASE, 'a', 'pics', '我的图 1.png');
  writeFileSync(imgPath, PNG);

  // ── A/B：三种写法都要落成容器内引用；换机还能画出来 ──────────────────────
  const projA = join(BASE, 'a', 'projects', '携带图片.bcproj');
  mkdirSync(join(BASE, 'a', 'projects'), { recursive: true });
  {
    const app = await launchDesk(join(BASE, 'a'));
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(700);
    const r = await win.evaluate(([p, pic]) => {
      const base = JSON.parse(JSON.stringify(window.__sceneStore.getState().scene));
      const mk = (id, attrs) => ({ id, type: 'img', tag: 'img', style: { width: '40px' }, attrs, children: [], text: '' });
      base.root.children = [
        mk('e-abs', { src: pic }),
        mk('e-rel', { src: './pics/我的图 1.png', srcAbs: pic, srcMode: 'relative' }),
        mk('e-old', { src: 'bc-img://file/' + encodeURIComponent(pic.replace(/\\/g, '/')) })
      ];
      return window.bc.saveProject({ name: '携带图片', scene: base }, false, p);
    }, [projA, imgPath]);
    ok('A1 保存工程成功', r.ok === true, JSON.stringify(r).slice(0, 120));
    await app.close();
  }
  {
    const buf = readFileSync(projA);
    const names = zipEntriesMeta(buf).map((m) => m.name);
    const scene = JSON.parse(zipReadEntry(buf, 'scene.json').toString('utf8'));
    const kids = scene.root.children;
    ok('A2 容器里有 assets/', names.some((n) => n.startsWith('assets/')), names.join(','));
    ok('A3 三种写法全部改写成容器内引用',
      kids.every((k) => String(k.attrs?.src || '').startsWith('bc-img://asset/')),
      kids.map((k) => k.attrs?.src).join(' | '));
    ok('A4 不再残留本机绝对路径（srcAbs/srcMode 已清）',
      kids.every((k) => !k.attrs?.srcAbs && !k.attrs?.srcMode),
      JSON.stringify(kids.map((k) => ({ a: k.attrs?.srcAbs, m: k.attrs?.srcMode }))));
    ok('A5 同一张图只存一份（内容哈希去重）', names.filter((n) => n.startsWith('assets/')).length === 1,
      String(names.filter((n) => n.startsWith('assets/')).length));
  }
  {
    // 换机：只拷 .bcproj，没有原图
    const dirB = join(BASE, 'b');
    mkdirSync(join(dirB, 'projects'), { recursive: true });
    copyFileSync(projA, join(dirB, 'projects', '携带图片.bcproj'));
    const app = await launchDesk(dirB);
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(700);
    const res = await win.evaluate(async (p) => {
      const r = await window.bc.openProjectFile(p);
      const kids = r?.project?.scene?.root?.children ?? [];
      const out = [];
      for (const k of kids) {
        const ref = String(k.attrs?.src || '');
        const w = await new Promise((res2) => {
          const i = new Image();
          i.onload = () => res2(i.naturalWidth);
          i.onerror = () => res2(0);
          i.src = ref;
        });
        out.push(w);
      }
      return { ok: r.ok, widths: out };
    }, join(dirB, 'projects', '携带图片.bcproj'));
    ok('B1 换机打开工程成功', res.ok === true);
    ok('B2 换机后三张图都能画出来（没有原图）',
      res.widths.every((w) => w > 0), JSON.stringify(res.widths));
    await app.close();
  }

  // ── C：桌面 .bcproj → 网页版 ─────────────────────────────────────────────
  if (!existsSync(SINGLE)) {
    console.log('  SKIP C/F：缺 dist-web/index.html（先 pnpm build:web）');
  } else {
    const { app, page } = await launchWeb();
    const chooserP = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    const openP = page.evaluate(() => window.bc.openProjectFile());
    const chooser = await chooserP;
    if (chooser) await chooser.setFiles(projA);
    const opened = await openP;
    ok('C1 网页版能导入桌面 .bcproj', opened?.ok === true, String(opened?.error ?? ''));
    const kids = opened?.project?.scene?.root?.children ?? [];
    const got = await page.evaluate(async (refs) => {
      const out = [];
      for (const rf of refs) {
        const url = await window.bc.assetSrc(rf);
        const w = await new Promise((res2) => {
          const i = new Image();
          i.onload = () => res2(i.naturalWidth);
          i.onerror = () => res2(0);
          i.src = url;
        });
        out.push({ blob: String(url).startsWith('blob:'), w });
      }
      return out;
    }, kids.map((k) => String(k.attrs?.src || '')));
    ok('C2 网页端把图片解析成 blob: 并真加载出来',
      got.every((g) => g.blob && g.w > 0), JSON.stringify(got));
    const assetCount = await page.evaluate(() => window.bc.listAssets().then((a) => (Array.isArray(a) ? a.length : -1)));
    ok('C3 素材进了网页端素材库（1 个）', assetCount === 1, String(assetCount));
    await app.close();
  }

  // ── D：桌面备份（会话 + 壁纸）→ 全新数据区导入 ──────────────────────────
  const PKG = join(BASE, 'desk.bcbak');
  {
    const app = await launchDesk(join(BASE, 'a'), { BC_AUTO_BACKUP_PATH: PKG });
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(700);
    const info = await win.evaluate(async ([p1, p2, pic]) => {
      const base = JSON.parse(JSON.stringify(window.__sceneStore.getState().scene));
      const withText = (label) => {
        const s = JSON.parse(JSON.stringify(base));
        s.root.children = [{ id: 'x-' + label, type: 'div', tag: 'div', style: {}, attrs: {}, children: [], text: label }];
        return s;
      };
      await window.bc.saveProject({ name: '标签甲', scene: withText('甲') }, false, p1);
      await window.bc.saveProject({ name: '标签乙', scene: withText('乙') }, false, p2);
      const st = window.__tabStore.getState();
      st.newTab('标签甲', withText('甲'), p1);
      st.newTab('标签乙', withText('乙'), p2);
      const imp = await window.bc.importAssetPath(pic);
      const ref = imp?.item?.url || '';
      localStorage.setItem('bc-empty-home-bg', JSON.stringify({ kind: 'image', src: ref, dim: 0, blur: 0 }));
      const prefs = {};
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith('bc-')) prefs[k] = localStorage.getItem(k);
      }
      return { ref, prefs };
    }, [join(BASE, 'a', 'projects', '标签甲.bcproj'), join(BASE, 'a', 'projects', '标签乙.bcproj'), imgPath]);
    ok('D1 壁纸已收进素材库（容器内引用）', String(info.ref).startsWith('bc-img://asset/'), info.ref);
    await sleep(1000);
    const exp = await win.evaluate((prefs) => window.bc.backupExportAll({ includePreferences: true, preferences: prefs }), info.prefs);
    ok('D2 导出整站备份成功', exp.ok === true, JSON.stringify(exp.counts ?? {}));
    await app.close();
  }
  {
    const buf = readFileSync(PKG);
    const names = zipEntriesMeta(buf).map((m) => m.name);
    const man = JSON.parse(zipReadEntry(buf, 'manifest.json').toString('utf8'));
    ok('D3 包里带会话索引 session.json', names.includes('session.json'), names.join(','));
    ok('D4 包里带壁纸素材（偏好引用到的 assets/）',
      (man.assets || []).length >= 1 && names.some((n) => n.startsWith('assets/')), JSON.stringify(man.assets));
    ok('D5 清单统计了会话标签数', Number(man.counts?.sessionTabs) >= 2, String(man.counts?.sessionTabs));

    const dirD = join(BASE, 'd');
    rmSync(dirD, { recursive: true, force: true });
    const app = await launchDesk(dirD, { BC_AUTO_BACKUP_OPEN: PKG });
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(800);
    const insp = await win.evaluate(() => window.bc.backupInspect());
    const imp = await win.evaluate((t) => window.bc.backupImport({ token: t, mode: 'overwrite' }), insp.token);
    ok('D6 导入成功', imp.ok === true, JSON.stringify(imp.imported));
    ok('D7 导入结果里报了会话标签', Number(imp.sessionTabs) >= 2, String(imp.sessionTabs));

    // 走 BackupPanel 的同一段逻辑：导入完立刻并把会话进标签栏
    const merged = await win.evaluate(async () => {
      const sess = await window.bc.getSession();
      return window.__tabStore.getState().mergeSession(sess);
    });
    await sleep(700);
    const ui = await win.evaluate(() => ({
      count: document.querySelectorAll('.tab-item').length,
      names: [...document.querySelectorAll('.tab-item')].map((n) => (n.textContent || '').trim().slice(0, 8))
    }));
    ok('D8 导入后立刻出现会话标签（不用重启）', merged >= 2 && ui.count >= 3, JSON.stringify({ merged, ui }));

    await win.evaluate(() => window.__tabStore.getState().newTab('临时'));
    await sleep(900);
    const sess2 = JSON.parse(readFileSync(join(dirD, 'session.json'), 'utf8'));
    ok('D9 后续操作不会覆盖掉导入的会话（不再"导入即丢"）',
      ['标签甲', '标签乙', '临时'].every((n) => sess2.tabs.some((t) => t.name === n)),
      JSON.stringify(sess2.tabs.map((t) => t.name)));

    // 壁纸：清掉会话 → 重启进首页 → 看 .eh-media 能不能画出来
    try { rmSync(join(dirD, 'session.json'), { force: true }); } catch { /* 忽略 */ }
    try { rmSync(join(dirD, 'session'), { recursive: true, force: true }); } catch { /* 忽略 */ }
    await app.close();
    const app2 = await launchDesk(dirD);
    const win2 = await app2.firstWindow();
    await win2.waitForSelector('.empty-home', { timeout: 20000 });
    await sleep(600);
    await win2.evaluate((prefs) => { for (const [k, v] of Object.entries(prefs)) localStorage.setItem(k, v); }, imp.preferences || {});
    await win2.reload();
    await win2.waitForSelector('.empty-home', { timeout: 20000 });
    await sleep(900);
    const wp = await win2.evaluate(async () => {
      const el = document.querySelector('.eh-media');
      const bg = el ? getComputedStyle(el).backgroundImage : '';
      const m = /url\("?([^")]+)"?\)/.exec(bg || '');
      const src = m ? m[1] : '';
      const w = await new Promise((res2) => {
        const i = new Image();
        i.onload = () => res2(i.naturalWidth);
        i.onerror = () => res2(0);
        i.src = src;
      });
      return { src: src.slice(0, 40), w };
    });
    ok('D10 备份恢复后壁纸能画出来（不再是死路径）',
      String(wp.src).startsWith('bc-img://asset/') && wp.w > 0, JSON.stringify(wp));
    await app2.close();
  }

  // ── E：网页版导出 .bcbak → 桌面端导入 ───────────────────────────────────
  if (existsSync(SINGLE)) {
    const WEBBAK = join(BASE, 'web.bcbak');
    let webSessionTabs = 0;
    {
      const { app, page } = await launchWeb();
      const png = join(BASE, 'a', 'pics', '我的图 1.png');
      const chooserP = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
      const pickP = page.evaluate(() => window.bc.pickImageSrc());
      const chooser = await chooserP;
      if (chooser) await chooser.setFiles(png);
      const picked = await pickP;
      const saved = await page.evaluate(async (ref) => {
        const base = JSON.parse(JSON.stringify(window.__sceneStore.getState().scene));
        base.root.children = [{ id: 'img-1', type: 'img', tag: 'img', style: { width: '40px' }, attrs: { src: ref }, children: [], text: '' }];
        const r = await window.bc.saveProject({ name: '网页工程', scene: base }, false);
        window.__tabStore.getState().newTab('网页工程', base, r.path);
        return r;
      }, picked?.path);
      ok('E1 网页版存工程成功', saved?.ok === true, JSON.stringify(saved).slice(0, 100));
      await page.waitForTimeout(900);
      const exp = await page.evaluate(() => window.bc.backupExportAll({ includePreferences: true, preferences: {} }));
      webSessionTabs = Number(exp.counts?.sessionTabs || 0);
      await page.waitForTimeout(1200);
      const downloads = await app.evaluate(() => global.__bcDownloads ?? []);
      const hit = downloads.filter((d) => /\.bcbak$/i.test(d.name)).pop();
      if (hit) copyFileSync(hit.path, WEBBAK);
      ok('E2 网页版导出下到 .bcbak', Boolean(hit), hit ? hit.path : JSON.stringify(downloads));
      ok('E3 网页版备份里带会话标签数', webSessionTabs >= 1, String(webSessionTabs));
      await app.close();
    }
    if (existsSync(WEBBAK)) {
      const names = zipEntriesMeta(readFileSync(WEBBAK)).map((m) => m.name);
      ok('E4 网页版备份带素材（assets/）', names.some((n) => n.startsWith('assets/')), names.join(','));
      const dirE = join(BASE, 'e');
      rmSync(dirE, { recursive: true, force: true });
      const app = await launchDesk(dirE, { BC_AUTO_BACKUP_OPEN: WEBBAK });
      const win = await app.firstWindow();
      await ensureEditor(win);
      await win.waitForSelector('.toolbar', { timeout: 20000 });
      await sleep(800);
      const insp = await win.evaluate(() => window.bc.backupInspect());
      const imp = await win.evaluate((t) => window.bc.backupImport({ token: t, mode: 'overwrite' }), insp.token);
      ok('E5 桌面端导入网页版备份', imp.ok === true, JSON.stringify(imp.imported));
      const files = readdirSync(join(dirE, 'projects')).filter((f) => f.endsWith('.bcproj'));
      const inner = files.length ? zipEntriesMeta(readFileSync(join(dirE, 'projects', files[0]))).map((m) => m.name) : [];
      ok('E6 落盘的 .bcproj 里带着 assets/（不是空壳）',
        inner.some((n) => n.startsWith('assets/')), inner.join(','));
      const res = await win.evaluate(async (p) => {
        const r = await window.bc.openProjectFile(p);
        const kids = r?.project?.scene?.root?.children ?? [];
        const out = [];
        for (const k of kids) {
          const ref = String(k.attrs?.src || '');
          const w = await new Promise((res2) => {
            const i = new Image();
            i.onload = () => res2(i.naturalWidth);
            i.onerror = () => res2(0);
            i.src = ref;
          });
          out.push(w);
        }
        return { ok: r.ok, widths: out };
      }, join(dirE, 'projects', files[0] || ''));
      ok('E7 桌面端打开网页版工程，图片能画出来',
        res.ok === true && res.widths.length > 0 && res.widths.every((w) => w > 0), JSON.stringify(res));
      ok('E8 网页版会话搬过来也能恢复标签', Number(imp.sessionTabs) >= 1, String(imp.sessionTabs));
      await app.close();
    }
  }

  // ── F：桌面 .bcbak → 网页版导入（会话写回 IndexedDB）──────────────────
  if (existsSync(SINGLE)) {
    const { app, page } = await launchWeb();
    await page.evaluate(() => window.bc.kvDel ? null : null);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-backup-import')));
    await sleep(500);
    const chooserP = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
    const clickP = page.click('.backup-inspect-btn').catch(() => null);
    const chooser = await chooserP;
    if (chooser) await chooser.setFiles(PKG);
    await clickP;
    await sleep(1200);
    const hasPlan = await page.evaluate(() => Boolean(document.querySelector('.backup-plan')));
    ok('F1 网页版能读出桌面备份的清单', hasPlan);
    if (hasPlan) {
      await page.evaluate(() => document.querySelector('.backup-import-btn')?.click());
      await sleep(600);
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('.bc-confirm-btn')].find((b) => (b.textContent || '').includes('开始导入'));
        btn?.click();
      });
      await sleep(2500);
      const sess = await page.evaluate(() => window.bc.getSession());
      const tabs = Array.isArray(sess?.tabs) ? sess.tabs : [];
      ok('F2 桌面会话在网页端也恢复出来了（session 键里有标签）', tabs.length >= 2,
        JSON.stringify(tabs.map((t) => t.name)));
      ok('F3 恢复出来的标签带场景（能直接渲染）',
        tabs.length > 0 && tabs.every((t) => t.scene && t.scene.root), JSON.stringify(tabs.map((t) => Boolean(t.scene?.root))));
      const uiCount = await page.evaluate(() => document.querySelectorAll('.tab-item').length);
      ok('F4 网页端界面里立刻出现这些标签', uiCount >= 2, String(uiCount));
    }
    await app.close();
  }

  console.log(`\n===== 可迁移性探针：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });
