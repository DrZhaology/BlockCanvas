// HTML 逆向导入 · URL 解析纯逻辑单测（秒级，不启动 Electron）
//
// 守住的线（用户 2026-12-27 反馈：导入页面找不到 CSS/JS，相对路径像被当成绝对路径）：
//   ① 本地导入的根相对引用 `/assets/index.css` 必须落到 HTML 所在目录（siteRoot）下，不能落到磁盘根；
//   ② 主进程 pathToFileURL() 已编码的 baseUrl 不能再 encode 一次（空格 → %2520）；
//   ③ 相对引用仍按 CSS 文件 / 模块文件 / <base href> 各自的 base 解析；
//   ④ <base href="/"> 在本地导入里 = HTML 所在目录；协议相对 //cdn 默认 https；
//   ⑤ 中文、空格、#、? 等特殊字符路径都要正确编码。
//
//   node tests/unit/html-import-url.test.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

const U = await import(pathToFileURL(resolve(ROOT, 'src/shared/htmlImportUrl.ts')).href);
const { pathToFileUrlLoose, normalizeImportBaseUrl, siteRootOf, resolveImportRef } = U;

let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fails.push(name); console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};
const J = (v) => JSON.stringify(v);

const WIN = 'E:/我的 网站/dist/index.html';
const WIN_URL = pathToFileURL(WIN).href; // file:///E:/%E6%88%91%E7%9A%84%20%E7%BD%91%E7%AB%99/dist/index.html
const ROOT_URL = pathToFileURL('E:/我的 网站/dist/').href;

console.log('\n── ① normalizeImportBaseUrl：不二次编码、缺 baseUrl 才自己拼 ──');
{
  ok('主进程 pathToFileURL 结果原样保留（%20 不变成 %2520）',
    normalizeImportBaseUrl({ baseUrl: WIN_URL }) === WIN_URL, normalizeImportBaseUrl({ baseUrl: WIN_URL }));
  ok('已编码 baseUrl 不含 %2520', !normalizeImportBaseUrl({ baseUrl: WIN_URL }).includes('%2520'));
  const fromPath = normalizeImportBaseUrl({ path: 'E:\\我的 网站\\dist\\index.html' });
  ok('只有 path 时自己拼 file:// 并逐段编码，结果与 pathToFileURL 一致', fromPath === WIN_URL, fromPath);
  ok('path 里的 # 被编码成 %23（不会被当成 fragment）', pathToFileUrlLoose('E:\\a#b\\index.html') === 'file:///E:/a%23b/index.html', pathToFileUrlLoose('E:\\a#b\\index.html'));
  ok('path 里的 ? 被编码成 %3F', pathToFileUrlLoose('E:\\a?b\\index.html') === 'file:///E:/a%3Fb/index.html', pathToFileUrlLoose('E:\\a?b\\index.html'));
  ok('POSIX 路径', pathToFileUrlLoose('/home/my site/index.html') === 'file:///home/my%20site/index.html', pathToFileUrlLoose('/home/my site/index.html'));
  ok('UNC 路径', pathToFileUrlLoose('\\\\server\\share\\a b\\index.html') === 'file://server/share/a%20b/index.html', pathToFileUrlLoose('\\\\server\\share\\a b\\index.html'));
  ok('空输入返回空串', normalizeImportBaseUrl({}) === '');
}

console.log('\n── ② siteRootOf：本地导入 = HTML 所在目录 ──');
{
  ok('文件 URL → 所在目录', siteRootOf(WIN_URL) === ROOT_URL, siteRootOf(WIN_URL));
  ok('目录 URL 保持不变', siteRootOf(ROOT_URL) === ROOT_URL, siteRootOf(ROOT_URL));
  ok('http(s) → 源站根', siteRootOf('https://example.com/app/index.html') === 'https://example.com/', siteRootOf('https://example.com/app/index.html'));
}

console.log('\n── ③ resolveImportRef：根相对 / 相对 / 协议相对 / 远程 ──');
{
  const r = (ref) => resolveImportRef(ref, WIN_URL, ROOT_URL);
  ok('根相对 CSS → HTML 所在目录下 /assets/index-abc.css',
    r('/assets/index-abc.css') === ROOT_URL + 'assets/index-abc.css', r('/assets/index-abc.css'));
  ok('根相对 JS', r('/assets/index-abc.js') === ROOT_URL + 'assets/index-abc.js', r('/assets/index-abc.js'));
  ok('根相对带 query/hash', r('/assets/a.css?v=1#x') === ROOT_URL + 'assets/a.css?v=1#x', r('/assets/a.css?v=1#x'));
  ok('相对 ./assets/x.js', r('./assets/x.js') === ROOT_URL + 'assets/x.js', r('./assets/x.js'));
  ok('相对 assets/x.png', r('assets/x.png') === ROOT_URL + 'assets/x.png', r('assets/x.png'));
  ok('相对 ../img/bg.png', r('../img/bg.png') === pathToFileURL('E:/我的 网站/img/bg.png').href, r('../img/bg.png'));
  ok('JS 模块里的根相对 chunk → siteRoot 下', resolveImportRef('/assets/chunk-1.js', ROOT_URL + 'assets/index.js', ROOT_URL) === ROOT_URL + 'assets/chunk-1.js');
  ok('CSS 文件里的相对字体 → 相对 CSS 文件', resolveImportRef('../fonts/a.woff2', ROOT_URL + 'assets/css/main.css', ROOT_URL) === ROOT_URL + 'assets/fonts/a.woff2');
  ok('CSS 里的根相对背景图 → siteRoot 下', resolveImportRef('/img/bg.png', ROOT_URL + 'assets/css/main.css', ROOT_URL) === ROOT_URL + 'img/bg.png');
  ok('中文 + 空格相对引用被编码', r('图片/封面 1.png') === ROOT_URL + '%E5%9B%BE%E7%89%87/%E5%B0%81%E9%9D%A2%201.png', r('图片/封面 1.png'));
  ok('反斜杠当路径分隔符', r('assets\\x.css') === ROOT_URL + 'assets/x.css', r('assets\\x.css'));
  ok('协议相对 → https', r('//cdn.example.com/a.css') === 'https://cdn.example.com/a.css', r('//cdn.example.com/a.css'));
  ok('https base 的根相对仍走源站根', resolveImportRef('/assets/a.css', 'https://example.com/app/index.html', 'https://example.com/') === 'https://example.com/assets/a.css');
  ok('data: 原样', r('data:image/png;base64,AAAA') === 'data:image/png;base64,AAAA');
  ok('空引用 → 空串', r('') === '');
}

console.log('\n── ④ <base href> 按站点根解析（本地导入）──');
{
  const b = (href) => resolveImportRef(href, WIN_URL, ROOT_URL);
  ok('<base href="/"> → HTML 所在目录', b('/') === ROOT_URL, b('/'));
  ok('<base href="/sub/"> → siteRoot/sub/', b('/sub/') === ROOT_URL + 'sub/', b('/sub/'));
  ok('<base href="./app/"> → 相对文档地址', b('./app/') === ROOT_URL + 'app/', b('./app/'));
  ok('远程 <base href="/"> 仍解到源站根', resolveImportRef('/', 'https://example.com/app/index.html', 'https://example.com/') === 'https://example.com/');
}

console.log(`\n===== HTML 导入 URL 解析单测：${pass}/${pass + fails.length} 通过 =====`);
if (fails.length) { console.log('失败：' + fails.join('、')); process.exit(1); }
