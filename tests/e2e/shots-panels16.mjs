import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 第 16 批「底部 / 左侧元素面板」改造的视觉留证（用户要求：本轮结束做一次 UI 检查）
// 用法：node tests/e2e/shots-panels16.mjs
import { createRequire } from 'module';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { mkdirSync, rmSync, cpSync, existsSync, writeFileSync } from 'fs';
import { join } from 'path';
import { ensureEditor } from './ensure-editor.mjs';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const { _electron: electron } = require('playwright');
const ROOT = process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OUT = resolve(ROOT, 'tests/e2e/shots-panels16');

/** 1×1 PNG：让素材段有真卡片，才能截「悬停信息卡」和「多选操作条」 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function seedAssets(dataDir, n) {
  const dir = join(dataDir, 'cache', 'assets');
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < n; i += 1) {
    writeFileSync(join(dir, `seed${i.toString(16).padStart(4, '0')}.png`), PNG);
  }
  writeFileSync(join(dir, 'clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(64)]));
  writeFileSync(join(dir, 'tone.mp3'), Buffer.concat([Buffer.from('ID3'), Buffer.alloc(96)]));
}

async function main() {
  const DATA_DIR = resolve(tmpdir(), 'bc-shots-panels16');
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(resolve(DATA_DIR, 'projects'), { recursive: true });
  seedAssets(DATA_DIR, 6);
  const SRC = resolve(ROOT, 'builtin-extensions');
  if (existsSync(SRC)) cpSync(SRC, resolve(DATA_DIR, 'extensions'), { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const env = { ...process.env, BC_DATA_DIR: DATA_DIR };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--disable-gpu', '--no-sandbox'], cwd: ROOT, executablePath: electronPath, env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSize(1440, 900);
    
  });
  await ensureEditor(win);
  await win.waitForSelector('.toolbar', { timeout: 15000 });
  await sleep(900);

  const shot = async (name, sel, pad = 8) => {
    const clip = await win.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.max(0, r.x), y: Math.max(0, r.y), width: r.width, height: r.height };
    }, sel);
    if (!clip) {
      console.log('skip', name, '(no element)');
      return;
    }
    await win.screenshot({
      path: resolve(OUT, `${name}.png`),
      timeout: 20000,
      clip: {
        x: Math.max(0, clip.x - pad),
        y: Math.max(0, clip.y - pad),
        width: Math.min(clip.width + pad * 2, 1600),
        height: Math.min(clip.height + pad * 2, 900)
      }
    }).catch(() => {});
    console.log('shot', name);
  };

  // 布局是模块级单例（lib/panelLayout.ts，启动时读 localStorage）→ 只能改存储后重载窗口
  const setLayout = async (v) => {
    await win.evaluate((next) => {
      localStorage.setItem('bc-layout', JSON.stringify(next));
    }, v);
    await win.reload();
    await win.waitForSelector('.toolbar', { timeout: 20000 }).catch(() => {});
    await sleep(1200);
    // 重载后画布是空的，重新放两个元素，「目标」胶囊才有内容
    await win.evaluate(() => {
      const st = window.__sceneStore.getState();
      st.addElement('img', null);
      st.addElement('div', null);
    });
    await sleep(700);
  };

  const tab = async (label) => {
    await win.evaluate((l) => {
      const b = [...document.querySelectorAll('.element-panel .elem-tabs .inspector-tab')]
        .find((x) => (x.textContent || '').trim() === l);
      b?.click();
    }, label);
    await sleep(650);
  };

  for (const layout of ['bottom', 'left']) {
    await setLayout(layout);
    const tag = layout === 'bottom' ? 'bottom' : 'left';
    await tab('元素');
    await shot(`16-${tag}-panel`, '.element-panel');
    await shot(`16-${tag}-tabs`, '.element-panel .elem-tabs');
    await shot(`16-${tag}-actionbar`, '.element-panel .elem-actionbar');
    await tab('模板');
    await shot(`16-${tag}-templates`, '.element-panel');
    await tab('素材');
    await shot(`16-${tag}-assets`, '.element-panel');

    // 悬停一张卡：信息卡必须落在缩略图**旁边**（不挡缩略图）——用户第 16 批第 2 条
    const card = win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]').first();
    await card.hover().catch(() => {});
    await sleep(800);
    await shot(`16-${tag}-asset-hover`, '.element-panel');
    // 多选：操作条要能被胶囊化妥帖安置（底部布局里它进常驻操作条、占满整行）
    await win.locator('.element-panel .bc-sel-toggle').first().click().catch(() => {});
    await sleep(400);
    const tiles = win.locator('.asset-section').nth(1).locator('.asset-item[data-name^="seed"]');
    await tiles.nth(0).click().catch(() => {});
    await tiles.nth(1).click().catch(() => {});
    await sleep(500);
    const geo = await win.evaluate(() => {
      const r = (s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
      };
      const bar = document.querySelector('.element-panel .elem-actionbar');
      return {
        bar: r('.element-panel .elem-actionbar'),
        selbar: r('.asset-selbar'),
        scroll: r('.element-panel .elem-tab-anim'),
        barOverflow: bar ? getComputedStyle(bar).overflow : '',
        selText: (document.querySelector('.asset-selbar')?.textContent || '').trim().slice(0, 20)
      };
    });
    console.log('  geo', JSON.stringify(geo));
    await shot(`16-${tag}-asset-select`, '.element-panel');
    await win.locator('.bc-selbar .bc-sel-btn', { hasText: '取消选中' }).first().click().catch(() => {});
    await sleep(300);
  }
  // 左侧布局下再截一张整窗，看面板与画布的相对关系
  await setLayout('left');
  await win.screenshot({ path: resolve(OUT, '16-left-window.png'), timeout: 20000 }).catch(() => {});
  console.log('shot 16-left-window');

  await app.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('\n输出目录：tests/e2e/shots-panels16/');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});