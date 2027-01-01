import './quiet-window.mjs'; // 唯一安静开关：模块内把 BC_NO_FOCUS=1 写进 process.env（新脚本照抄这一行即可）
// 探针小工具：选一个 **自绘下拉**（v0.4.7 第 5 批把原生 <select> 全换掉了）
//
// 以前探针里写的是 `locator('select').selectOption('px')` —— 原生控件可以直接设值。
// 现在选择框是普通 DOM（按钮 + Portal 弹层），要"真的点两下"：
//   ① 点触发器（`.bc-select`）→ 弹层出现在 body 上；
//   ② 点弹层里 `data-value` 匹配的那一项。
//
// 用法：
//   import { pickSelect, selectLabel } from './pick.mjs';
//   await pickSelect(row.locator('.bc-select'), 'px');
//   const label = await selectLabel(row.locator('.bc-select'));

/**
 * @param {import('playwright').Locator} trigger 触发器（`.bc-select` 那个按钮）
 * @param {string} value 要选的 option value（不是显示文字）
 */
export async function pickSelect(trigger, value) {
  await trigger.scrollIntoViewIfNeeded().catch(() => {});
  await trigger.click();
  const page = trigger.page();
  const item = page.locator(`.bc-select-pop .bc-select-item[data-value="${value}"]`).first();
  await item.waitFor({ state: 'visible', timeout: 4000 });
  await item.click();
}

/** 读触发器上显示的文字（用户真正看到的那个值） */
export async function selectLabel(trigger) {
  return (await trigger.locator('.bc-select-label').innerText()).trim();
}
