// 网站结构（siteMap）纯逻辑单测 —— 秒级，不启动 Electron
//
// 为什么值得单独测：这一批动的是**导出产物在磁盘上的位置**。
// 三条必须守住的线：
//   ① 相对路径不许跳出导出根（`..` / 绝对路径 / 盘符都要被吃掉）—— 否则会把文件写到用户别处；
//   ② a 标签重写只碰"指向本工程其它页面"的链接，外链/锚点/mailto 一律原样 ——
//      改坏外链是"看起来能点，点进去 404"这种最难查的 bug；
//   ③ 页面进子目录后，跨目录链接必须是 `../xxx.html`（用户原话：相对位置不要错了）。
//
//   node tests/unit/site-map.test.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

const SM = await import(pathToFileURL(resolve(ROOT, 'src/shared/siteMap.ts')).href);
const {
  DEFAULT_SITE, normalizeRelPath, normalizeDirPath, pageExportPath, relLink,
  rewritePageLinks, assetRelPath, buildSiteRows, validateSite
} = SM;

let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fails.push(name); console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};
const J = (v) => JSON.stringify(v);

const page = (id, name, p) => ({ id, name, path: p });

console.log('\n── ① normalizeRelPath：不许跳出导出根 ──');
{
  ok('普通文件名原样', normalizeRelPath('about.html') === 'about.html');
  ok('允许子目录', normalizeRelPath('pages/news/index.html') === 'pages/news/index.html', normalizeRelPath('pages/news/index.html'));
  ok('反斜杠当分隔符', normalizeRelPath('pages\\about.html') === 'pages/about.html');
  ok('.. 被吃掉（不能向上跳级）', !normalizeRelPath('../../evil.html').includes('..'), normalizeRelPath('../../evil.html'));
  ok('绝对路径剥掉开头', normalizeRelPath('/etc/x.html') === 'etc/x.html', normalizeRelPath('/etc/x.html'));
  ok('盘符剥掉', normalizeRelPath('C:/Users/x/a.html') === 'Users/x/a.html', normalizeRelPath('C:/Users/x/a.html'));
  ok('非法字符换成 -', normalizeRelPath('a<b>c?.html') === 'a-b-c-.html', normalizeRelPath('a<b>c?.html'));
  ok('空串走 fallback', normalizeRelPath('') === 'index.html' && normalizeRelPath('  ') === 'index.html');
  ok('ensureHtml 补后缀', normalizeRelPath('about', { ensureHtml: true }) === 'about.html', normalizeRelPath('about', { ensureHtml: true }));
  ok('.htm 统一成 .html', normalizeRelPath('about.htm', { ensureHtml: true }) === 'about.html');
  ok('只由非法段组成时回退（不会返回空串）',
    normalizeRelPath('../..', { ensureHtml: true }) === 'index.html', normalizeRelPath('../..', { ensureHtml: true }));
  ok('目录归一化允许空（= 根）', normalizeDirPath('') === '' && normalizeDirPath('static/media') === 'static/media');
}

console.log('\n── ② pageExportPath：页面路径的真源就是 pages[].path ──');
{
  ok('默认走 index.html', pageExportPath(page('p1', '首页', '')) === 'index.html');
  ok('子目录保留', pageExportPath(page('p2', '关于', 'pages/about.html')) === 'pages/about.html');
  ok('缺后缀自动补', pageExportPath(page('p3', '联系', 'contact')) === 'contact.html');
}

console.log('\n── ③ relLink：跨目录必须 ../ ──');
{
  ok('同目录直接文件名', relLink('about.html', 'contact.html') === 'contact.html', relLink('about.html', 'contact.html'));
  ok('根 → 子目录', relLink('index.html', 'pages/about.html') === 'pages/about.html', relLink('index.html', 'pages/about.html'));
  ok('子目录 → 根', relLink('pages/about.html', 'index.html') === '../index.html', relLink('pages/about.html', 'index.html'));
  ok('子目录 → 另一个子目录', relLink('pages/about.html', 'news/index.html') === '../news/index.html', relLink('pages/about.html', 'news/index.html'));
  ok('深层 → 上层', relLink('a/b/c.html', 'a/d.html') === '../d.html', relLink('a/b/c.html', 'a/d.html'));
  ok('深层 → 根', relLink('a/b/c.html', 'index.html') === '../../index.html', relLink('a/b/c.html', 'index.html'));
}

console.log('\n── ④ rewritePageLinks：只改"指向本工程其它页"的 href ──');
{
  const pages = [page('p1', '首页', 'index.html'), page('p2', '关于', 'pages/about.html'), page('p3', '联系', 'contact.html')];
  const html = [
    '<a href="about.html">关于</a>',                    // 用户手写文件名 → 要算成 pages/about.html
    '<a href="pages/about.html">关于</a>',              // 已经是完整路径 → 原样
    '<a href="./contact.html">联系</a>',                // 带 ./ → 原样（同目录）
    '<a href="https://example.com/about.html">外链</a>', // 外链 → 不碰
    '<a href="#top">锚点</a>',
    '<a href="mailto:a@b.c">邮件</a>',
    '<a href="tel:123">电话</a>',
    '<a href="javascript:void(0)">js</a>',
    '<a href="/abs/path">绝对</a>',
    '<a href="about.html#team">带锚点</a>',
    '<a href="关于">页名</a>',
    '<img src="about.html">'                            // 不是 href，不碰
  ].join('\n');
  const out = rewritePageLinks(html, 'p3', pages); // 当前页 = contact.html（根下）
  ok('文件名 → 目标页的完整相对路径', out.includes('href="pages/about.html">关于'), '');
  ok('已经是完整路径的保持', out.includes('href="pages/about.html">关于</a>\n<a href="pages/about.html">') || out.includes('href="pages/about.html">关于'));
  ok('外链一个字都不改', out.includes('href="https://example.com/about.html"'));
  ok('锚点 / mailto / tel / javascript / 绝对路径保持',
    out.includes('href="#top"') && out.includes('href="mailto:a@b.c"') &&
    out.includes('href="tel:123"') && out.includes('href="javascript:void(0)"') &&
    out.includes('href="/abs/path"'));
  ok('带锚点时锚点保留、路径改成相对',
    out.includes('href="pages/about.html#team"'), out.split('\n').find((l) => l.includes('team')) || '');
  ok('页名也能认', out.includes('href="pages/about.html">页名'), out.split('\n').find((l) => l.includes('页名')) || '');
  ok('img 的 src 不动', out.includes('<img src="about.html">'));
  // 当前页在子目录里时，指向根页必须是 ../
  const out2 = rewritePageLinks('<a href="index.html">首页</a>', 'p2', pages);
  ok('子目录页 → 根页写成 ../index.html', out2.includes('href="../index.html"'), out2);
  // 单页工程：一个都不改（没有"别的页"可指）
  const single = rewritePageLinks('<a href="about.html">x</a>', 'p1', [page('p1', '首页', 'index.html')]);
  ok('单页工程不做任何改写', single === '<a href="about.html">x</a>', single);
}

console.log('\n── ⑤ assetRelPath：素材目录可配置 / 可按类型分 ──');
{
  ok('默认 assets/xxx', assetRelPath(DEFAULT_SITE, 'image', 'a.png') === 'assets/a.png', assetRelPath(DEFAULT_SITE, 'image', 'a.png'));
  ok('自定义子目录', assetRelPath({ ...DEFAULT_SITE, assetDir: 'static/media' }, 'video', 'v.mp4') === 'static/media/v.mp4');
  ok('按类型分 images/videos/audio',
    assetRelPath({ ...DEFAULT_SITE, assetByKind: true }, 'image', 'a.png') === 'assets/images/a.png' &&
    assetRelPath({ ...DEFAULT_SITE, assetByKind: true }, 'video', 'v.mp4') === 'assets/videos/v.mp4' &&
    assetRelPath({ ...DEFAULT_SITE, assetByKind: true }, 'audio', 's.mp3') === 'assets/audio/s.mp3');
  ok('素材目录也受 .. 限制', !assetRelPath({ ...DEFAULT_SITE, assetDir: '../up' }, 'image', 'a.png').includes('..'));
}

console.log('\n── ⑥ buildSiteRows：树形（目录自动补出来、目录排在子项前）──');
{
  const rows = buildSiteRows(
    [page('p1', '首页', 'index.html'), page('p2', '关于', 'pages/about.html'), page('p3', '联系', 'pages/contact.html')],
    [{ name: 'a.png', rel: 'assets/a.png' }]
  );
  const paths = rows.map((r) => `${r.kind}:${r.path}`);
  ok('目录 pages / assets 被补出来',
    paths.includes('dir:pages') && paths.includes('dir:assets'), J(paths));
  ok('页面与素材都在树里',
    paths.includes('page:index.html') && paths.includes('page:pages/about.html') && paths.includes('asset:assets/a.png'));
  ok('层级 depth 正确',
    rows.find((r) => r.path === 'pages/about.html')?.depth === 1 &&
    rows.find((r) => r.path === 'pages')?.depth === 0);
  ok('目录排在自己的子项之前',
    paths.indexOf('dir:pages') < paths.indexOf('page:pages/about.html'), J(paths));
}

console.log('\n── ⑦ validateSite：撞名 / 非法 / 页面进素材目录 ──');
{
  const dup = validateSite([page('p1', 'A', 'index.html'), page('p2', 'B', 'index.html')], [], DEFAULT_SITE);
  ok('两页导出到同一个文件 = error', dup.some((x) => x.level === 'error' && x.msg.includes('同名文件')), J(dup));

  const inAssets = validateSite([page('p1', 'A', 'assets/index.html')], [], DEFAULT_SITE);
  ok('页面放进素材目录 = error', inAssets.some((x) => x.level === 'error' && x.msg.includes('素材目录')), J(inAssets));

  const collide = validateSite(
    [page('p1', 'A', 'media/logo.html')],
    [{ name: 'logo.html', rel: 'media/logo.html' }],
    { ...DEFAULT_SITE, assetDir: 'assets' }
  );
  ok('素材与页面撞名 = error', collide.some((x) => x.level === 'error' && x.msg.includes('撞名')), J(collide));

  const clean = validateSite([page('p1', 'A', 'index.html'), page('p2', 'B', 'pages/about.html')], [{ name: 'a.png', rel: 'assets/a.png' }], DEFAULT_SITE);
  ok('正常结构零问题', clean.length === 0, J(clean));
}

console.log('\n── ⑧ 与 scenePages.normalizePagePath 必须完全一致（防两份实现漂移）──');
{
  // scenePages 那份是"零依赖复刻"（Node 单测不能跨文件 import 无扩展名的模块），
  // 所以用一张对照表把两边锁死：任何一边改了规则，这里立刻红。
  const SP = await import(pathToFileURL(resolve(ROOT, 'src/shared/scenePages.ts')).href);
  const cases = [
    'about.html', 'about', '关于', 'pages/about.html', 'pages\\about.html',
    '../../evil.html', '/abs/x.html', 'C:/dir/a.html', 'a<b>c?.html', '', '  ',
    'news/2024/index.html', 'about.htm', './x/y/z.html'
  ];
  const bad = [];
  for (const c of cases) {
    const mine = normalizeRelPath(String(c).trim(), { ensureHtml: true, fallback: 'index.html' });
    const theirs = SP.normalizePagePath(c);
    if (mine !== theirs) bad.push(`${JSON.stringify(c)}: ${mine} ≠ ${theirs}`);
  }
  ok('两份 normalizePagePath 输出一致', bad.length === 0, bad.join(' | '));
}

console.log(`\n===== 网站结构单测：${pass}/${pass + fails.length} 通过 =====`);
if (fails.length) {
  console.log('失败：' + fails.join(' / '));
  process.exitCode = 1;
}
