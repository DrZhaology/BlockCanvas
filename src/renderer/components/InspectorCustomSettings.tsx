// BlockCanvas · 设置页「右侧面板自定义」（v0.4.7 第 23 批 · #9）
// 三项设置：不记录各元素各板块开关（默认开）/ 全局板块面板（点击开合、长按拖手排序）/ 未设置选择器的元素始终展开身份区（默认开）。
// 另加：导入页选中框「悬停自动隐藏」开关（#8）。
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { readInspectorPrefs, emitInspectorPrefsChanged, INSPECTOR_SEC_LIST, type InspectorSecKey } from '@lib/inspectorPrefs';

export function InspectorCustomSettings() {
  const [prefs, setPrefs] = useState(() => readInspectorPrefs());
  const [selAuto, setSelAuto] = useState(() => { try { return localStorage.getItem('bc-import-sel-autohide') !== '0'; } catch { return true; } });
  const [dragKey, setDragKey] = useState<InspectorSecKey | null>(null);
  const [armed, setArmed] = useState<InspectorSecKey | null>(null);
  const holdTimer = useRef(0);
  const dragRef = useRef<InspectorSecKey | null>(null);

  const refresh = () => setPrefs(readInspectorPrefs());
  const setBool = (key: string, val: boolean) => {
    try { localStorage.setItem(key, val ? '1' : '0'); } catch { /* ignore */ }
    emitInspectorPrefsChanged();
    refresh();
  };
  const toggleSection = (key: InspectorSecKey) => {
    const open = { ...prefs.open, [key]: !prefs.open[key] };
    try { localStorage.setItem('bc-inspector-sec-open', JSON.stringify(open)); } catch { /* ignore */ }
    emitInspectorPrefsChanged();
    refresh();
  };
  const persistOrder = (order: InspectorSecKey[]) => {
    try { localStorage.setItem('bc-inspector-sec-order', JSON.stringify(order)); } catch { /* ignore */ }
    emitInspectorPrefsChanged();
    refresh();
  };
  const startHold = (key: InspectorSecKey, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => {
      dragRef.current = key; setDragKey(key); setArmed(key);
    }, 420);
  };
  const moveHold = (e: React.PointerEvent, key: InspectorSecKey) => {
    if (!dragRef.current) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-insp-sec-row]') as HTMLElement | null;
    const target = el?.getAttribute('data-insp-sec-row') as InspectorSecKey | null;
    if (!target || target === key) return;
    const order = [...prefs.order];
    const from = order.indexOf(key); const to = order.indexOf(target);
    if (from < 0 || to < 0) return;
    order.splice(from, 1); order.splice(to, 0, key);
    persistOrder(order);
  };
  const endHold = () => {
    window.clearTimeout(holdTimer.current);
    dragRef.current = null; setDragKey(null); setArmed(null);
  };
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  return (
    <>
      <div className="fluent-group-title fluent-area-head">右侧属性面板 · 自定义</div>
      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="sliders" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">不记录各个元素各个板块的开关状态</div>
          <div className="fluent-card-desc">默认开启。开启后新元素统一按下方全局板块默认开合；旧元素保存过的记录只读一次就舍弃。关闭则恢复每个元素单独记忆。</div>
        </div>
        <div className="fluent-card-ctrl">
          <button className={'fluent-btn' + (prefs.noRecord ? ' is-primary' : '')} onClick={() => setBool('bc-inspector-no-record', !prefs.noRecord)}>{prefs.noRecord ? '已开启' : '已关闭'}</button>
        </div>
      </div>
      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="eye" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">始终展开未设置选择器的元素的身份区</div>
          <div className="fluent-card-desc">默认开启：没有类名 / ID / 关系选择器的元素，每次进入都自动展开「选择器与标识」，提示你给它起名。</div>
        </div>
        <div className="fluent-card-ctrl">
          <button className={'fluent-btn' + (prefs.alwaysOpenIdentity ? ' is-primary' : '')} onClick={() => setBool('bc-inspector-always-identity', !prefs.alwaysOpenIdentity)}>{prefs.alwaysOpenIdentity ? '已开启' : '已关闭'}</button>
        </div>
      </div>
      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="layers" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">全局板块默认开合与顺序</div>
          <div className="fluent-card-desc">点击一行切换全局默认开 / 合；按住右侧拖手（约 0.4 秒）上下拖动排序。只对新建元素 / 全新项目生效；旧元素旧记录不覆盖。</div>
        </div>
      </div>
      <div className="fluent-card" style={{ display: 'block', padding: 10 }}>
        {prefs.order.map((key) => {
          const item = INSPECTOR_SEC_LIST.find((x) => x.key === key)!;
          const open = prefs.open[key];
          return (
            <div key={key} data-insp-sec-row={key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 10, background: dragKey === key ? 'rgba(249,115,22,.12)' : 'transparent', border: '1px solid var(--border, #eef2f7)', marginBottom: 6 }}>
              <button type="button" onClick={() => toggleSection(key)} style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, background: 'transparent', border: 0, textAlign: 'left', cursor: 'pointer', color: 'inherit' }} title={open ? '当前：展开（点击改为默认折叠）' : '当前：折叠（点击改为默认展开）'}>
                <span style={{ width: 22, height: 22, borderRadius: 6, display: 'grid', placeItems: 'center', background: open ? 'var(--accent, #1e88e5)' : 'var(--panel-tint, #eef2f7)', color: open ? '#fff' : 'var(--text-muted, #64748b)', fontSize: 12 }}>{open ? '✓' : '·'}</span>
                <span>
                  <b style={{ display: 'block', fontSize: 13 }}>{item.label}</b>
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted, #64748b)' }}>{open ? '默认展开' : '默认折叠'} · {item.desc}</span>
                </span>
              </button>
              <button
                type="button"
                aria-label="长按拖动排序"
                title="按住拖动调整顺序"
                onPointerDown={(e) => startHold(key, e)}
                onPointerMove={(e) => moveHold(e, key)}
                onPointerUp={endHold}
                onPointerCancel={endHold}
                style={{ flex: 'none', width: 30, height: 30, borderRadius: 8, border: '1px solid var(--border, #e2e8f0)', background: armed === key ? 'rgba(249,115,22,.15)' : 'var(--panel-tint, #f7f9fc)', cursor: armed === key ? 'grabbing' : 'grab', touchAction: 'none' }}
              >⋮⋮</button>
            </div>
          );
        })}
      </div>
      <div className="fluent-card">
        <div className="fluent-card-icon"><Icon name="zoomIn" /></div>
        <div className="fluent-card-info">
          <div className="fluent-card-title">导入页面：鼠标靠近选中元素时自动隐藏选中框</div>
          <div className="fluent-card-desc">默认开启。鼠标先进入元素才隐藏；之后停在元素外扩约 50px 内保持隐藏，离开范围才重新显示；隐藏时按下鼠标也不会让框出现（方便测试 hover / active）。</div>
        </div>
        <div className="fluent-card-ctrl">
          <button
            className={'fluent-btn' + (selAuto ? ' is-primary' : '')}
            onClick={() => {
              const next = !selAuto;
              setSelAuto(next);
              try { localStorage.setItem('bc-import-sel-autohide', next ? '1' : '0'); window.dispatchEvent(new Event('bc:import-sel-autohide-changed')); } catch { /* ignore */ }
            }}
          >{selAuto ? '已开启' : '已关闭'}</button>
        </div>
      </div>
    </>
  );
}
