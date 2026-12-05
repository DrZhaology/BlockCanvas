// ============================================================================
// BlockCanvas · 自绘下拉选择框（v0.4.7 第 5 批）
// ----------------------------------------------------------------------------
// 用户原话：「设置页面的一些配置是选项框，需要点击一下选择，这个选择框是很原始的，
//   没有动画，UI也不统一，修改一下不用默认的，自己写一个。别的页面的选择框也要如此。」
//
// 为什么不是给原生 <select> 换皮：
//   · 原生弹出层是**操作系统画的**，CSS 碰不到（Windows 上是直角、无动画、字体也不跟）；
//   · 键盘/无障碍行为虽然免费，但视觉完全脱离这套 Fluent 体系。
//
// 这个组件的设计目标很具体：**能一对一替换 `<select>`**，所以：
//   1. 继续吃 `<option>` 子元素（不改调用方的 JSX 结构，机械替换标签即可）；
//   2. `onChange` 仍然给一个**长得像 DOM 事件**的值（`e.target.value`），
//      现有 `onChange={(e) => f(e.target.value)}` 一行都不用改；
//   3. 弹层走 Portal 到 body（`position: fixed`）—— 属性面板/表格里那些滚动容器
//      会把 `position:absolute` 的弹层裁掉（这是这项目反复踩过的坑）。
//
// 交互：点击开合、↑↓ 选择、Enter 确认、Esc 关、点外面关、滚动/缩放自动关（跟着走容易错位）。
// ============================================================================
import { Children, isValidElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';

export interface SelectOption {
  value: string;
  label: string;
  /** 悬停提示（原生 option 的 title 也照抄） */
  title?: string;
  disabled?: boolean;
}

type ChangeLike = React.ChangeEvent<HTMLSelectElement>;

export interface SelectProps {
  value?: string | number;
  onChange?: (e: ChangeLike) => void;
  /** `<option>` 子元素（和原生 select 同构） */
  children?: React.ReactNode;
  /** 也可以直接给数组（内部用/测试用） */
  options?: SelectOption[];
  className?: string;
  title?: string;
  disabled?: boolean;
  id?: string;
  style?: React.CSSProperties;
  'aria-label'?: string;
  /** 有些调用方用 focus/blur 做"连续编辑会话"（beginStyleEdit/endStyleEdit），要透传 */
  onFocus?: () => void;
  onBlur?: () => void;
  /** 占位文案（没有任何 option 时显示；空 value 有对应 option 时用它自己的文字） */
  placeholder?: string;
}

/** 把 `<option>` 子元素摊平成选项数组（支持 .map 出来的数组、字符串子节点、fragment） */
function readOptions(children: React.ReactNode): SelectOption[] {
  const out: SelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const p = child.props as { value?: unknown; children?: React.ReactNode; title?: string; disabled?: boolean };
    if (child.type === 'option') {
      const label = Children.toArray(p.children)
        .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
        .join('');
      out.push({
        value: p.value === undefined ? label : String(p.value),
        label: label || String(p.value ?? ''),
        ...(p.title ? { title: p.title } : {}),
        ...(p.disabled ? { disabled: true } : {})
      });
      return;
    }
    // <optgroup> / fragment：递归取里面的 option
    if (p.children) out.push(...readOptions(p.children));
  });
  return out;
}

export function Select(props: SelectProps) {
  const {
    value: rawValue = '', onChange, children, options, className, title, disabled, id, style,
    placeholder = '请选择', onFocus, onBlur
  } = props;
  /** 原生 select 允许 value 是数字（React 会转成字符串），这里保持同样的宽容 */
  const value = String(rawValue ?? '');
  const ariaLabel = props['aria-label'];

  const opts = useMemo(
    () => (options && options.length ? options : readOptions(children)),
    [options, children]
  );
  const cur = opts.find((o) => o.value === value);
  const label = cur ? cur.label : (value === '' ? (opts.find((o) => o.value === '')?.label ?? placeholder) : value);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  /** 打开时刻：用来忽略"刚打开就被自己的滚动事件关掉"（点击带来的 scrollIntoView 会触发 scroll） */
  const openedAt = useRef(0);

  const measure = useCallback(() => {
    const b = btnRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    // 下方空间不够就向上翻（弹层最高 288：8 条 32px + padding）
    const want = Math.min(288, opts.length * 32 + 12);
    const below = window.innerHeight - r.bottom - 8;
    const up = below < want && r.top > below;
    let top = up ? r.top - 6 - want : r.bottom + 6;
    // 夹到视口内：行在屏幕最底部时，"往上翻"也可能算出负数，弹层会跑到看不到的地方
    top = Math.max(8, Math.min(top, window.innerHeight - want - 8));
    const width = Math.max(120, Math.round(r.width));
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setRect({ left, top, width, up });
  }, [opts.length]);

  const close = useCallback(() => setOpen(false), []);

  const openAt = useCallback(() => {
    if (disabled) return;
    measure();
    const idx = Math.max(0, opts.findIndex((o) => o.value === value));
    setActive(idx);
    openedAt.current = Date.now();
    setOpen(true);
  }, [disabled, measure, opts, value]);

  /** 选中：仍然给"DOM 事件形状"的入参（见文件头第 2 条） */
  const commit = (opt: SelectOption) => {
    if (opt.disabled) return;
    close();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onChange?.({ target: { value: opt.value } } as any as ChangeLike);
    // 让触发按钮重新拿到焦点（键盘用户不要"选完丢焦点"）
    btnRef.current?.focus();
  };

  // 打开时：定位 → 让选中项可见；监听外部点击 / 滚动 / 缩放 / 键盘
  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      close();
    };
    const onScroll = (e: Event) => {
      /**
       * 打开后前 260ms 里的 scroll 一律忽略：
       * 点触发器时浏览器/Playwright 会先把它 scrollIntoView，那一帧的 scroll 事件
       * 如果照关不误，就会出现"点开了、还没看到弹层就没了"（实测在表格面板里必现）。
       */
      if (Date.now() - openedAt.current < 260) return;
      // 弹层自己内部的滚动不算（长列表要能滚）
      if (popRef.current && e.target instanceof Node && popRef.current.contains(e.target)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); btnRef.current?.focus(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((i) => {
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          let n = i;
          for (let k = 0; k < opts.length; k += 1) {
            n = (n + dir + opts.length) % opts.length;
            if (!opts[n].disabled) break;
          }
          return n;
        });
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const o = opts[active];
        if (o) commit(o);
      }
    };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    document.addEventListener('keydown', onKey, true);
    const el = popRef.current?.querySelector<HTMLElement>('[data-active="1"]');
    el?.scrollIntoView({ block: 'nearest' });
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('keydown', onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active, opts]);

  // 组件被卸载时（例如切页签）别把弹层留在 body 上
  useEffect(() => () => setOpen(false), []);

  return (
    <>
      <button
        ref={btnRef}
        id={id}
        type="button"
        className={'bc-select' + (open ? ' is-open' : '') + (className ? ' ' + className : '')}
        style={style}
        title={title}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? close() : openAt())}
        onFocus={() => onFocus?.()}
        onBlur={() => onBlur?.()}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openAt();
          }
        }}
      >
        <span className="bc-select-label">{label}</span>
        <span className="bc-select-chevron"><Icon name="chevronDown" size={11} /></span>
      </button>
      {open && rect && createPortal(
        <div
          ref={popRef}
          className={'bc-select-pop' + (rect.up ? ' is-up' : '')}
          style={{ left: rect.left, top: rect.top, minWidth: rect.width }}
          role="listbox"
          aria-label={ariaLabel || title || '选项'}
        >
          {opts.map((o, i) => (
            <button
              key={o.value + ':' + i}
              type="button"
              role="option"
              aria-selected={o.value === value}
              data-value={o.value}
              data-active={i === active ? '1' : undefined}
              data-selected={o.value === value ? '1' : undefined}
              disabled={o.disabled}
              className="bc-select-item"
              title={o.title}
              onMouseEnter={() => setActive(i)}
              onClick={() => commit(o)}
            >
              <span className="bc-select-item-label">{o.label}</span>
              {o.value === value && <span className="bc-select-check"><Icon name="check" size={12} /></span>}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
