import { useEffect, useMemo, useRef, useState } from 'react';
import {
  parseGradient,
  serializeGradient,
  splitBackgroundLayers,
  isGradient,
  defaultGradient,
  angleHint,
  GRADIENT_PRESETS,
  GRADIENT_PRESET_GROUPS,
  RADIAL_EXTENTS,
  RADIAL_POSITIONS,
  type GradientSpec
} from '@lib/gradient';
import { ColorField } from './ColorPicker';
import { Icon } from './Icon';
import { Collapse } from './Collapse';
import { usePersistedBool } from '@lib/usePersisted';
import { Select } from '@comp/ui/Select';

// BlockCanvas · 渐变编辑器（PowerPoint 风格可视化调整板块）
// 背景渐变与文字渐变共用同一内核：
//  - 类型（线性 / 径向）、角度方向盘（可拖拽 + 快捷角度）、色标（颜色 + 位置滑杆 + 增删）
//  - 顶部实时预览条；底部预制渐变画廊（一键套用好看配色）
//  - 与原生 CSS 字符串双向无损转换：模板里手写的 linear-gradient 直接可编辑

interface Props {
  value: string;
  /** 实时变化（拖动时流式写入，不入撤销栈） */
  onChange: (css: string) => void;
  /** 交互收尾（松开鼠标 / 关闭调色盘）——由调用方入撤销栈 */
  onCommit: () => void;
  /** 移除渐变 */
  onRemove: () => void;
  /** 语义：背景 or 文字（文案提示用） */
  scope?: 'background' | 'text';
}

export function GradientEditor(props: Props) {
  const { value, onChange, onCommit, onRemove, scope = 'background' } = props;

  // v0.4.7 第 23 批收尾：多背景层 → 拆成层列表，选中哪层就编辑哪层；非渐变层原样保留。
  const layers = useMemo(() => splitBackgroundLayers(value), [value]);
  const [layerIdx, setLayerIdx] = useState(0);
  const safeIdx = Math.min(layerIdx, Math.max(0, layers.length - 1));
  const layerValue = layers.length > 1 ? (layers[safeIdx] || '') : value;
  const parsed = useMemo(() => parseGradient(layerValue), [layerValue]);
  const [spec, setSpec] = useState<GradientSpec>(() => parsed ?? defaultGradient());
  // 记录"自己刚写出去的字符串"，避免 onChange → value 回流时把正在拖拽的本地状态覆盖掉
  const selfRef = useRef<string>('');
  // 展开状态记住：下次打开还是上次的样
  const [presetOpen, setPresetOpen] = usePersistedBool('grad-presets-open', false);
  // 角度数字框草稿（拖动方向盘时不打断用户手输）
  const [angleDraft, setAngleDraft] = useState<string>(() => String(Math.round((parsed ?? defaultGradient()).angle)));
  // 方向盘是否正在拖动（拖动期间拒绝一切外部回流，闪烁的根因）
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    setAngleDraft(String(Math.round(spec.angle)));
  }, [spec.angle]);

  useEffect(() => {
    // 拖动中：外部值（store 回写 / 同类元素联动）一律忽略，否则角度会在两帧之间来回跳 → 闪烁
    if (draggingRef.current) return;
    if (value === selfRef.current) return;
    const picked = layers.length > 1 ? (layers[Math.min(layerIdx, layers.length - 1)] || '') : value;
    const p = parseGradient(picked);
    if (p) setSpec(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, layerIdx]);

  const push = (next: GradientSpec) => {
    const single = serializeGradient(next);
    let css = single;
    if (layers.length > 1) {
      const arr = layers.slice();
      arr[safeIdx] = single;
      css = arr.join(', ');
    }
    // 值没变就不写回 store：避免冗余的重渲染与「本地 → store → 回流」来回抖动
    if (css === selfRef.current) { setSpec(next); return; }
    setSpec(next);
    selfRef.current = css;
    onChange(css);
  };

  /** 切换要编辑的背景层（非渐变层只读：不拿默认渐变覆盖它） */
  const selectLayer = (i: number) => {
    if (i === safeIdx || i < 0 || i >= layers.length) return;
    setLayerIdx(i);
    selfRef.current = '';
    const p = parseGradient(layers[i]);
    if (p) setSpec(p);
  };

  // —— 角度方向盘拖拽 ——
  const dialRef = useRef<HTMLDivElement>(null);
  // 拖动期间用 rAF 节流：指针事件远多于屏幕刷新率，逐帧提交可避免重绘闪烁与卡顿
  const rafRef = useRef(0);
  const pendingAngle = useRef<number | null>(null);
  const specRef = useRef(spec);
  specRef.current = spec;

  const angleFromEvent = (clientX: number, clientY: number): number => {
    const el = dialRef.current;
    if (!el) return spec.angle;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    // CSS 渐变角度：0deg 指向上，顺时针增大
    const rad = Math.atan2(clientX - cx, cy - clientY);
    let deg = (rad * 180) / Math.PI;
    deg = ((deg % 360) + 360) % 360;
    return Math.round(deg);
  };
  const flushAngle = () => {
    rafRef.current = 0;
    if (pendingAngle.current === null) return;
    const deg = pendingAngle.current;
    pendingAngle.current = null;
    push({ ...specRef.current, angle: deg });
  };
  const onDialDown = (e: React.PointerEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pendingAngle.current = angleFromEvent(e.clientX, e.clientY);
    if (!rafRef.current) rafRef.current = window.requestAnimationFrame(flushAngle);
  };
  const onDialMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    pendingAngle.current = angleFromEvent(e.clientX, e.clientY);
    if (!rafRef.current) rafRef.current = window.requestAnimationFrame(flushAngle);
  };
  const onDialUp = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (rafRef.current) { window.cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    flushAngle();
    onCommit();
  };
  useEffect(() => () => {
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    draggingRef.current = false;
  }, []);

  const addStop = () => {
    const stops = [...spec.stops].sort((a, b) => a.pos - b.pos);
    const last = stops[stops.length - 1];
    const prev = stops[stops.length - 2] ?? stops[0];
    const pos = Math.round((last.pos + prev.pos) / 2);
    push({ ...spec, stops: [...stops, { color: last.color, pos }].sort((a, b) => a.pos - b.pos) });
    onCommit();
  };

  const updateStop = (i: number, patch: Partial<{ color: string; pos: number }>) => {
    const stops = spec.stops.map((s, idx) => (idx === i ? { ...s, ...patch } : s));
    push({ ...spec, stops });
  };

  const removeStop = (i: number) => {
    if (spec.stops.length <= 2) return;
    push({ ...spec, stops: spec.stops.filter((_, idx) => idx !== i) });
    onCommit();
  };

  // —— 色标拖拽排序（HTML5 DnD，垂直方向；交换列表顺序，不影响渐变渲染位置） ——
  // ⚠ 只有 ⠿ 握把（grad-stop-grip）能发起拖拽 —— 以前把 draggable 挂在整张卡片上，
  //   结果在「位置」滑块上按住拖动会先触发卡片的 dragstart（移动色标），滑块根本拖不动。
  //   现在：卡片只负责「接收落点」（dragover/drop），发起拖拽的只有握把。
  const [stopDrag, setStopDrag] = useState<number | null>(null);
  const [stopDrop, setStopDrop] = useState<number | null>(null);
  const [stopDropBefore, setStopDropBefore] = useState(false);
  const stopGripProps = (i: number) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      setStopDrag(i);
    },
    onDragEnd: () => { setStopDrag(null); setStopDrop(null); }
  });
  const stopDropProps = (i: number) => ({
    onDragOver: (e: React.DragEvent) => {
      if (stopDrag === null) return; // 不是本编辑器发起的拖拽 → 不拦，交给浏览器默认行为
      e.preventDefault();
      if (stopDrag === i) return;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setStopDrop(i);
      setStopDropBefore(e.clientY < r.top + r.height / 2);
    },
    onDrop: (e: React.DragEvent) => {
      if (stopDrag === null) return;
      e.preventDefault();
      if (stopDrop !== null && stopDrag !== stopDrop) {
        push((() => {
          const next = [...spec.stops];
          const [moved] = next.splice(stopDrag, 1);
          let to = stopDrop > stopDrag ? stopDrop - 1 : stopDrop;
          if (!stopDropBefore) to += 1;
          next.splice(to, 0, moved);
          return { ...spec, stops: next };
        })());
        onCommit();
      }
      setStopDrag(null);
      setStopDrop(null);
    }
  });

  const applyPreset = (css: string) => {
    const p = parseGradient(css);
    if (!p) return;
    push(p);
    onCommit();
    setPresetOpen(false);
  };

  // 方向盘手柄坐标（半径 30px）
  const rad = ((spec.angle - 90) * Math.PI) / 180;
  const hx = 44 + Math.cos(rad) * 30;
  const hy = 44 + Math.sin(rad) * 30;

  return (
    <div className="grad-editor">
      {layers.length > 1 && (
        <div className="grad-layers" title="多个背景层：选中一层后只改这一层，其它层原样保留">
          <span className="grad-layers-label">背景层</span>
          {layers.map((l, i) => (
            <button
              key={i}
              type="button"
              className={'grad-layer-chip' + (i === safeIdx ? ' active' : '')}
              onClick={() => selectLayer(i)}
              title={l}
            >{isGradient(l) ? `渐变 ${i + 1}` : `其它 ${i + 1}`}</button>
          ))}
        </div>
      )}
      {/* 预览条 */}
      <div className="grad-preview" style={{ backgroundImage: value }} title="实时预览">
        <span className="grad-preview-tag">{scope === 'text' ? '文字渐变预览' : '渐变预览'}</span>
        {scope === 'text' && (
          <span className="grad-preview-text" style={{ backgroundImage: value }}>
            Aa 文字
          </span>
        )}
      </div>

      {!parsed && (
        <div className="grad-raw-only">
          这一层不是可识别的单个渐变（可能是图片、纯色或特殊语法）。这里只原样显示，不会改写它；
          选择其它「渐变」层可以继续编辑，或者把这一层整体替换成新的渐变。
          <button
            type="button"
            className="btn-mini grad-raw-replace"
            onClick={() => {
              const next = defaultGradient();
              const single = serializeGradient(next);
              let css = single;
              if (layers.length > 1) { const arr = layers.slice(); arr[safeIdx] = single; css = arr.join(', '); }
              setSpec(next);
              selfRef.current = css;
              onChange(css);
              onCommit();
            }}
          >用新渐变替换这一层</button>
        </div>
      )}

      {parsed && (<>

      {/* 类型 + 角度 */}
      <div className="grad-row">
        <div className="grad-seg">
          <button
            className={'grad-seg-btn' + (spec.type === 'linear' ? ' active' : '')}
            onClick={() => { push({ ...spec, type: 'linear' }); onCommit(); }}
            title="线性渐变：沿一个方向从一种颜色过渡到另一种"
          >线性</button>
          <button
            className={'grad-seg-btn' + (spec.type === 'radial' ? ' active' : '')}
            onClick={() => { push({ ...spec, type: 'radial' }); onCommit(); }}
            title="径向渐变：从中心向外扩散"
          >径向</button>
          <button
            className={'grad-seg-btn' + (spec.type === 'conic' ? ' active' : '')}
            onClick={() => { push({ ...spec, type: 'conic' }); onCommit(); }}
            title="锥形渐变：绕中心按角度旋转过渡"
          >锥形</button>
        </div>
        {spec.type !== 'radial' && (
          <div className="grad-angle-mini">
            <input
              type="number"
              className="grad-angle-num"
              value={angleDraft}
              min={0}
              max={359}
              onChange={(e) => setAngleDraft(e.target.value)}
              onBlur={() => {
                const n = Number(angleDraft);
                if (!Number.isNaN(n)) { push({ ...spec, angle: (((n % 360) + 360) % 360) }); }
                onCommit();
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            />
            <span className="grad-angle-unit">deg</span>
            <span className="grad-angle-hint">{angleHint(spec.angle)}</span>
          </div>
        )}
      </div>

      {spec.type !== 'radial' && (
        <div className="grad-dial-row">
          <div
            ref={dialRef}
            className={'grad-dial' + (dragging ? ' is-dragging' : '')}
            onPointerDown={onDialDown}
            onPointerMove={onDialMove}
            onPointerUp={onDialUp}
            onPointerCancel={onDialUp}
            title="按住拖动调整渐变方向"
          >
            <div className="grad-dial-ring" />
            <div className="grad-dial-needle" style={{ transform: `rotate(${spec.angle}deg)` }} />
            <div className="grad-dial-knob" style={{ transform: `translate(${hx}px, ${hy}px)` }} />
            <span className="grad-dial-center" />
          </div>
          <div className="grad-angle-presets">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
              <button
                key={a}
                className={'grad-angle-btn' + (Math.round(spec.angle) === a ? ' active' : '')}
                onClick={() => { push({ ...spec, angle: a }); onCommit(); }}
                title={angleHint(a)}
              >{a}°</button>
            ))}
            <button
              className="grad-angle-btn grad-angle-swap"
              onClick={() => { push({ ...spec, angle: (spec.angle + 180) % 360 }); onCommit(); }}
              title="把方向反过来（角度 +180°）"
            ><Icon name="swap" size={13} /> 反向</button>
          </div>
        </div>
      )}

      {spec.type === 'radial' && (
        <>
          <div className="grad-row grad-shape-row">
            <span className="grad-label">形状</span>
            <div className="grad-seg">
              <button
                className={'grad-seg-btn' + (spec.shape === 'circle' ? ' active' : '')}
                onClick={() => { push({ ...spec, shape: 'circle' }); onCommit(); }}
                title="正圆：无论盒子多宽多扁，扩散都是正圆"
              >圆形</button>
              <button
                className={'grad-seg-btn' + (spec.shape === 'ellipse' ? ' active' : '')}
                onClick={() => { push({ ...spec, shape: 'ellipse' }); onCommit(); }}
                title="椭圆：随盒子形状拉长，铺满更自然"
              >椭圆</button>
            </div>
          </div>
          <div className="grad-row grad-shape-row">
            <span className="grad-label">扩散范围</span>
            <div className="grad-seg grad-seg-wrap">
              {RADIAL_EXTENTS.map((e) => (
                <button
                  key={e.id}
                  className={'grad-seg-btn' + ((spec.radialExtent ?? 'farthest-corner') === e.id ? ' active' : '')}
                  onClick={() => { push({ ...spec, radialExtent: e.id }); onCommit(); }}
                  title={e.hint}
                >{e.label}</button>
              ))}
            </div>
          </div>
          <div className="grad-row grad-shape-row">
            <span className="grad-label">中心位置</span>
            <Select
              className="grad-pos-select"
              value={spec.radialPos && (RADIAL_POSITIONS as readonly string[]).includes(spec.radialPos) ? spec.radialPos : 'center'}
              onChange={(e) => { push({ ...spec, radialPos: e.target.value }); onCommit(); }}
              title="渐变从盒子的哪个位置向外扩散"
            >
              <option value="center">居中</option>
              <option value="top">顶部</option>
              <option value="bottom">底部</option>
              <option value="left">左侧</option>
              <option value="right">右侧</option>
              <option value="top left">左上角</option>
              <option value="top right">右上角</option>
              <option value="bottom left">左下角</option>
              <option value="bottom right">右下角</option>
            </Select>
          </div>
        </>
      )}

      {/* 色标列表（v0.4.5：两行卡片式 —— 上行=颜色，下行=位置；
          拖 ⠿ 上下调整色标顺序。窄面板不再截断颜色输入。 */}
      <div className="grad-stops-head">
        <span className="grad-label">色标（{spec.stops.length}）</span>
        <button className="btn-mini" onClick={addStop} title="在中间插入一个新色标">+ 添加色标</button>
      </div>
      <div className="grad-stops">
        {spec.stops.map((s, i) => (
          <div
            key={i}
            className={
              'grad-stop' +
              (stopDrag === i ? ' is-dragging' : '') +
              (stopDrop === i ? (stopDropBefore ? ' is-drop-before' : ' is-drop-after') : '')
            }
            {...stopDropProps(i)}
            title="按住左侧握把拖动可调整色标上下顺序"
          >
            <div className="grad-stop-top">
              <span className="grad-stop-grip" {...stopGripProps(i)} title="按住拖动调整色标顺序"><Icon name="grip" size={12} /></span>
              <ColorField
                value={s.color}
                fallback="#667eea"
                inputClassName="grad-stop-color"
                onInputFocus={() => { /* 会话由调用方 beginStyleEdit 负责 */ }}
                onChange={(v) => updateStop(i, { color: v })}
                onInputBlur={() => onCommit()}
                onModalOpen={() => { /* noop */ }}
                onModalClose={(v) => { updateStop(i, { color: v }); onCommit(); }}
              />
              <button
                className="grad-stop-del"
                disabled={spec.stops.length <= 2}
                onClick={() => removeStop(i)}
                title={spec.stops.length <= 2 ? '至少保留 2 个色标' : '删除这个色标'}
              ><Icon name="close" size={12} /></button>
            </div>
            <div className="grad-stop-bottom">
              <span className="grad-stop-pos-label">位置</span>
              <input
                type="range"
                className="grad-stop-range"
                min={0}
                max={100}
                value={Math.round(s.pos)}
                onPointerDown={() => { /* 拖动开始 */ }}
                onChange={(e) => updateStop(i, { pos: Number(e.target.value) })}
                onPointerUp={() => onCommit()}
                title="色标位置百分比"
              />
              <span className="grad-stop-pos">{Math.round(s.pos)}%</span>
            </div>
          </div>
        ))}
      </div>

      {/* 预制渐变画廊 */}
      <div className="grad-presets-head">
        <button className="grad-presets-toggle" onClick={() => setPresetOpen((v) => !v)}>
          <span className={'page-advanced-caret' + (presetOpen ? ' open' : '')}><Icon name="chevronRight" size={11} /></span>
          预制渐变配色（{GRADIENT_PRESETS.length} 款）
        </button>
        <button className="btn-mini grad-clear-btn" onClick={onRemove} title="移除渐变，恢复纯色">移除渐变</button>
      </div>
      {/* 收起/展开走通用 Collapse：有撑开动画，也有收拢动画（以前是条件渲染，收起时"啪"一下没了） */}
      <Collapse open={presetOpen}>
        <div className="grad-presets">
          {GRADIENT_PRESET_GROUPS.map((g) => (
            <div className="grad-preset-group" key={g}>
              <div className="grad-preset-group-title">{g}</div>
              <div className="grad-preset-grid">
                {GRADIENT_PRESETS.filter((p) => p.group === g).map((p) => (
                  <button
                    key={p.name}
                    className="grad-preset-item"
                    style={{ backgroundImage: p.css }}
                    title={p.name}
                    onClick={() => applyPreset(p.css)}
                  >
                    <span className="grad-preset-name">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Collapse>
      </>)}
    </div>
  );
}

export default GradientEditor;
