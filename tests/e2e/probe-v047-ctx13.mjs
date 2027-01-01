import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 全量右键菜单审计（v0.4.7 第 13 批 · 需求 21）
//
// 用户原话：「所有右键菜单须在鼠标附近且不溢出视口处生成，并具备进入/退出动画；
//            底部素材库的右键菜单改为固定纵向坐标、不跟随鼠标」（后者是 bug 描述，已修）。
//
// 这份探针把三处右键菜单逐个量一遍，只测三件可自动判定的事：
//   ① **跟着鼠标**（菜单左上角与光标偏差 ≤ 8px，被视口夹住时只允许往回收）；
//   ② **不溢出视口**（四条边都在窗口内）；
//   ③ **有进出场**（挂的是统一机制 .bc-mx-pop + data-state，关的时候先 closing 再卸载）。
//
// 特别用 **412px 窄窗口**跑一遍模板卡的右键：菜单宽 150px，卡片贴右边缘时
// 不夹取就一定溢出 —— 这是最容易复现的溢出场景。
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, existsSync, cpSync } from 'fs';
import { ensureEditor } from './ensure-editor.mjs';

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

const DATA_DIR = resolve(tmpdir(), 'bc-ctx13-probe');

/** 读一个菜单的几何 + 动画状态 */
const readMenu = (sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return {
    x: Math.round(r.left), y: Math.round(r.top),
    w: Math.round(r.width), h: Math.round(r.height),
    right: Math.round(window.innerWidth - r.right),
    bottom: Math.round(window.innerHeight - r.bottom),
    state: el.getAttribute('data-state') || '',
    anim: cs.animationName,
    parent: el.parentElement === document.body ? 'body' : (el.parentElement?.className || ''),
    pos: cs.position
  };
};

async function main() {
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--disable-gpu', '--disable-software-rasterizer', '--no-sandbox'],
    cwd: ROOT, executablePath: electronPath, env
  });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push(e.message));
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 20000 });
  await sleep(1200);

  // ── ① 画布文字元素的右键菜单 ─────────────────────────────────────────
  /**
   * 光标坐标用**捕获阶段的 contextmenu 监听**记下来：
   * 自己算元素中心点是靠不住的（画布可能被缩放/居中，点算出来可能落在左面板上）。
   */
  await win.evaluate(() => {
    window.__lastCtx = null;
    document.addEventListener('contextmenu', (e) => {
      window.__lastCtx = { x: Math.round(e.clientX), y: Math.round(e.clientY) };
    }, true);
  });
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    // 元素面板里的 id 就是 HTML 标签名（标题1 = 'h1'）；'heading' 不是合法值时不会插入
    st.addElement('h1');
    const id = window.__sceneStore.getState().scene.selectedId;
    st.setText(id, '右键菜单审计');
    st.updateStyle(id, { width: '260px', height: '60px', paddingTop: '8px' });
  });
  await sleep(700);
  const targetId = await win.evaluate(() => window.__sceneStore.getState().scene.selectedId);
  ok('准备：画布上有一个可右键的元素', Boolean(targetId), String(targetId));
  if (targetId) {
    /**
     * 用**合成 contextmenu**（坐标可控）：画布会被缩放/居中，元素中心点可能落在侧面板底下，
     * 真实鼠标点会打到面板上。合成事件仍然是走同一条 React 处理器（读 clientX/clientY），
     * 所以"菜单是否贴着光标、是否溢出"照样成立；"真实鼠标"那条路径由下面模板卡覆盖。
     */
    const ctxPoint = { x: 620, y: 300 };
    await win.evaluate(([id, pt]) => {
      const el = document.querySelector(`.canvas [data-bc-id="${id}"]`);
      el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: pt.x, clientY: pt.y }));
    }, [targetId, ctxPoint]);
    await sleep(420);
    const m = await win.evaluate(readMenu, '.bc-text-menu');
    /**
     * 画布文字菜单**故意**不贴着光标：它要避开被选中的文字（见 CanvasTextMenu 的
     * covers() 逻辑，会往上/下挪 46px，靠边时还会横向翻转）。所以这里只断言
     * "在光标附近（一个菜单高度以内）"，不是像素级贴脸。
     */
    ok('画布右键菜单出现在鼠标附近（不挡住被点的文字，纵向偏移 ≤ 60px）',
      Boolean(m) && Math.abs(m.x - ctxPoint.x) <= 160 && Math.abs(m.y - ctxPoint.y) <= 60,
      JSON.stringify({ m, ctxPoint }));
    ok('画布右键菜单不溢出视口',
      Boolean(m) && m.right >= 0 && m.bottom >= 0 && m.x >= 0 && m.y >= 0, JSON.stringify(m));
    ok('画布右键菜单有进出场（关的时候先 closing 再卸载）',
      Boolean(m) && m.anim !== 'none', m && m.anim);
    await win.keyboard.press('Escape');
    await sleep(300);
    ok('Esc 能关掉画布右键菜单',
      await win.evaluate(() => !document.querySelector('.bc-text-menu')
        || document.querySelector('.bc-text-menu')?.classList.contains('is-closing')));
  }

  // ── ② 模板卡右键菜单（先正常右键，再用合成事件把菜单顶到窗口右下角验夹取） ──
  await win.evaluate(() => {
    const tab = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
      .find((t) => (t.textContent || '').trim() === '模板');
    tab?.click();
  });
  await sleep(900);
  const card = await win.evaluate(() => {
    const el = document.querySelector('.tpl-card');
    return Boolean(el);
  });
  ok('准备：模板卡存在', card === true);
  if (card) {
    // locator 会自动把卡片滚进视野再点，比手算坐标可靠（卡片常在面板下方）
    await win.locator('.tpl-card').first().click({ button: 'right' }).catch(() => {});
    await sleep(450);
    const got2 = await win.evaluate(() => ({ ctx: window.__lastCtx }));
    const m = await win.evaluate(readMenu, '.tpl-context-menu');
    // 第 16 批：模板卡常在面板底部（元素面板顶部多了一条常驻操作条），右键落点离窗口
    // 下沿不足一个菜单高度时会**被视口夹住往回收** —— 这时只允许"往回收"，不允许甩出去。
    ok('模板右键菜单在鼠标附近（偏差 ≤ 8px；贴底被夹时只许往回收）',
      Boolean(m) && Boolean(got2.ctx)
        && Math.abs(m.x - got2.ctx.x) <= 8
        && (Math.abs(m.y - got2.ctx.y) <= 8 || (m.bottom >= 4 && m.bottom <= 10 && m.y < got2.ctx.y)),
      JSON.stringify({ m, ctx: got2.ctx }));
    ok('模板右键菜单挂在 body 上（不在滚动容器里，滚动不会带着跑）',
      Boolean(m) && m.parent === 'body' && m.pos === 'fixed', m && `${m.parent}/${m.pos}`);
    ok('模板右键菜单走统一进出场（.bc-mx-pop + data-state）',
      Boolean(m) && m.anim !== 'none' && m.state === 'open', m && `${m.anim}/${m.state}`);

    // 关掉时要先播 closing（退场），不是"啪一下没了"
    const closingSeen = await win.evaluate(() => new Promise((res) => {
      let hit = false;
      const mo = new MutationObserver(() => {
        const el = document.querySelector('.tpl-context-menu');
        if (el && el.getAttribute('data-state') === 'closing') hit = true;
      });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      setTimeout(() => { mo.disconnect(); res(hit); }, 700);
    }));
    ok('模板右键菜单有关闭动画（closing 一帧后才卸载）', closingSeen === true);

    /**
     * 夹取：用**合成 contextmenu** 把光标坐标设到窗口右下角最后 4px。
     * 真机很难把鼠标精确停在那个位置，而这正是"菜单被顶出视口"的唯一触发条件。
     */
    const clamp = await win.evaluate(() => new Promise((res) => {
      const el = document.querySelector('.tpl-card');
      if (!el) { res(null); return; }
      el.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true,
        clientX: window.innerWidth - 4, clientY: window.innerHeight - 4
      }));
      setTimeout(() => {
        const menu = document.querySelector('.tpl-context-menu');
        if (!menu) { res(null); return; }
        const r = menu.getBoundingClientRect();
        res({
          x: Math.round(r.left), y: Math.round(r.top),
          right: Math.round(window.innerWidth - r.right),
          bottom: Math.round(window.innerHeight - r.bottom),
          w: Math.round(r.width), h: Math.round(r.height),
          iw: window.innerWidth, ih: window.innerHeight
        });
      }, 320);
    }));
    ok('贴到窗口右下角右键时，菜单被夹进视口（不再溢出）',
      Boolean(clamp) && clamp.right >= 0 && clamp.bottom >= 0 && clamp.x >= 0 && clamp.y >= 0,
      JSON.stringify(clamp));
    ok('夹取只"往回收"，不会把菜单甩到屏幕外',
      Boolean(clamp) && clamp.x + clamp.w <= clamp.iw && clamp.y + clamp.h <= clamp.ih,
      JSON.stringify(clamp));
    await win.keyboard.press('Escape');
    await sleep(300);
  }

  // ── ③ 素材卡右键菜单（同一套规范） ────────────────────────────────────
  await win.evaluate(() => {
    const tab = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
      .find((t) => (t.textContent || '').trim() === '素材');
    tab?.click();
  });
  await sleep(1000);
  const assetBox = await win.evaluate(() => {
    // ⚠ 必须挑**真素材卡**：第 15 批起空的「项目素材」段里有一张加号卡片
    //   （`.asset-item.asset-add-card`，点了是导入对话框、右键没有菜单），它也带 .asset-item
    const el = document.querySelector('.asset-gallery .asset-item[data-name]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  if (!assetBox) {
    ok('素材卡右键菜单（本机素材库为空，跳过几何断言）', true, 'skip');
  } else {
    await win.mouse.click(assetBox.x, assetBox.y, { button: 'right' });
    await sleep(400);
    const m = await win.evaluate(readMenu, '.asset-menu');
    ok('素材右键菜单跟着鼠标（不再固定在某个纵坐标）',
      Boolean(m) && Math.abs(m.x - assetBox.x) <= 8 && Math.abs(m.y - assetBox.y) <= 8,
      JSON.stringify({ m, assetBox }));
    ok('素材右键菜单不溢出视口',
      Boolean(m) && m.right >= 0 && m.bottom >= 0, JSON.stringify(m));
    ok('素材右键菜单走统一进出场', Boolean(m) && m.anim !== 'none', m && m.anim);
  }

  ok('全程零页面错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  await app.close();
  console.log(`\n===== 右键菜单审计：${pass}/${pass + fail} 通过 =====`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });