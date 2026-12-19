import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 整站备份 .bcbak 探针（v0.4.7 第 7 批）
//
// 覆盖用户拍板的三条 + 一条格式红线：
//   ① 默认导出**不带**历史快照；打开开关后完整写入全部快照；
//   ② 一个 .bcbak = 整个数据区的可迁移子集（工程 + 配置 + 界面偏好），能导入回来；
//   ③ 导入的三种冲突策略真的算出不同结果（覆盖 / 跳过 / 并存改名）；
//   ④ 格式红线：manifest.json 必须是**第一个**条目（只读它就能预览），
//      且不认识的顶层目录要报出来而不是静默丢弃。
//
// 探针没法点原生保存/打开框 → 走主进程的自动化出口（与 BC_AUTO_EXPORT_PATH 同一套约定）：
//   BC_AUTO_BACKUP_PATH  导出直接写到这个路径
//   BC_AUTO_BACKUP_OPEN  导入直接读这个路径
// 所以这里要分三次启动（导出 → 覆盖导入 → 快照导入），每次只给一个固定路径。
import { createRequire } from 'module';
import { resolve, join } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, readFileSync, existsSync, copyFileSync, readdirSync, writeFileSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';
import { zipEntriesMeta, zipReadEntry, zipCreate } from '../../src/main/zip.ts';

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

const DATA_DIR = resolve(tmpdir(), 'bc-backup-probe');
const PROJECTS = join(DATA_DIR, 'projects');
const BACKUPS = join(DATA_DIR, 'backups');
const OUT_PATH = join(DATA_DIR, 'auto-out.bcbak');
const PKG_DEFAULT = join(DATA_DIR, 'pkg-default.bcbak');
const PKG_FULL = join(DATA_DIR, 'pkg-full.bcbak');

/** 造一个能存盘的场景（带一点内容，别是空树） */
function makeScene(label, n = 3) {
  const children = [];
  for (let i = 0; i < n; i += 1) {
    children.push({
      id: `el-${label}-${i}`,
      type: 'div',
      tag: 'div',
      style: { width: '120px', height: '40px', backgroundColor: '#eaf2ff' },
      children: [],
      text: ''
    });
  }
  return {
    root: { id: 'root', type: 'div', tag: 'div', style: {}, children, text: '' },
    tokens: [],
    globalCss: ''
  };
}

function launch(envExtra, extraArgs = []) {
  const env = { ...process.env, BC_DATA_DIR: DATA_DIR, ...envExtra };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    args: ['.', '--disable-gpu', '--disable-software-rasterizer', '--no-sandbox', ...extraArgs],
    cwd: ROOT,
    executablePath: electronPath,
    env
  });
}

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(PROJECTS, { recursive: true });

  // ── 启动 1：造两个工程 + 一份快照，导出「默认」与「含快照」两包 ──────────
  {
    const app = await launch({ BC_AUTO_BACKUP_PATH: OUT_PATH });
    const win = await app.firstWindow();
    const errs = [];
    win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(1000);

    const saved = await win.evaluate(async ([pA, pB, sceneA, sceneB]) => {
      const a = await window.bc.saveProject({ name: '探针工程A', scene: sceneA }, false, pA);
      const b = await window.bc.saveProject({ name: '探针工程B', scene: sceneB }, false, pB);
      return [a, b];
    }, [join(PROJECTS, '探针工程A.bcproj'), join(PROJECTS, '探针工程B.bcproj'), makeScene('A'), makeScene('B', 2)]);
    ok('两个工程都保存成功', saved[0].ok === true && saved[1].ok === true, JSON.stringify(saved));

    // 快照：先给 A 写一份历史快照（会落到 data/backups/<工程>/）
    const snapped = await win.evaluate(([sceneA]) => window.bc.saveBackupSnapshot(sceneA, '探针工程A', false), [makeScene('A')]);
    ok('历史快照写入成功', snapped.ok === true && typeof snapped.timestamp === 'string', JSON.stringify(snapped));

    // ① 默认导出（不带快照）
    const exp1 = await win.evaluate(() => window.bc.backupExportAll({
      includePreferences: true,
      preferences: { 'bc-probe-pref': 'hello-bcbak', 'bc-probe-num': '42' }
    }));
    ok('默认导出成功', exp1.ok === true, JSON.stringify(exp1).slice(0, 160));
    ok('默认导出 2 个工程', exp1.counts && exp1.counts.projects === 2, JSON.stringify(exp1.counts));
    ok('默认导出不带历史快照（用户拍板）', exp1.counts && exp1.counts.snapshots === 0, JSON.stringify(exp1.counts));
    ok('默认导出记下偏好条数', exp1.counts && exp1.counts.preferences === 2, JSON.stringify(exp1.counts));
    ok('落盘文件叫 .bcbak', String(exp1.path).endsWith('.bcbak'), exp1.path);
    if (existsSync(OUT_PATH)) copyFileSync(OUT_PATH, PKG_DEFAULT);

    // ② 打开「包含历史快照」再导一次
    const exp2 = await win.evaluate(() => window.bc.backupExportAll({
      includeSnapshots: true,
      includePreferences: true,
      preferences: { 'bc-probe-pref': 'hello-bcbak', 'bc-probe-num': '42' }
    }));
    ok('含快照导出成功', exp2.ok === true, JSON.stringify(exp2).slice(0, 160));
    ok('含快照时快照数 > 0', exp2.counts && exp2.counts.snapshots > 0, JSON.stringify(exp2.counts));
    // autosave 与 snapshot 是同一份内容（同一次写入的两份）→ 去重后应该只有 1 份
    ok('同一快照只进包一次（autosave 与 snapshot 去重）', exp2.counts && exp2.counts.snapshots === 1, JSON.stringify(exp2.counts));
    ok('含快照的包比默认包大', (exp2.bytes || 0) > (exp1.bytes || 0), `${exp1.bytes} → ${exp2.bytes}`);
    if (existsSync(OUT_PATH)) copyFileSync(OUT_PATH, PKG_FULL);

    ok('导出全程无页面错误', errs.length === 0, errs.slice(0, 2).join(' || '));

    // 设置页里真的有入口（桌面端「存储与自动备份」里的整站备份分组）
    await win.evaluate(() => window.dispatchEvent(new CustomEvent('bc:open-settings')));
    await sleep(900);
    await win.evaluate(() => {
      const nav = [...document.querySelectorAll('.fluent-nav-item')]
        .find((n) => (n.textContent || '').includes('存储与自动备份'));
      nav?.click();
    });
    await sleep(900);
    const ui = await win.evaluate(() => ({
      inSettings: !!document.querySelector('.fluent-settings-page'),
      hasExport: !!document.querySelector('.backup-export-btn'),
      // 第 13 批：导入 UI 搬进全局弹窗，设置页只留一个入口按钮
      hasImportEntry: !!document.querySelector('.backup-import-entry'),
      hasToggle: !!document.querySelector('.backup-snapshot-toggle'),
      toggle: document.querySelector('.backup-snapshot-toggle')?.checked ?? null,
      text: (document.querySelector('.fluent-content')?.textContent || '').replace(/\s+/g, '')
    }));
    ok('设置里有整站备份入口（导出 + 导入弹窗入口）',
      ui.inSettings && ui.hasExport && ui.hasImportEntry, JSON.stringify(ui).slice(0, 120));
    ok('导入不再内联在设置页（设置页里没有「选择备份文件」按钮）',
      await win.evaluate(() => !document.querySelector('.fluent-settings-page .backup-inspect-btn')));

    // 点入口 → 全局弹窗打开，里面才有「选择备份文件」
    await win.evaluate(() => {
      const btn = [...document.querySelectorAll('.backup-import-entry button')][0];
      btn?.click();
    });
    await sleep(600);
    const modal = await win.evaluate(() => {
      const dlg = document.querySelector('.bcbak-dialog');
      return {
        open: Boolean(dlg),
        hasInspect: Boolean(dlg?.querySelector('.backup-inspect-btn')),
        title: (dlg?.querySelector('.bcbak-dialog-title')?.textContent || '').trim(),
        z: dlg ? getComputedStyle(dlg.parentElement).zIndex : ''
      };
    });
    ok('点入口打开全局导入弹窗（里面才是导入流程）',
      modal.open && modal.hasInspect, JSON.stringify(modal));
    ok('弹窗层级高于全局遮罩（6100）且低于确认框（9998）',
      Number(modal.z) > 6100 && Number(modal.z) < 9998, modal.z);
    await win.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await sleep(500);
    ok('Esc 能关掉导入弹窗',
      await win.evaluate(() => !document.querySelector('.bcbak-dialog') || document.querySelector('.bcbak-dialog')?.getAttribute('data-state') === 'closing'));
    ok('设置里的备份开关默认关闭', ui.hasToggle && ui.toggle === false, String(ui.toggle));
    ok('设置里写明是 .bcbak 且与网页版通用',
      ui.text.includes('.bcbak') && ui.text.includes('互相都能导入'), ui.text.slice(0, 80));

    await app.close();
  }

  // ── 离线检查包结构：manifest 必须是第一个条目，且内容自洽 ────────────────
  {
    ok('默认包已落盘', existsSync(PKG_DEFAULT));
    ok('含快照包已落盘', existsSync(PKG_FULL));
    const buf = readFileSync(PKG_DEFAULT);
    const metas = zipEntriesMeta(buf);
    ok('manifest.json 是第一个条目', metas.length > 0 && metas[0].name === 'manifest.json', metas.slice(0, 3).map((m) => m.name).join(','));
    const names = metas.map((m) => m.name);
    ok('包里有 projects/ 下两个工程', names.filter((n) => n.startsWith('projects/')).length === 2, names.filter((n) => n.startsWith('projects/')).join(','));
    ok('包里工程是 .bcproj（桌面端原样拷贝）', names.some((n) => n.startsWith('projects/') && n.endsWith('.bcproj')), names.filter((n) => n.startsWith('projects/')).join(','));
    ok('包里有应用配置', names.includes('config/app.json'), names.join(','));
    ok('包里有界面偏好', names.includes('config/preferences.json'));
    ok('默认包没有 snapshots/', !names.some((n) => n.startsWith('snapshots/')), names.filter((n) => n.startsWith('snapshots/')).join(','));

    /**
     * 会话（v0.4.7 第 13 批）：备份要带上"当时开着哪些标签"，
     * 否则导回来工程都在、标签一个不剩（用户报过的原话）。
     */
    ok('包里带会话索引 session.json（打开着的标签）', names.includes('session.json'), names.join(','));
    const sessIdx = JSON.parse(zipReadEntry(buf, 'session.json').toString('utf8'));
    ok('会话索引里有标签（至少 1 个）', Array.isArray(sessIdx.tabs) && sessIdx.tabs.length >= 1,
      JSON.stringify(sessIdx.tabs?.map((t) => t.name)));
    ok('会话索引是轻量格式（不在索引里塞整棵场景）',
      Array.isArray(sessIdx.tabs) && sessIdx.tabs.every((t) => !('scene' in t)),
      JSON.stringify(Object.keys(sessIdx.tabs?.[0] ?? {})));

    const man = JSON.parse(zipReadEntry(buf, 'manifest.json').toString('utf8'));
    ok('清单 format 正确', man.format === 'BlockCanvas-Backup', man.format);
    ok('清单 schemaVersion = 1', man.schemaVersion === 1, String(man.schemaVersion));
    ok('清单标记来源为桌面端', man.createdBy && man.createdBy.host === 'electron', JSON.stringify(man.createdBy));
    ok('清单里工程带显示名与文件名', man.projects.every((p) => p.name && p.fileName), JSON.stringify(man.projects).slice(0, 120));
    ok('清单声明不含快照', man.options && man.options.includeSnapshots === false, JSON.stringify(man.options));
    ok('清单 notes 写明不含快照', typeof man.notes === 'string' && man.notes.includes('不含历史快照'), man.notes);
    ok('清单里有会话节（sessions）', Boolean(man.sessions) && Array.isArray(man.sessions.drafts),
      JSON.stringify(man.sessions && { tabs: man.sessions.tabs, drafts: man.sessions.drafts.length }));
    ok('清单 counts 里统计了会话标签数', Number(man.counts?.sessionTabs) >= 1, String(man.counts?.sessionTabs));

    const prefs = JSON.parse(zipReadEntry(buf, 'config/preferences.json').toString('utf8'));
    ok('偏好文件里带着我们写进去的键', prefs['bc-probe-pref'] === 'hello-bcbak', JSON.stringify(prefs));

    const fullNames = zipEntriesMeta(readFileSync(PKG_FULL)).map((m) => m.name);
    ok('含快照包里真的有 snapshots/', fullNames.some((n) => n.startsWith('snapshots/')), fullNames.filter((n) => n.startsWith('snapshots/')).join(','));
    ok('快照按工程分目录', fullNames.some((n) => n.startsWith('snapshots/探针工程A/')), fullNames.filter((n) => n.startsWith('snapshots/')).join(','));
  }

  // ── 启动 2：删掉 A，用默认包「覆盖」导入 ────────────────────────────────
  {
    const aFile = join(PROJECTS, '探针工程A.bcproj');
    // 真的删掉 A，制造"本地缺一个工程 + B 同名"的冲突现场
    rmSync(aFile, { force: true });
    ok('导入前 A 工程确实被删掉了（造冲突）', !existsSync(aFile));
    const before = readdirSync(PROJECTS).filter((f) => f.endsWith('.bcproj'));
    ok('导入前库里只剩 B', before.length === 1 && before[0] === '探针工程B.bcproj', before.join(','));

    const app = await launch({ BC_AUTO_BACKUP_OPEN: PKG_DEFAULT });
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(900);

    const insp = await win.evaluate(() => window.bc.backupInspect());
    ok('读取清单成功', insp.ok === true && Boolean(insp.token), JSON.stringify(insp).slice(0, 160));
    ok('清单里 2 个工程', insp.manifest && insp.manifest.projects.length === 2, JSON.stringify(insp.manifest && insp.manifest.projects.map((p) => p.fileName)));
    ok('能报出与本地同名的工程', Array.isArray(insp.conflicts) && insp.conflicts.length === 1 && insp.conflicts[0] === '探针工程B.bcproj', JSON.stringify(insp.conflicts));
    ok('没有未知目录', Array.isArray(insp.unknownSections) && insp.unknownSections.length === 0, JSON.stringify(insp.unknownSections));

    const imp = await win.evaluate(([token]) => window.bc.backupImport({ token, mode: 'overwrite' }), [insp.token]);
    ok('覆盖导入成功', imp.ok === true, JSON.stringify(imp).slice(0, 200));
    ok('导入 2 个工程', imp.imported && imp.imported.length === 2, JSON.stringify(imp.imported));
    ok('没有失败项', imp.failed && imp.failed.length === 0, JSON.stringify(imp.failed));
    ok('A 工程已恢复到磁盘', existsSync(aFile));
    ok('偏好被原样带回渲染层', imp.preferences && imp.preferences['bc-probe-pref'] === 'hello-bcbak', JSON.stringify(imp.preferences));
    ok('应用配置已合并', imp.appConfig === true, String(imp.appConfig));
    ok('默认包不带快照 → 恢复 0 份', imp.snapshots === 0, String(imp.snapshots));

    // ── 会话：覆盖导入后，data/session.json 应该被恢复成备份里的样子 ────────
    const sessAfter = JSON.parse(readFileSync(join(DATA_DIR, 'session.json'), 'utf8'));
    ok('会话被恢复到 data/session.json', Array.isArray(sessAfter.tabs) && sessAfter.tabs.length >= 1,
      JSON.stringify(sessAfter.tabs?.map((t) => t.name)));
    ok('导入结果里报了恢复的会话标签数', Number(imp.sessionTabs) >= 1, String(imp.sessionTabs));
    ok('恢复的标签 filePath 已重映射到本机工程库（不是导出机的绝对路径）',
      sessAfter.tabs.every((t) => !t.filePath || t.filePath.startsWith(DATA_DIR)),
      JSON.stringify(sessAfter.tabs?.map((t) => t.filePath)));
    ok('恢复的标签指向的文件真的存在',
      sessAfter.tabs.every((t) => !t.filePath || existsSync(t.filePath)),
      JSON.stringify(sessAfter.tabs?.map((t) => t.filePath)));

    // 恢复出来的工程要真的能打开（不只是文件摆在那儿）
    const back = await win.evaluate((p) => window.bc.openProjectFile(p), aFile);
    ok('恢复的工程能被程序打开', back.ok === true && Boolean(back.project?.scene?.root), JSON.stringify(back).slice(0, 120));

    // 再来一次「并存」：同名的应该改叫 (1)
    const insp2 = await win.evaluate(() => window.bc.backupInspect());
    const imp2 = await win.evaluate(([token]) => window.bc.backupImport({ token, mode: 'keep' }), [insp2.token]);
    ok('并存导入成功', imp2.ok === true, JSON.stringify(imp2).slice(0, 160));
    ok('同名工程改名并存', imp2.renamed && imp2.renamed.length === 2, JSON.stringify(imp2.renamed));
    ok('改名结果是「探针工程A (1).bcproj」',
      imp2.renamed && imp2.renamed.some((r) => r.to === '探针工程A (1).bcproj'),
      JSON.stringify(imp2.renamed));
    ok('(1) 副本真的落盘', existsSync(join(PROJECTS, '探针工程A (1).bcproj')));

    await app.close();
  }

  // ── 启动 3：用含快照的包「跳过」导入 → 工程跳过但快照要补回来 ───────────
  {
    for (const f of readdirSync(BACKUPS)) {
      rmSync(join(BACKUPS, f), { recursive: true, force: true });
    }
    const app = await launch({ BC_AUTO_BACKUP_OPEN: PKG_FULL });
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(900);

    const insp = await win.evaluate(() => window.bc.backupInspect());
    ok('含快照包的清单里快照数 > 0', insp.manifest && insp.manifest.snapshots.length > 0, String(insp.manifest && insp.manifest.snapshots.length));
    const imp = await win.evaluate(([token]) => window.bc.backupImport({ token, mode: 'skip' }), [insp.token]);
    ok('跳过策略：工程全部跳过', imp.skipped && imp.skipped.length >= 2, JSON.stringify(imp.skipped));
    ok('跳过策略：没有写入新工程', imp.imported && imp.imported.length === 0, JSON.stringify(imp.imported));
    ok('快照仍被恢复', imp.snapshots > 0, String(imp.snapshots));

    const snapFiles = existsSync(BACKUPS)
      ? readdirSync(BACKUPS, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .flatMap((d) => readdirSync(join(BACKUPS, d.name)).map((f) => d.name + '/' + f))
      : [];
    ok('快照真的落到 data/backups/<工程>/', snapFiles.some((f) => f.startsWith('探针工程A/') && f.endsWith('.bcproj')), snapFiles.join(','));

    await app.close();
  }

  // ── 启动 4：不认识的顶层目录要如实报出（不是静默丢） ───────────────────
  {
    // 造一个"未来版本"的包：塞一个 themes/ 目录进去
    const src = readFileSync(PKG_DEFAULT);
    const metas = zipEntriesMeta(src);
    const entries = metas.map((m) => ({ name: m.name, data: zipReadEntry(src, m.name) }));
    const withUnknown = resolve(DATA_DIR, 'pkg-unknown.bcbak');
    writeFileSync(withUnknown, buildZip([...entries, { name: 'themes/dark.json', data: Buffer.from('{"name":"dark"}') }]));

    const app = await launch({ BC_AUTO_BACKUP_OPEN: withUnknown });
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(900);
    const insp = await win.evaluate(() => window.bc.backupInspect());
    ok('未知顶层目录被报出来', insp.ok === true && JSON.stringify(insp.unknownSections) === JSON.stringify(['themes']), JSON.stringify(insp.unknownSections));
    const imp = await win.evaluate(([token]) => window.bc.backupImport({ token, mode: 'skip' }), [insp.token]);
    ok('带未知目录的包仍能正常导入', imp.ok === true, JSON.stringify(imp).slice(0, 160));
    ok('导入结果里也报未知目录', JSON.stringify(imp.unknownSections) === JSON.stringify(['themes']), JSON.stringify(imp.unknownSections));
    await app.close();
  }

  // ── 启动 5：双击 .bcbak（文件关联）→ 直接开导入弹窗并读出清单 ──────────
  {
    const app = await launch({}, [PKG_DEFAULT]);
    const win = await app.firstWindow();
    await ensureEditor(win);
    await win.waitForSelector('.toolbar', { timeout: 20000 });
    await sleep(1400);
    const assoc = await win.evaluate(() => {
      const dlg = document.querySelector('.bcbak-dialog');
      const plan = document.querySelector('.backup-plan');
      return {
        modal: Boolean(dlg),
        plan: Boolean(plan),
        meta: (plan?.querySelector('.backup-plan-meta')?.textContent || '').replace(/\s+/g, ''),
        hasImportBtn: Boolean(document.querySelector('.backup-import-btn')),
        busy: Boolean(document.querySelector('.backup-inspect-btn')?.disabled)
      };
    });
    ok('命令行带 .bcbak 启动 → 自动弹出导入弹窗（不用再点一次选文件）',
      assoc.modal === true, JSON.stringify(assoc));
    ok('弹窗里已经读好清单（工程数 / 会话标签都在）',
      assoc.plan === true && assoc.meta.includes('2个工程'), assoc.meta);
    ok('清单里能看到会话标签数', assoc.meta.includes('会话标签'), assoc.meta);
    ok('可以直接点「开始导入」', assoc.hasImportBtn === true);
    await app.close();
  }

  console.log(`\n===== ${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

/** 用主进程的 zip 写实现拼一个包（探针里造"未来版本"的备份用） */
function buildZip(entries) {
  return zipCreate(entries);
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });