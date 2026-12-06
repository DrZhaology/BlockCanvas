// 整站备份 .bcbak 的共用逻辑单测 —— 秒级，不启动 Electron
//
// 为什么值得单独测：这份形状是"网页版导出的备份能拖进桌面版恢复"的唯一保证。
// 它一旦改了，两端的导入计划、文件名、清单就会各说各话 —— 而这种错不会崩，
// 只会在用户导入那天悄悄少一个工程。所以每条规则都要有断言守着：
//   ① 清单形状与版本门禁（新版本备份不能硬读）；
//   ② 三种冲突策略真的算出不同的动作；
//   ③ .json（网页端）与 .bcproj（桌面端）都要落到 .bcproj；
//   ④ 偏好的收集口径（只带 bc-*，顺序稳定）；
//   ⑤ 未知目录要报出来，不能静默丢弃。
//
//   node tests/unit/backup.test.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

const BK = await import(pathToFileURL(resolve(ROOT, 'src/shared/backup.ts')).href);
const {
  BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, M_MANIFEST,
  backupFileName, localDateStamp, safeName, uniqueName, timestampToFile, snapshotPath,
  collectPreferences, buildManifest, parseManifest, planImport, countWrites,
  importFileName, unknownSectionsOf, emptyImportResult, formatSize,
  D_PROJECTS, F_APP_CONFIG
} = BK;

let pass = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) pass += 1;
  else fails.push(`${name}${extra === undefined ? '' : ' | 实际: ' + JSON.stringify(extra)}`);
};
const J = (v) => JSON.stringify(v);

// ─────────────────────────────────────────────────────────────
// ① 命名
// ─────────────────────────────────────────────────────────────
ok('默认文件名带日期 + 时刻 + .bcbak（同一天能存多份）',
  backupFileName(new Date(2026, 11, 5, 14, 32)) === 'BlockCanvas-备份-2026-12-05-1432.bcbak',
  backupFileName(new Date(2026, 11, 5, 14, 32)));
ok('日期用本地时间（不是 UTC）', localDateStamp(new Date(2026, 0, 9, 23, 30)) === '2026-01-09', localDateStamp(new Date(2026, 0, 9, 23, 30)));
ok('safeName 剔除 Windows 非法字符', safeName('a/b:c*?"<>|d') === 'a_b_c_d', safeName('a/b:c*?"<>|d'));
ok('safeName 空名有兜底', safeName('') === '未命名工程', safeName(''));
ok('safeName 截到 80 字', safeName('x'.repeat(120)).length === 80, safeName('x'.repeat(120)).length);
ok('uniqueName 不冲突时原样', uniqueName('我的网站', new Set()) === '我的网站');
ok('uniqueName 冲突时加 (1)', uniqueName('我的网站', new Set(['我的网站'])) === '我的网站 (1)');
ok('uniqueName 连续冲突加 (2)', uniqueName('我的网站', new Set(['我的网站', '我的网站 (1)'])) === '我的网站 (2)');
ok('uniqueName 大小写不敏感', uniqueName('Site', new Set(['site'])) === 'Site (1)');
ok('timestampToFile 去掉冒号（Windows 非法）', timestampToFile('2026-12-05T08:30:00.000Z') === '2026-12-05T08-30-00-000Z',
  timestampToFile('2026-12-05T08:30:00.000Z'));
ok('snapshotPath 按工程分目录', snapshotPath('我的网站', '2026-12-05T08:30:00.000Z') === 'snapshots/我的网站/2026-12-05T08-30-00-000Z.json',
  snapshotPath('我的网站', '2026-12-05T08:30:00.000Z'));

// ─────────────────────────────────────────────────────────────
// ② 偏好收集
// ─────────────────────────────────────────────────────────────
{
  const data = { 'bc-b': '2', 'bc-a': '1', 'other': 'x', 'BlockCanvas-x': 'y' };
  const store = {
    get length() { return Object.keys(data).length; },
    key(i) { return Object.keys(data)[i] ?? null; },
    getItem(k) { return k in data ? data[k] : null; }
  };
  const prefs = collectPreferences(store);
  ok('只收集 bc-* 前缀', J(Object.keys(prefs)) === J(['bc-a', 'bc-b']), Object.keys(prefs));
  ok('收集结果按 key 排序（顺序稳定）', J(Object.keys(prefs)) === J(['bc-a', 'bc-b']));
  ok('没有 localStorage 时返回空对象', J(collectPreferences(null)) === '{}');
}

// ─────────────────────────────────────────────────────────────
// ③ 清单：构造 / 解析 / 版本门禁
// ─────────────────────────────────────────────────────────────
const projects = [
  { path: 'projects/宣传页.bcproj', name: '宣传页', fileName: '宣传页.bcproj', container: 'zip', bytes: 300, updatedAt: '2026-12-04T10:00:00.000Z', pageCount: 3 },
  { path: 'projects/首页.bcproj', name: '首页', fileName: '首页.bcproj', container: 'zip', bytes: 100, updatedAt: '2026-12-05T10:00:00.000Z', pageCount: 1 }
];
const snapshots = [{ project: '首页', timestamp: '2026-12-05T09:00:00.000Z', path: 'snapshots/首页/2026-12-05T09-00-00-000Z.json', bytes: 50 }];
const manifest = buildManifest({
  version: '0.4.7', host: 'electron', includeSnapshots: true, includePreferences: true,
  projects, snapshots, assets: [{ path: 'assets/a.png', name: 'a.png', bytes: 7 }],
  preferences: { 'bc-x': '1' }, appConfigIncluded: true,
  now: new Date('2026-12-05T12:00:00.000Z')
});
ok('format 固定', manifest.format === BACKUP_FORMAT, manifest.format);
ok('schemaVersion = 1', manifest.schemaVersion === BACKUP_SCHEMA_VERSION, manifest.schemaVersion);
ok('createdAt 用传入时间', manifest.createdAt === '2026-12-05T12:00:00.000Z', manifest.createdAt);
ok('记录来源宿主', manifest.createdBy.host === 'electron' && manifest.createdBy.version === '0.4.7');
ok('counts 分别统计（含会话标签数）',
  J(manifest.counts) === J({ projects: 2, snapshots: 1, assets: 1, preferences: 1, sessionTabs: 0 }),
  manifest.counts);
ok('bytes.projects 累加', manifest.bytes.projects === 400, manifest.bytes.projects);
ok('bytes.total = 工具体积 + 快照 + 素材 + 偏好',
  manifest.bytes.total === 400 + 50 + 7 + new TextEncoder().encode('{"bc-x":"1"}').length, manifest.bytes.total);
ok('工程按路径排序（清单稳定）', manifest.projects[0].name === '首页', manifest.projects[0].name);
ok('含快照时 notes 写明', manifest.notes.includes('含历史快照'), manifest.notes);

{
  const noSnap = buildManifest({
    version: '0.4.7', host: 'web', includeSnapshots: false, includePreferences: false,
    projects: [], snapshots: [], assets: [], preferences: {}, appConfigIncluded: true
  });
  ok('不含快照时 notes 写明', noSnap.notes.includes('不含历史快照'), noSnap.notes);
  ok('空备份也能构造（config-only）', noSnap.counts.projects === 0);
}

{
  const r = parseManifest(JSON.stringify(manifest));
  ok('清单往返可解析', r.ok === true);
  ok('往返后工程数与原名一致', r.ok && r.manifest.projects.length === 2 && r.manifest.projects[1].name === '宣传页');
  ok('往返后快照保留', r.ok && r.manifest.snapshots.length === 1 && r.manifest.snapshots[0].project === '首页');
  ok('往返后来源宿主保留', r.ok && r.manifest.createdBy.host === 'electron');

  const notBackup = parseManifest(JSON.stringify({ format: 'Something-Else', schemaVersion: 1, projects: [] }));
  ok('format 不对要拒绝', notBackup.ok === false && notBackup.error.includes('BlockCanvas'), notBackup);
  const future = parseManifest(JSON.stringify({ ...manifest, schemaVersion: 99 }));
  ok('更新版本的备份要明确拒绝', future.ok === false && future.error.includes('更新版本'), future);
  const noProjects = parseManifest(JSON.stringify({ format: BACKUP_FORMAT, schemaVersion: 1 }));
  ok('缺工程列表要拒绝', noProjects.ok === false, noProjects);
  ok('空清单要拒绝', parseManifest('').ok === false);
  ok('坏 JSON 要拒绝', parseManifest('{oops').ok === false);
  ok('没有清单要拒绝', parseManifest(null).ok === false);

  // 字符串 / Uint8Array 两种入参都要吃
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  ok('Uint8Array 入参也能解析', parseManifest(bytes).ok === true);
}

// ─────────────────────────────────────────────────────────────
// ④ 导入：文件名归一 + 三种冲突策略
// ─────────────────────────────────────────────────────────────
ok('网页端 .json 导入后落到 .bcproj', importFileName({ fileName: '首页.json' }) === '首页.bcproj', importFileName({ fileName: '首页.json' }));
ok('.bcproj 保持不动', importFileName({ fileName: '首页.bcproj' }) === '首页.bcproj');
ok('没有 fileName 时用 name', importFileName({ name: '我的网站' }) === '我的网站.bcproj');

const webEntry = { path: 'projects/首页.json', name: '首页', fileName: '首页.json', container: 'json', bytes: 10 };
const entries = [projects[0], webEntry];

{
  const plan = planImport(['首页.bcproj'], entries, 'overwrite');
  ok('覆盖：两个都写', plan.filter((p) => p.action === 'write').length === 2, plan.map((p) => p.action));
  ok('覆盖：写入的是 .bcproj 名字', plan[1].entry.fileName === '首页.json' && importFileName(plan[1].entry) === '首页.bcproj');
  ok('countWrites 统计要写的条数', countWrites(plan) === 2, countWrites(plan));
}
{
  const plan = planImport(['首页.bcproj'], entries, 'skip');
  ok('跳过：同名那条不算写', plan.filter((p) => p.action === 'skip').length === 1, plan.map((p) => p.action));
  ok('跳过：countWrites = 1', countWrites(plan) === 1, countWrites(plan));
}
{
  const plan = planImport(['首页.bcproj'], entries, 'keep');
  const kept = plan.find((p) => p.action === 'rename');
  ok('并存：同名那条改名', Boolean(kept), plan.map((p) => p.action));
  ok('并存：改名为「首页 (1).bcproj」', kept && kept.targetFileName === '首页 (1).bcproj', kept && kept.targetFileName);
  ok('并存：另一条照常写', plan.filter((p) => p.action === 'write').length === 1, plan.map((p) => p.action));
}
{
  const two = [
    { path: 'projects/同名.json', name: '同名', fileName: '同名.json', container: 'json', bytes: 1 },
    { path: 'projects/同名2.json', name: '同名', fileName: '同名.json', container: 'json', bytes: 1 }
  ];
  const plan = planImport(['同名.bcproj'], two, 'keep');
  const targets = plan.map((p) => p.targetFileName || importFileName(p.entry));
  ok('并存：同一包里两条同名也要各占一个名字', J(targets) === J(['同名 (1).bcproj', '同名 (2).bcproj']), targets);
  const plan2 = planImport([], two, 'overwrite');
  const targets2 = plan2.map((p) => importFileName(p.entry));
  ok('没有冲突时不会改名', J(targets2) === J(['同名.bcproj', '同名.bcproj']), targets2);
}

// ─────────────────────────────────────────────────────────────
// ⑤ 其它小工具
// ─────────────────────────────────────────────────────────────
ok('unknownSectionsOf 只报不认识的顶层目录',
  J(unknownSectionsOf([M_MANIFEST, 'projects/a.bcproj', 'config/app.json', 'themes/x.json', 'extensions/y.js'])) === J(['extensions', 'themes']),
  unknownSectionsOf([M_MANIFEST, 'projects/a.bcproj', 'config/app.json', 'themes/x.json', 'extensions/y.js']));
ok('已知条目不算未知', unknownSectionsOf([M_MANIFEST, 'projects/a.bcproj', 'snapshots/x/y.json', 'assets/a.png']).length === 0);
ok('formatSize 走 1024 进制', formatSize(1024) === '1.0 KB' && formatSize(1024 * 1024) === '1.0 MB', [formatSize(1024), formatSize(1024 * 1024)]);
ok('formatSize 小体积用 B', formatSize(999) === '999 B', formatSize(999));
{
  const r = emptyImportResult();
  ok('空导入结果形状固定（两端返回同一形状）',
    r.ok === true && Array.isArray(r.imported) && Array.isArray(r.failed) && typeof r.preferences === 'object'
    && r.snapshots === 0 && r.assets === 0, r);
  ok('工程目录常量以斜杠结尾（拼路径不用再补）', D_PROJECTS === 'projects/' && F_APP_CONFIG === 'config/app.json');
}

console.log(`\n===== ${pass}/${pass + fails.length} 通过 =====`);
if (fails.length) {
  for (const f of fails) console.log(' - ' + f);
  process.exitCode = 1;
}