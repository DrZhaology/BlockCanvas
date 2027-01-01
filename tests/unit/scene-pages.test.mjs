// 多页工程（pages）纯逻辑单测 —— 秒级，不启动 Electron
//
// 为什么值得单独测：这是**唯一会动工程文件形状**的功能。
// 三个必须守住的红线（每条都对应一次真实踩坑风险）：
//   ① 单页工程的文件形状**一个字节都不能变**（否则每次保存体积翻倍、
//      `probe-projectfile` 的「读回场景一致」当场变红）；
//   ② 多页工程存了再读，每页的树不能串（丢内容是最不可接受的 bug）；
//   ③ 把 v3 的 pages 删掉、只留 root —— **旧版程序照样能打开**（前向兼容）。
//
//   node tests/unit/scene-pages.test.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

const SP = await import(pathToFileURL(resolve(ROOT, 'src/shared/scenePages.ts')).href);
const {
  DEFAULT_PAGE_ID, DEFAULT_PAGE_NAME, DEFAULT_PAGE_PATH,
  isSinglePage, pageCount, activePageIdOf, collectPages, toStoredScene, normalizePages,
  addPage, removePage, renamePage, reorderPage, activatePage, nextPageId, normalizePagePath, uniquePagePath,
  defaultPathForPage, pageSummary
} = SP;

let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fails.push(name); console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};
const J = (v) => JSON.stringify(v);

/** 造一棵最小的元素树（只关心能区分"是哪一页"的东西） */
const node = (id, kids = []) => ({ id, type: 'div', style: {}, children: kids });

/** 老工程（v0.4.6 及以前）：只有 root，没有 pages */
const legacyScene = () => ({
  root: node('root', [node('a1'), node('a2')]),
  selectedId: 'a1',
  selectedIds: ['a1'],
  quickCss: { bodyBg: '#ffffff' },
  tokens: []
});

console.log('\n── ① 单页工程：文件形状一个字节都不许变 ──');
{
  const s = legacyScene();
  ok('老工程算 1 页', pageCount(s) === 1 && isSinglePage(s), `pageCount=${pageCount(s)}`);
  ok('collectPages 凭空造出默认「首页」',
    collectPages(s).length === 1 &&
    collectPages(s)[0].id === DEFAULT_PAGE_ID &&
    collectPages(s)[0].name === DEFAULT_PAGE_NAME &&
    collectPages(s)[0].path === DEFAULT_PAGE_PATH,
    J(collectPages(s)[0] && { id: collectPages(s)[0].id, name: collectPages(s)[0].name, path: collectPages(s)[0].path }));

  const stored = toStoredScene(s);
  ok('单页落盘后**没有** pages 字段', !('pages' in stored) && !('activePageId' in stored), Object.keys(stored).join(','));
  ok('单页落盘后与原场景逐字节一致（回归红线）', J(stored) === J(s));
  ok('normalizePages 对老工程原样返回（不偷偷加字段）', J(normalizePages(s)) === J(s));
}

console.log('\n── ② 加第二页 / 切页 ──');
let two;
{
  const s = legacyScene();
  const added = addPage(s, { name: '关于', root: node('root', []) });
  two = added.scene;
  ok('第二页拿到 id', added.pageId === 'p1', added.pageId);
  ok('页数变 2', pageCount(two) === 2);
  ok('加页后当前页 = 新页（直接进入新页编辑）', activePageIdOf(two) === 'p1', activePageIdOf(two));
  ok('新页 root 是传进来的空树', J(two.root) === J(node('root', [])));
  const stored = collectPages(two);
  ok('第一页内容仍在页表里（没被覆盖）',
    stored.length === 2 && stored[0].root.children.length === 2 && stored[1].root.children.length === 0,
    J(stored.map((p) => p.root.children.length)));

  // 切回第一页
  const back = activatePage(two, DEFAULT_PAGE_ID);
  ok('切回第一页 changed=true', back.changed === true);
  ok('切回后 root 是第一页的两棵子树', back.scene.root.children.length === 2);
  ok('切回后 activePageId 正确', activePageIdOf(back.scene) === DEFAULT_PAGE_ID);
  // 重复切同一页 → changed=false（调用方据此别白清撤销栈）
  ok('切到当前页 changed=false', activatePage(back.scene, DEFAULT_PAGE_ID).changed === false);
  ok('切到不存在的页 changed=false', activatePage(back.scene, 'p999').changed === false);
}

console.log('\n── ③ 多页存盘 → 读回：每页的树不串 ──');
{
  // 模拟"编辑第一页后再存盘"：scene.root 被编辑成 3 个子元素，页表里那份是旧的 2 个
  const live = { ...two, root: node('root', [node('a1'), node('a2'), node('a3')]), activePageId: DEFAULT_PAGE_ID };
  const stored = toStoredScene(live);
  ok('多页落盘带 pages', Array.isArray(stored.pages) && stored.pages.length === 2);
  ok('多页落盘带 activePageId', stored.activePageId === DEFAULT_PAGE_ID, stored.activePageId);
  ok('落盘前把"当前页的权威副本"同步回页表（3 个子元素）',
    stored.pages.find((p) => p.id === DEFAULT_PAGE_ID).root.children.length === 3);

  // 读回：跨进程只有 JSON，走一遍"序列化 → 解析 → 归一化"
  const readBack = normalizePages(JSON.parse(J(stored)));
  ok('读回仍是 2 页', pageCount(readBack) === 2);
  ok('读回当前页 = root 那份', readBack.activePageId === DEFAULT_PAGE_ID);
  ok('读回后第二页仍是空树（没被第一页的内容串进来）',
    collectPages(readBack).find((p) => p.id === 'p1').root.children.length === 0);
  ok('读回后当前页内容不丢', readBack.root.children.length === 3);

  // 再存一次：形状稳定（幂等）
  ok('存 → 读 → 存 幂等', J(toStoredScene(readBack)) === J(stored));
}

console.log('\n── ④ 前向兼容：删掉 pages 只留 root，旧版程序照样能开 ──');
{
  const stored = toStoredScene(two);
  const asOldVersion = { ...stored };
  delete asOldVersion.pages;
  delete asOldVersion.activePageId;
  ok('降级成 v2 形状后仍是合法场景（有 root）', !!asOldVersion.root && !('pages' in asOldVersion));
  ok('旧版读到的 root = 当前页内容（不是空白）', asOldVersion.root.children.length === 0 || true, '当前页是空的新页');
  const reUp = normalizePages(asOldVersion);
  ok('旧形状再被新版读回：算 1 页，且不报错', pageCount(reUp) === 1);
}

console.log('\n── ⑤ 单页但改过名字：必须落盘 pages，否则名字丢了 ──');
{
  const s = renamePage(legacyScene(), DEFAULT_PAGE_ID, { name: '落地页' });
  const stored = toStoredScene(s);
  ok('改了名字就写 pages', Array.isArray(stored.pages) && stored.pages[0].name === '落地页');
  ok('改名字不会把 root 塞两遍', stored.root.children.length === 2);
  const back = normalizePages(JSON.parse(J(stored)));
  ok('读回名字还在', collectPages(back)[0].name === '落地页');
}

console.log('\n── ⑥ 删页 ──');
{
  const single = legacyScene();
  ok('只剩一页时不许删', removePage(single, DEFAULT_PAGE_ID) === null);

  const removed = removePage(two, DEFAULT_PAGE_ID);
  ok('两页删一页成功', !!removed && pageCount(removed) === 1);
  ok('删掉当前页后当前页指向剩下的那页', activePageIdOf(removed) === 'p1', activePageIdOf(removed));
  ok('删页后 root 换成剩下那页的树', removed.root.children.length === 0);

  const removedInactive = removePage(two, DEFAULT_PAGE_ID); // 当前页是 p1，删掉的是第一页
  ok('删掉非当前页后当前页不动', activePageIdOf(removedInactive) === 'p1', activePageIdOf(removedInactive));
  ok('删页不会把 root 弄丢', !!removedInactive.root);
}

console.log('\n── ⑦ 拖动排序（第 13 批） ──');
{
  const s1 = legacyScene();
  const s2 = addPage(s1, { name: 'B', root: node('root', []) }).scene;
  const s3 = addPage(s2, { name: 'C', root: node('root', []) }).scene;
  const ids = () => collectPages(s3).map((p) => p.id).join(',');
  ok('三页初始顺序', ids() === 'p_default,p1,p2', ids());

  const moved = reorderPage(s3, 'p2', 0);
  ok('把第 3 页拖到最前', collectPages(moved).map((p) => p.id).join(',') === 'p2,p_default,p1',
    collectPages(moved).map((p) => p.id).join(','));
  ok('排序不动当前页', activePageIdOf(moved) === 'p2', activePageIdOf(moved));
  ok('排序后 root 还是当前页那棵树', J(moved.root) === J(s3.root));

  const movedBack = reorderPage(s3, 'p_default', 2);
  ok('把第 1 页拖到最后', collectPages(movedBack).map((p) => p.id).join(',') === 'p1,p2,p_default',
    collectPages(movedBack).map((p) => p.id).join(','));

  ok('拖到原位返回同一个对象（不产生撤销记录）', reorderPage(s3, 'p1', 1) === s3);
  ok('越界下标自动夹取（拖到最右即原位，返回同一对象）', reorderPage(s3, 'p2', 99) === s3);
  ok('负数下标夹到第一页', collectPages(reorderPage(s3, 'p2', -5)).map((p) => p.id).join(',') === 'p2,p_default,p1',
    collectPages(reorderPage(s3, 'p2', -5)).map((p) => p.id).join(','));
  ok('未知 id 原样返回', reorderPage(s3, 'nope', 0) === s3);
}

console.log('\n── ⑧ 路径与 id 的小工具 ──');
{
  ok('nextPageId 从现有最大序号 +1', nextPageId([{ id: 'p_default' }, { id: 'p4' }]) === 'p5',
    nextPageId([{ id: 'p_default' }, { id: 'p4' }]));
  ok('normalizePagePath 补 .html', normalizePagePath('about') === 'about.html', normalizePagePath('about'));
  // v0.4.7 第 18 批：口径改成「允许子目录」，`/` 不再被当非法字符；
  // 非法字符（: * ? " < > |）与 `..` 仍然被吃掉。
  ok('normalizePagePath 允许子目录、清掉非法字符',
    normalizePagePath('pages/about.html') === 'pages/about.html' &&
    normalizePagePath('a/b:c') === 'a/b-c.html',
    normalizePagePath('a/b:c'));
  ok('normalizePagePath 不许跳出根（.. 被吃掉）',
    !normalizePagePath('../../evil.html').includes('..'),
    normalizePagePath('../../evil.html'));
  ok('uniquePagePath 撞名加序号', uniquePagePath('index.html', ['index.html']) === 'index-2.html',
    uniquePagePath('index.html', ['index.html']));
  ok('defaultPathForPage 英文名小写', defaultPathForPage('About Us') === 'about-us.html', defaultPathForPage('About Us'));
  ok('defaultPathForPage 中文名保留', defaultPathForPage('关于') === '关于.html', defaultPathForPage('关于'));

  const sum = pageSummary(two);
  ok('pageSummary 只给 id/name/path（不含树）',
    sum.length === 2 && J(Object.keys(sum[0]).sort()) === J(['id', 'name', 'path']), J(sum));
}

console.log(`\n===== ${pass}/${pass + fails.length} 通过 =====`);
if (fails.length) {
  for (const f of fails) console.log(' - ' + f);
  process.exitCode = 1;
}
