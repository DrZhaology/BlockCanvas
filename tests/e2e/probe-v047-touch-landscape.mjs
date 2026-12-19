import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// v0.4.8 · 横屏 + 触摸（拆轴验收）
//
// 用户原话：
//   「检测竖屏横屏和触屏还是鼠标应该是分开的，适配一下横屏的时候也能用触屏操作，
//     也就是把两种完全分开检测，解除竖屏-触屏，横屏-鼠标的锁定。」
//
// 三条轴必须互不牵连：
//   ① 布局：窗口宽度 → data-shell=split|stack（只看宽度）
//   ② 首选输入：hover/pointer 能力 → data-input=pointer|touch
//   ③ 有没有手指：navigator.maxTouchPoints → data-touch=1（与①②无关）
// 具体某一次操作走哪条路，看**那次事件的 pointerType**：
//   · 手指 → 手势层（单指平移 / 长按选中 / 双指缩放）
//   · 鼠标 → 桌面老逻辑（拖框、点选、Alt 悬停盒模型）一条不动
//
// 本探针在 **1280×800（横屏/宽窗）** 下把设备模拟成触摸：
//   ① 布局仍 split（没有抽屉把手），但 data-touch=1、data-input=touch
//   ② 手指单指拖动 → 画布真的平移（scrollTop 变化）
//   ③ 合成 mouse 指针拖动 → 画布不动（桌面语义没被抢）
//   ④ 手指长按元素 → 选中（横屏也能长按选）
//   ⑤ 手指短按（tap）→ 不改选区（"点一下就选中"是鼠标语义）
//   ⑥ 双指张开 → zoom 变大（横屏也能捏合缩放）
  //   ⑦ 刚才是手指操作 → 出现「触摸调整」按钮（画布右下）；手指点一下开启，选中元素出现手柄、能拖
  //   ⑧ 切回鼠标操作 → 按钮直接消失（退出动画后卸载），同时关闭触摸调整模式
//
// 用法：node tests/e2e/probe-v047-touch-landscape.mjs（先 npx electron-vite build）
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync } from 'fs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  → ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}  [${detail ?? ''}]`); }
};

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-probe-touch-landscape');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  const errs = [];
  win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));

  // 横屏 / 宽窗：1280 宽 → data-shell=split
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setMinimumSize(300, 400);
    w.setContentSize(1280, 800);
  });
  await win.waitForSelector('.empty-home', { timeout: 20000 });
  await sleep(700);
  // 鼠标操作基线：即使这台机器本身带触摸屏（maxTouchPoints>0），只要**当前是鼠标操作**
  // 就不该出现「触摸调整」按钮（data-touch 是设备能力，不决定按钮显隐）。
  const mouseBaseline = await win.evaluate(() => {
    const app = document.querySelector('.app');
    return {
      touch: app?.getAttribute('data-touch') ?? null,
      input: app?.getAttribute('data-input') ?? null,
      inputNow: app?.getAttribute('data-input-now') ?? null,
      btn: !!document.querySelector('.bc-touchadj')
    };
  });
  check('① 鼠标操作基线：data-input=pointer、data-input-now=pointer、没有「触摸调整」按钮',
    mouseBaseline.input === 'pointer' && mouseBaseline.inputNow === 'pointer' && mouseBaseline.btn === false,
    JSON.stringify(mouseBaseline));
  await win.locator('.eh-btn', { hasText: '新建项目' }).click();
  await sleep(1500);
  await win.waitForSelector('.workspace', { timeout: 15000 });

  // 两个可长按的方块 + 一个超高元素（让画布能纵向平移）
  await win.evaluate(() => {
    const st = window.__sceneStore.getState();
    st.beginStyleEdit();
    st.addElement('div');
    let kids = window.__sceneStore.getState().scene.root.children;
    const a = kids[kids.length - 1];
    if (a) window.__sceneStore.getState().updateStyle(a.id, {
      width: '30%', height: '80px', backgroundColor: '#cfe3ff', marginTop: '10px'
    });
    st.addElement('div');
    kids = window.__sceneStore.getState().scene.root.children;
    const b = kids[kids.length - 1];
    if (b) window.__sceneStore.getState().updateStyle(b.id, {
      width: '30%', height: '80px', backgroundColor: '#ffe1cc', marginTop: '10px'
    });
    st.addElement('div');
    kids = window.__sceneStore.getState().scene.root.children;
    const c = kids[kids.length - 1];
    if (c) window.__sceneStore.getState().updateStyle(c.id, { height: '2400px', width: '100%' });
    window.__sceneStore.getState().selectElement(null);
    window.__store_ids = {
      a: kids[kids.length - 3]?.id, b: kids[kids.length - 2]?.id, tall: c?.id
    };
    st.endStyleEdit();
  });
  await sleep(600);

  const ids = await win.evaluate(() => window.__store_ids);
  check('准备：两个小方块 + 一个超高元素都在画布上', !!ids?.a && !!ids?.b, JSON.stringify(ids));

  /** 把设备模拟成触摸（窗口宽度保持 1280） */
  let cdp = null;
  try {
    cdp = await win.context().newCDPSession(win);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp.send('Emulation.setEmulatedMedia', {
      media: 'screen',
      features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }]
    });
  } catch (e) {
    check('准备：能把设备模拟成触摸（CDP）', false, String(e).slice(0, 160));
  }
  await sleep(800);

  const shellState = await win.evaluate(() => {
    const app = document.querySelector('.app');
    return {
      shell: app?.getAttribute('data-shell') ?? null,
      input: app?.getAttribute('data-input') ?? null,
      touch: app?.getAttribute('data-touch') ?? null,
      drawerBtns: document.querySelectorAll('.shell-drawer-btn').length,
      maxTouchPoints: navigator.maxTouchPoints,
      coarse: window.matchMedia('(hover: none) and (pointer: coarse)').matches,
      touchBtn: !!document.querySelector('.bc-touchadj'),
      oldToolbarBtn: !!document.querySelector('.tb-touchalt-btn'),
      width: window.innerWidth
    };
  });
  check('① 1280px 宽窗 + 触摸 → 布局仍是 split（输入轴不把布局带跑）',
    shellState.shell === 'split' && shellState.drawerBtns === 0,
    `shell=${shellState.shell} drawerBtns=${shellState.drawerBtns} w=${shellState.width}`);
  check('① 设备能力轴独立：data-touch=1 且 data-input=touch',
    shellState.touch === '1' && shellState.input === 'touch',
    `touch=${shellState.touch} input=${shellState.input} maxTouchPoints=${shellState.maxTouchPoints} coarse=${shellState.coarse}`);
  check('① 触摸设备还没有产生触屏操作时不显示「触摸调整」按钮（工具栏里也删掉了旧的）',
    shellState.touchBtn === false && shellState.oldToolbarBtn === false,
    `touchBtn=${shellState.touchBtn} old=${shellState.oldToolbarBtn}`);

  const selNow = () => win.evaluate(() => {
    const st = window.__sceneStore.getState();
    return st.scene.selectedIds ?? (st.scene.selectedId ? [st.scene.selectedId] : []);
  });
  const scrollNow = () => win.evaluate(() => {
    const w = document.querySelector('.canvas-wrap');
    return w ? { x: Math.round(w.scrollLeft), y: Math.round(w.scrollTop) } : null;
  });
  /**
   * 等惯性滑行停下来（手势层松手后有 fling）。
   * ⚠ 不等就量，会把"上一段惯性还在往前推"当成"这次拖动也平移了"——
   *   第一版就在这里误判过一次（鼠标档明明没被接管，scrollTop 却在变）。
   */
  const settleScroll = async (maxMs = 4200) => {
    let last = await scrollNow();
    let stable = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      await sleep(160);
      const now = await scrollNow();
      if (last && now && now.x === last.x && now.y === last.y) {
        stable += 1;
        if (stable >= 3) return now;
      } else {
        stable = 0;
      }
      last = now;
    }
    return last;
  };
  /** 找画布里的一个空白点（在 .canvas 内、且不压在 [data-bc-id] 上） */
  const findBlankPoint = () => win.evaluate(() => {
    const canvas = document.querySelector('.canvas');
    const wrap = document.querySelector('.canvas-wrap');
    if (!canvas || !wrap) return null;
    const cr = canvas.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    const x0 = Math.max(cr.left + 8, wr.left + 8);
    const x1 = Math.min(cr.right - 8, wr.right - 24);
    const y0 = Math.max(cr.top + 8, wr.top + 8);
    const y1 = Math.min(cr.bottom - 8, wr.bottom - 8);
    for (let y = y0; y < y1; y += 12) {
      for (let x = x0; x < x1; x += 12) {
        const stack = document.elementsFromPoint(x, y);
        if (!stack.length) continue;
        if (!canvas.contains(stack[0])) continue;
        if (stack.some((e) => e.closest?.('.canvas [data-bc-id]'))) continue;
        return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return null;
  });

  await win.evaluate(() => { const w = document.querySelector('.canvas-wrap'); if (w) { w.scrollTop = 0; w.scrollLeft = 0; } });
  await sleep(300);
  const blank = await findBlankPoint();
  check('准备：找到画布里的空白点', Boolean(blank), JSON.stringify(blank));

  // ② 手指单指拖动 → 画布平移
  const s0 = await scrollNow();
  await win.evaluate((p) => {
    const fire = (type, x, y) => document.elementFromPoint(x, y)?.dispatchEvent(
      new PointerEvent(type, { pointerId: 41, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true })
    );
    fire('pointerdown', p.x, p.y);
    for (let i = 1; i <= 10; i++) fire('pointermove', p.x, p.y - i * 14);
  }, blank);
  // 停一下再补一个 pointermove + 抬手：让惯性滑行的速度采样过期，排除后续步骤被 fling 干扰
  await sleep(240);
  await win.evaluate((p) => {
    const fire = (type, x, y) => document.elementFromPoint(x, y)?.dispatchEvent(
      new PointerEvent(type, { pointerId: 41, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true })
    );
    fire('pointermove', p.x, p.y - 140);
    fire('pointerup', p.x, p.y - 140);
  }, blank);
  await sleep(500);
  await settleScroll();
  const s1 = await scrollNow();
  check('② 横屏 + 手指单指拖动 → 画布真的平移（scrollTop 变化）',
    !!s0 && !!s1 && Math.abs(s1.y - s0.y) > 40, `${JSON.stringify(s0)} → ${JSON.stringify(s1)}`);
  const adjAfterTouch = await win.evaluate(() => {
    const b = document.querySelector('.bc-touchadj');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const area = document.querySelector('.canvas-area')?.getBoundingClientRect();
    const right = document.querySelector('.right-pane-wrap')?.getBoundingClientRect();
    return {
      inToolbar: !!b.closest('.toolbar'),
      inCanvasArea: !!b.closest('.canvas-area'),
      rightGap: right ? Math.round(right.left - r.right) : -999,
      bottomGap: area ? Math.round(area.bottom - r.bottom) : -999,
      pressed: b.getAttribute('aria-pressed'),
      on: b.classList.contains('is-on')
    };
  });
  check('② 产生触屏操作后 → 画布右下（右菜单左侧 / 底部菜单上方）出现「触摸调整」按钮，默认关',
    !!adjAfterTouch && adjAfterTouch.inToolbar === false && adjAfterTouch.inCanvasArea === true
      && adjAfterTouch.rightGap >= 0 && adjAfterTouch.rightGap < 40
      && adjAfterTouch.bottomGap >= 0 && adjAfterTouch.bottomGap < 40
      && adjAfterTouch.pressed === 'false' && adjAfterTouch.on === false,
    JSON.stringify(adjAfterTouch));

  // ③ 合成 **mouse** 指针拖动 → 画布不动（桌面语义没被手势层抢走）
  await win.evaluate(() => { const w = document.querySelector('.canvas-wrap'); if (w) { w.scrollTop = 0; w.scrollLeft = 0; } });
  await settleScroll();
  const m0 = await scrollNow();
  const blank2 = await findBlankPoint();
  await win.evaluate((p) => {
    const fire = (type, x, y) => document.elementFromPoint(x, y)?.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 42, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
        clientX: x, clientY: y, bubbles: true, cancelable: true
      })
    );
    fire('pointerdown', p.x, p.y);
    for (let i = 1; i <= 10; i++) fire('pointermove', p.x, p.y - i * 14);
    fire('pointerup', p.x, p.y - 140);
  }, blank2 ?? blank);
  await sleep(400);
  await settleScroll();
  const m1 = await scrollNow();
  check('③ 同一位置换成鼠标指针拖动 → 画布不动（鼠标仍是桌面语义）',
    !!m0 && !!m1 && Math.abs(m1.y - m0.y) < 6, `${JSON.stringify(m0)} → ${JSON.stringify(m1)}`);

  // ④ 手指长按元素 → 选中
  await win.evaluate(() => {
    const w = document.querySelector('.canvas-wrap'); if (w) { w.scrollTop = 0; w.scrollLeft = 0; }
    window.__sceneStore.getState().selectElement(null);
  });
  await settleScroll();
  const boxA = await win.evaluate((id) => {
    const r = document.querySelector(`.canvas [data-bc-id="${id.a}"]`)?.getBoundingClientRect();
    return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null;
  }, ids);
  check('准备：拿到方块 A 的中心', Boolean(boxA), JSON.stringify(boxA));
  await win.evaluate((p) => {
    document.elementFromPoint(p.x, p.y)?.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 43, pointerType: 'touch', isPrimary: true, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true
    }));
  }, boxA);
  await sleep(600);
  await win.evaluate((p) => {
    document.elementFromPoint(p.x, p.y)?.dispatchEvent(new PointerEvent('pointerup', {
      pointerId: 43, pointerType: 'touch', isPrimary: true, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true
    }));
  }, boxA);
  await sleep(300);
  const afterHold = await selNow();
  check('④ 横屏 + 手指长按元素 → 选中它（长按语义在横屏同样生效）',
    afterHold.includes(ids.a), `selected=${JSON.stringify(afterHold)}`);

  // ⑤ 手指短按（tap）+ click → 不改选区
  await win.evaluate((p) => {
    const t = document.elementFromPoint(p.x, p.y);
    t?.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 44, pointerType: 'touch', isPrimary: true, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true
    }));
    t?.dispatchEvent(new PointerEvent('pointerup', {
      pointerId: 44, pointerType: 'touch', isPrimary: true, clientX: p.x, clientY: p.y, bubbles: true, cancelable: true
    }));
    t?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y }));
  }, boxA);
  await sleep(320);
  const afterTap = await selNow();
  check('⑤ 手指短按（tap）→ 选区不变（"点一下就选中"是鼠标语义，横屏也不该有）',
    afterTap.length === afterHold.length && afterTap.includes(ids.a),
    `${JSON.stringify(afterHold)} → ${JSON.stringify(afterTap)}`);

  // ⑥ 双指张开 → zoom 变大
  const readZoom = () => win.evaluate(() => {
    const el = document.querySelector('.canvas');
    if (!el) return -1;
    const m = /matrix\(([^,]+),/.exec(getComputedStyle(el).transform || '');
    return m ? Math.round(Number(m[1]) * 100) : -1;
  });
  const z0 = await readZoom();
  const blank3 = await findBlankPoint();
  await win.evaluate((p) => {
    const fire = (type, id, x, y) => document.elementFromPoint(p.x, p.y)?.dispatchEvent(
      new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true })
    );
    fire('pointerdown', 51, p.x - 20, p.y);
    fire('pointerdown', 52, p.x + 20, p.y);
    for (let i = 1; i <= 8; i++) {
      fire('pointermove', 51, p.x - 20 - i * 8, p.y);
      fire('pointermove', 52, p.x + 20 + i * 8, p.y);
    }
    fire('pointerup', 51, p.x - 84, p.y);
    fire('pointerup', 52, p.x + 84, p.y);
  }, blank3 ?? blank);
  await sleep(450);
  const z1 = await readZoom();
  check('⑥ 横屏 + 双指张开 → 画布放大（捏合缩放在横屏同样生效）', z1 > z0 + 1, `zoom ${z0}% → ${z1}%`);

  // ⑦ 「触摸调整」→ 选中元素出现手柄，按住移动柄能拖动元素
  //   先把缩放还原到 100%（上面捏合放大过，元素会被推到视口外）
  // ⚠ 用 DOM click 而不是 Playwright 鼠标点击：后者会派发 mouse pointer 事件 → 被判成"切换成鼠标操作"
  await win.evaluate(() => { document.querySelector('.tb-zoom-reset')?.click(); });
  await sleep(400);
  await win.evaluate(() => { const w = document.querySelector('.canvas-wrap'); if (w) { w.scrollTop = 0; w.scrollLeft = 0; } });
  await settleScroll();
  await win.evaluate(() => { window.__sceneStore.getState().selectElement(window.__store_ids.a); });
  await sleep(250);
  let handlesBefore = await win.evaluate(() => document.querySelectorAll('.bc-alttouch').length);
  check('⑦ 未开「触摸调整」时没有手柄层（默认不打扰）', handlesBefore === 0, `n=${handlesBefore}`);

  /** 用手指点一下按钮：派发 pointerType='touch' 的 down/up + click（鼠标点会被判成鼠标操作 → 按钮消失） */
  await win.evaluate(() => {
    const b = document.querySelector('.bc-touchadj');
    if (!b) return;
    const r = b.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const fire = (type) => b.dispatchEvent(new PointerEvent(type, {
      pointerId: 71, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1,
      clientX: x, clientY: y, bubbles: true, cancelable: true
    }));
    fire('pointerdown');
    fire('pointerup');
    b.click();
  });
  await sleep(600);
  const handlesAfter = await win.evaluate(() => ({
    n: document.querySelectorAll('.bc-alttouch').length,
    move: !!document.querySelector('.bc-alttouch-move'),
    corners: document.querySelectorAll('.bc-alttouch-corner').length,
    edges: document.querySelectorAll('.bc-alttouch-edge').length,
    active: !!document.querySelector('.bc-touchadj.is-on'),
    pressed: document.querySelector('.bc-touchadj')?.getAttribute('aria-pressed') ?? ''
  }));
  check('⑦ 开启后出现触摸手柄（1 个移动柄 + 4 角 + 4 边）',
    handlesAfter.n === 1 && handlesAfter.move && handlesAfter.corners === 4 && handlesAfter.edges === 4
      && handlesAfter.active && handlesAfter.pressed === 'true',
    JSON.stringify(handlesAfter));

  const rectBefore = await win.evaluate((id) => {
    const r = document.querySelector(`.canvas [data-bc-id="${id.a}"]`)?.getBoundingClientRect();
    return r ? { x: Math.round(r.left), y: Math.round(r.top) } : null;
  }, ids);
  const moveCenter = await win.evaluate(() => {
    const h = document.querySelector('.bc-alttouch-move');
    if (!h) return null;
    const r = h.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  if (moveCenter) {
    await win.evaluate((p) => {
      const h = document.querySelector('.bc-alttouch-move');
      h?.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 61, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1,
        clientX: p.x, clientY: p.y, bubbles: true, cancelable: true
      }));
    }, moveCenter);
    // 后续 move/up 直接派到 window：React 重渲染后手柄节点可能换了引用，而拖拽监听挂在 window 上
    for (let i = 1; i <= 8; i++) {
      await win.evaluate(([x, y]) => window.dispatchEvent(new PointerEvent('pointermove', {
        pointerId: 61, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1,
        clientX: x, clientY: y, bubbles: true, cancelable: true
      })), [moveCenter.x + i * 5, moveCenter.y + i * 2]);
      await sleep(20);
    }
    await win.evaluate(([x, y]) => window.dispatchEvent(new PointerEvent('pointerup', {
      pointerId: 61, pointerType: 'touch', isPrimary: true, button: 0,
      clientX: x, clientY: y, bubbles: true, cancelable: true
    })), [moveCenter.x + 40, moveCenter.y + 16]);
    await sleep(500);
    const rectAfter = await win.evaluate((id) => {
      const el = document.querySelector(`.canvas [data-bc-id="${id.a}"]`);
      const r = el?.getBoundingClientRect();
      const cs = el ? getComputedStyle(el) : null;
      return r ? {
        x: Math.round(r.left), y: Math.round(r.top),
        ml: cs?.marginLeft, mt: cs?.marginTop,
        display: el?.parentElement ? getComputedStyle(el.parentElement).display : '',
        flexDir: el?.parentElement ? getComputedStyle(el.parentElement).flexDirection : ''
      } : null;
    }, ids);
    check('⑦ 按住移动柄拖 40px → 元素真的挪了（触摸手柄可用）',
      !!rectBefore && !!rectAfter
        && Math.hypot(rectAfter.x - rectBefore.x, rectAfter.y - rectBefore.y) > 12,
      `${JSON.stringify(rectBefore)} → ${JSON.stringify(rectAfter)}`);
  } else {
    check('⑦ 按住移动柄拖 40px → 元素真的挪了（触摸手柄可用）', false, '找不到 .bc-alttouch-move');
  }

  // ⑧ 关掉触摸事件模拟 + media 恢复 fine/hover → 首选输入回到 pointer；
  //    ⚠ CDP 的 maxTouchPoints 在 enabled:false 后仍残留（实测），所以这里不是"纯鼠标"，而是
  //    二合一笔记本的真实状态：主输入鼠标、但机器仍有手指 → data-touch 仍为 1。
  //    "纯鼠标机器没有触摸入口"已由开头基线断言覆盖。
  if (cdp) {
    try {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await cdp.send('Emulation.setEmulatedMedia', { media: 'screen', features: [
        { name: 'pointer', value: 'fine' }, { name: 'hover', value: 'hover' }
      ] });
    } catch (e) { check('⑧ 能撤掉触摸模拟', false, String(e).slice(0, 160)); }
  }
  await sleep(800);
  const backToMouse = await win.evaluate(() => {
    const app = document.querySelector('.app');
    return {
      touch: app?.getAttribute('data-touch') ?? null,
      input: app?.getAttribute('data-input') ?? null,
      inputNow: app?.getAttribute('data-input-now') ?? null,
      maxTouchPoints: navigator.maxTouchPoints,
      btn: !!document.querySelector('.bc-touchadj'),
      handles: document.querySelectorAll('.bc-alttouch').length,
      alt: (() => { try { return localStorage.getItem('bc-alt-mode') === '1'; } catch { return false; } })()
    };
  });
  await win.mouse.move(600, 300);
  await sleep(500);
  const afterMouseMove = await win.evaluate(() => ({
    inputNow: document.querySelector('.app')?.getAttribute('data-input-now') ?? null,
    btn: !!document.querySelector('.bc-touchadj'),
    handles: document.querySelectorAll('.bc-alttouch').length,
    alt: (() => { try { return localStorage.getItem('bc-alt-mode') === '1'; } catch { return false; } })()
  }));
  check('⑧ 恢复鼠标主输入 → data-input 切回 pointer；机器仍有手指（maxTouchPoints>0）故 data-touch 保留',
    backToMouse.input === 'pointer' && backToMouse.touch === '1' && backToMouse.maxTouchPoints > 0,
    JSON.stringify(backToMouse));
  check('⑧ 切到鼠标操作 → 「触摸调整」按钮消失（退出动画后卸载）、模式自动关闭、手柄收起',
    afterMouseMove.btn === false && afterMouseMove.alt === false && afterMouseMove.handles === 0,
    JSON.stringify(afterMouseMove));

  check('无 page 错误', errs.length === 0, errs.slice(0, 2).join(' | '));

  console.log(`\n===== ${pass}/${pass + fail} 通过 =====`);
  await app.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
