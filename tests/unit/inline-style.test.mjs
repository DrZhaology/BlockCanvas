// HTML 逆向导入 · 行内 style 解析纯逻辑单测（秒级，不启动 Electron）
//
// 守住的线（用户反馈："导入的网页没有一个是有样式属性的，一个都没有"）：
//   ① 原 style 属性解析进元素自己的 style（camelCase），面板的「CSS 样式属性」才看得到；
//   ② padding / margin / border-radius / border 等简写按面板口径展开成长写字段；
//   ③ !important / 复杂 background / font 简写 / 椭圆圆角 不硬塞进模型，留在 rest 原样输出；
//   ④ url(data:…;base64,…) 里的分号不能把声明拆坏；
//   ⑤ 重复声明后者覆盖前者。
//
//   node tests/unit/inline-style.test.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');

const M = await import(pathToFileURL(resolve(ROOT, 'src/shared/inlineStyle.ts')).href);
const { parseInlineStyleToScene, splitCssDeclarations, camelizeCssProp, parseBorderShorthand } = M;

let pass = 0;
const fails = [];
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fails.push(name); console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};
const J = (v) => JSON.stringify(v);
const P = (raw) => parseInlineStyleToScene(raw);

console.log('\n── ① 基础声明：解析进 style ──');
{
  const a = P('letter-spacing: 2px; color: rgb(10, 20, 30); font-weight: 700');
  ok('三个常见声明都进 style', a.style.letterSpacing === '2px' && a.style.color === 'rgb(10, 20, 30)' && a.style.fontWeight === '700', J(a));
  ok('没有剩余 rawStyle', a.rest === '', J(a.rest));
  const b = P('background-color: #fff; display:flex;align-items: center; /*x*/');
  ok('冒号后无空格 / 多属性连写 / 注释被忽略/保留不影响', b.style.backgroundColor === '#fff' && b.style.display === 'flex' && b.style.alignItems === 'center', J(b));
  const c = P('color: red; color: blue');
  ok('重复声明后者覆盖前者', c.style.color === 'blue', J(c));
  ok('camelizeCssProp：普通 kebab', camelizeCssProp('background-color') === 'backgroundColor');
  ok('camelizeCssProp：-webkit- 前缀', camelizeCssProp('-webkit-text-fill-color') === 'WebkitTextFillColor', camelizeCssProp('-webkit-text-fill-color'));
  ok('camelizeCssProp：--变量 原样', camelizeCssProp('--brand-color') === '--brand-color');
}

console.log('\n── ② 简写按面板口径展开 ──');
{
  const p = P('padding: 10px 20px');
  ok('padding 两值 → 上下 10 / 左右 20', p.style.paddingTop === '10px' && p.style.paddingRight === '20px' && p.style.paddingBottom === '10px' && p.style.paddingLeft === '20px', J(p.style));
  const m = P('margin: 1px 2px 3px');
  ok('margin 三值 → 上1 右2 下3 左2', m.style.marginTop === '1px' && m.style.marginRight === '2px' && m.style.marginBottom === '3px' && m.style.marginLeft === '2px', J(m.style));
  const m4 = P('margin: 0 auto 12px .5em');
  ok('margin 四值', m4.style.marginTop === '0' && m4.style.marginRight === 'auto' && m4.style.marginBottom === '12px' && m4.style.marginLeft === '.5em', J(m4.style));
  const r = P('border-radius: 8px 4px');
  ok('border-radius 两值 → 四角', r.style.borderTopLeftRadius === '8px' && r.style.borderTopRightRadius === '4px' && r.style.borderBottomRightRadius === '8px' && r.style.borderBottomLeftRadius === '4px', J(r.style));
  const re = P('border-radius: 50% / 10%');
  ok('椭圆圆角 → 不硬解析，留 rest', re.rest.includes('border-radius: 50% / 10%') && !re.style.borderTopLeftRadius, J(re));
  const b = P('border: 1px solid rgb(226, 232, 240)');
  ok('border 简写 → 四边 width/style + borderStyle/borderColor', b.style.borderTopWidth === '1px' && b.style.borderLeftWidth === '1px' && b.style.borderStyle === 'solid' && b.style.borderColor === 'rgb(226, 232, 240)' && b.rest === '', J(b));
  const bt = P('border-top: 2px dashed red');
  ok('border-top → 单边字段', bt.style.borderTopWidth === '2px' && bt.style.borderTopStyle === 'dashed' && bt.style.borderTopColor === 'red' && !bt.style.borderRightWidth, J(bt.style));
  ok('parseBorderShorthand：token 顺序无关', J(parseBorderShorthand('solid red 1px')) === J({ style: 'solid', width: '1px', color: 'red' }), J(parseBorderShorthand('solid red 1px')));
  const bg = P('background: #fff');
  ok('background 纯色 → backgroundColor', bg.style.backgroundColor === '#fff' && bg.rest === '', J(bg));
  const bgi = P('background: url("/x.png") no-repeat center');
  ok('background 带图 → 留 rest', bgi.rest.includes('background: url("/x.png") no-repeat center') && !bgi.style.backgroundColor, J(bgi));
}

console.log('\n── ③ 模型表达不了的声明留在 rest（原样输出）──');
{
  const imp = P('color: red !important; letter-spacing: 1px');
  ok('!important 声明进 rest，普通声明进 style', imp.style.color === undefined && imp.style.letterSpacing === '1px' && /color: red\s*!important/.test(imp.rest), J(imp));
  const font = P('font: 700 16px/1.5 Arial, sans-serif');
  ok('font 简写进 rest', font.rest.includes('font: 700 16px/1.5 Arial, sans-serif') && !font.style.font, J(font));
  const unk = P('--brand: #123; weird-prop: 1; color: blue');
  ok('自定义属性 / 未知属性保留在 style（导出时原样写回）', unk.style['--brand'] === '#123' && unk.style.weirdProp === '1' && unk.style.color === 'blue', J(unk));
  const bad = P('color: red; not-a-declaration; background-image: url("a;b.png")');
  ok('无冒号的碎片进 rest；url 里的分号不拆声明', bad.style.color === 'red' && bad.style.backgroundImage === 'url("a;b.png")' && bad.rest.includes('not-a-declaration'), J(bad));
  const dataUrl = P('background-image: url("bc-img://asset/x.png"); color: red');
  ok('bc-img url 不被分号拆坏', dataUrl.style.backgroundImage === 'url("bc-img://asset/x.png")' && dataUrl.style.color === 'red', J(dataUrl));
}

console.log('\n── ④ 拆声明/拆 token 的边界 ──');
{
  ok('括号内分号不拆', splitCssDeclarations('a: url("x;y"); b: 2').length === 2, J(splitCssDeclarations('a: url("x;y"); b: 2')));
  ok('引号内分号不拆', splitCssDeclarations("content: 'a;b'; c: 1").length === 2);
  ok('末尾无分号也收进来', splitCssDeclarations('a: 1; b: 2').length === 2);
  const empty = P('');
  ok('空串 → 空 style / 空 rest', Object.keys(empty.style).length === 0 && empty.rest === '');
  const ws = P('   ');
  ok('纯空白 → 空', Object.keys(ws.style).length === 0 && ws.rest === '');
}

console.log(`\n===== 行内 style 解析单测：${pass}/${pass + fails.length} 通过 =====`);
if (fails.length) { console.log('失败：' + fails.join('、')); process.exit(1); }
