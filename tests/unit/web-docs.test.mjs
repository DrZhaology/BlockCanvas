// 网页版文档的在线来源（jsDelivr / GitHub）单测 —— 秒级，不联网
//
// 为什么值得单独测：这段逻辑的**全部价值在失败路径上**（断网、404、超时都要退回内置版），
// 而失败路径在真机上很难复现（要拔网线）。所以这里用桩 fetch 把三条路径钉死：
//   ① 正常拉到 → 返回正文，且**只请求一次**（第二次走缓存）；
//   ② main 分支 404 → 自动换 alpha 再试；
//   ③ 全挂 / 正文过短 → 返回 {}，调用方保持产物里内联的那份（不白屏）。
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const WD = await import(pathToFileURL(resolve(ROOT, 'src/renderer/lib/webDocs.ts')).href);

let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fails.push(name); console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

const DOCS = [
  { key: 'intro', fileName: 'README.md' },
  { key: 'manual', fileName: 'docs/使用手册.md' }
];
const BODY = (label) => `# ${label}\n\n这是一段足够长的正文，用来模拟真实文档。\n\n## 小节\n内容内容内容。`;

/** 桩 fetch：calls 记录请求过的 URL；table 决定每个 URL 的命运 */
function stubFetch(table) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const hit = table(String(url));
    if (hit === '404') return { ok: false, status: 404, text: async () => '' };
    if (hit === 'throw') throw new Error('network down');
    return { ok: true, status: 200, text: async () => hit };
  };
  return calls;
}

console.log('\n── ① 正常拉到 → 返回正文并缓存（只请求一次） ──');
{
  WD.clearDocCache();
  const calls = stubFetch((u) => (u.includes('README.md') ? BODY('项目介绍') : BODY('使用手册')));
  const got = await WD.fetchDocsFromCdn(DOCS);
  ok('两份都拿到了', got.intro?.includes('项目介绍') && got.manual?.includes('使用手册'), JSON.stringify(Object.keys(got)));
  ok('走的是 jsDelivr + main 分支的 gh 镜像',
    calls.every((u) => u.startsWith('https://cdn.jsdelivr.net/gh/DrZhaology/BlockCanvas@main/')), calls[0]);
  const before = calls.length;
  await WD.fetchDocsFromCdn(DOCS);
  ok('第二次不再发请求（内存缓存）', calls.length === before, `${before} → ${calls.length}`);
}

console.log('\n── ② main 分支 404 → 自动换 alpha ──');
{
  WD.clearDocCache();
  const calls = stubFetch((u) => (u.includes('@main/') ? '404' : BODY('alpha 版')));
  const got = await WD.fetchDocsFromCdn([DOCS[0]]);
  ok('alpha 分支的正文被拿回来', got.intro?.includes('alpha 版'), String(got.intro || '').slice(0, 20));
  ok('确实先试过 main', calls[0].includes('@main/'), calls[0]);
  ok('失败后换到 alpha', calls[1] && calls[1].includes('@alpha/'), calls[1]);
}

console.log('\n── ③ 全挂 / 正文过短 → 返回空（调用方保持内置版） ──');
{
  WD.clearDocCache();
  stubFetch(() => 'throw');
  const got = await WD.fetchDocsFromCdn(DOCS);
  ok('断网时一份都拿不到（不会抛异常）', Object.keys(got).length === 0, JSON.stringify(got));

  WD.clearDocCache();
  stubFetch(() => 'too short');
  const got2 = await WD.fetchDocsFromCdn(DOCS);
  ok('正文短得像错误页时也当失败', Object.keys(got2).length === 0, JSON.stringify(got2));
}

console.log('\n── ④ 失败结果也缓存（不会每次进手册都重试两遍） ──');
{
  WD.clearDocCache();
  const calls = stubFetch(() => '404');
  await WD.fetchDocsFromCdn([DOCS[0]]);
  const n = calls.length;
  await WD.fetchDocsFromCdn([DOCS[0]]);
  ok('第二次直接返回 null（不再发请求）', calls.length === n, `${n} → ${calls.length}`);
}

console.log(`\n===== ${pass}/${pass + fails.length} 通过 =====`);
if (fails.length) {
  for (const f of fails) console.log(' - ' + f);
  process.exitCode = 1;
}