import { useState, useEffect, useRef } from 'react';
import { useScene, findNode } from '@store/sceneStore';
import { Icon } from './Icon';
import { ClassManager } from './ClassManager';
import { TokenPanel } from './TokenPanel';
import { peekPendingPropFocus, subscribePropFocus } from '@lib/propFocus';
import { motionAllowed } from '@lib/motion';
import { PageCssBody } from './inspector/PageCssBody';
import { ElementPropsBody } from './inspector/ElementPropsBody';
import { MultiClassNameRow, MultiRelSelectorRow } from './inspector/rows/MultiSelectRows';
import { useInspectorPrefs } from '@lib/inspectorPrefs';

// BlockCanvas · 属性面板外壳（四个页签）
//
// 「按需添加属性」架构（阶段2 起，一直没变）：
//  · 默认只显示 width / height 两个基础尺寸输入
//  · "+ 添加属性" 下拉选 CSS 属性加入面板；每个属性旁有 "?" 帮助 + "×" 删除
//  · box4 类型展开成 4 边分别输入；color 用 ColorPicker 富组件；文本元素展示文案输入
//  · HTML 原生属性（class/id/src/alt/href 等）单独区
//
// 四个页签的内容分别在：
//   inspector/ElementPropsBody.tsx   元素（断点 / 标识 / 快捷助手 / 伪类 / CSS 属性）
//   inspector/PageCssBody.tsx        页面（body 设置 + 全局样式）
//   ClassManager / TokenPanel        类名总览 / 设计变量
//
// ⚠ Hooks 必须全部在提前 return 之前 —— 否则"未选中 → 选中"切换时 hook 数量变化
//   会让 React 崩溃卸载整棵组件树（白屏，踩过一次）。

type InspTab = 'element' | 'page' | 'class' | 'token';

/** 页签顺序：决定"往右切"还是"往左切"（蓝色焦点条也按这个顺序滑） */
const TAB_ORDER: InspTab[] = ['element', 'class', 'page', 'token'];

export function Inspector() {
  const scene = useScene((s) => s.scene);
  const removeMany = useScene((s) => s.removeMany);
  const selectMany = useScene((s) => s.selectMany);

  // 刚添加的属性 key：让对应输入的框自动聚焦 + 蓝色高亮边框，一眼找到
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const [inspectorTab, setInspectorTabRaw] = useState<InspTab>('element');
  /** 切页签的方向：+1 = 往右切（新内容从右边进），-1 = 往左切 */
  const [tabDir, setTabDir] = useState<1 | -1>(1);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const ghostHostRef = useRef<HTMLDivElement | null>(null);

  /**
   * v0.4.7 第 13 批（用户："右切时旧内容左飞出、新内容右进，左切反之；去掉刷新式动画"）：
   *
   * 为什么用 **DOM 克隆** 而不是再渲染一份旧内容：两份 React 树会让 ClassManager /
   * TokenPanel 之类的数据面板在 240ms 内各挂载一次（重复请求 + 状态打架）。
   * 克隆只是"一张会动的截图"，播完就删，副作用为零。
   */
  const setInspectorTab = (t: InspTab) => {
    if (t === inspectorTab) return;
    const from = TAB_ORDER.indexOf(inspectorTab);
    const to = TAB_ORDER.indexOf(t);
    const dir: 1 | -1 = to > from ? 1 : -1;
    setTabDir(dir);

    const host = ghostHostRef.current;
    const live = bodyRef.current?.querySelector<HTMLElement>('.insp-tab-anim');
    if (host && live && motionAllowed()) {
      const rect = live.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      const ghost = live.cloneNode(true) as HTMLElement;
      ghost.classList.add('insp-tab-ghost');
      ghost.classList.remove('insp-tab-anim');
      /**
       * v0.4.7 第 14 批（用户："文字还没全部移出视口另一边内容已经来了，有一段重叠"）：
       * ① 宽高都钉死 —— 以前只锁 height，宿主的宽度由**新内容**决定，
       *    新内容更矮/更高时滚动条出现或消失，克隆出来的文字会重新折行（"先移动"）；
       * ② 出场类**同步**加上（强制一次 reflow），以前等下一帧才加，
       *    那一帧新内容已经在播进场了；配合 CSS 里新内容 80ms 的延迟，两层不会同时可见。
       */
      ghost.style.height = rect.height + 'px';
      ghost.style.width = rect.width + 'px';
      ghost.style.top = String(Math.round(-(hostRect.top - rect.top))) + 'px';
      host.appendChild(ghost);
      void ghost.offsetWidth;
      ghost.classList.add(dir > 0 ? 'is-out-left' : 'is-out-right');
      // 出场动画 140ms（第 16 批提速、不减速）；留 60ms 余量再摘掉，别和动画抢时间
      window.setTimeout(() => ghost.remove(), 200);
    }
    setInspectorTabRaw(t);
  };
  // 「⚠」面板或菜单「类名管理」→ 切到「类名」页签
  useEffect(() => {
    const openClass = () => setInspectorTabRaw('class');
    window.addEventListener('bc:open-class', openClass);
    return () => window.removeEventListener('bc:open-class', openClass);
  }, []);
  // 切换选中元素时，清除"刚添加"标记（高亮/聚焦不属于新元素）
  const selectedIdForSync = scene.selectedId;
  useEffect(() => {
    setJustAddedKey(null);
    // v0.4.5：选中元素时，无论当前停在「类名 / 页面 / 变量」哪个页签，都跳回「元素」。
    // 用户的心智是"我点了一个元素，就要看这个元素的属性"；停在别处会让人以为没选中。
    if (selectedIdForSync) setInspectorTabRaw('element');
  }, [selectedIdForSync]);

  // 中键属性搜索：右侧面板可能停在「页面 / 类名 / 变量」页签（ElementPropsBody 未挂载），
  // 甚至整个 Inspector 刚被 App 从「图层」切过来。这里统一兜底：收到请求就切到「元素」页签，
  // 真正的定位由 ElementPropsBody 挂载后从缓冲里取走执行（见 lib/propFocus）。
  useEffect(() => {
    const toElement = () => {
      if (peekPendingPropFocus()) setInspectorTabRaw('element');
    };
    toElement(); // 挂载瞬间可能已经有排队请求（从图层页切过来的情况）
    return subscribePropFocus(toElement);
  }, []);

  // 画布/模板刚插入新元素 → 把右侧属性区滚回顶部（顶部就是这个新元素的属性）
  useEffect(() => {
    const onAdded = () => {
      window.setTimeout(() => {
        const scroller = document.querySelector('.right-pane .tab-body') as HTMLElement | null;
        if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
      }, 80);
    };
    window.addEventListener('bc:element-added', onAdded);
    return () => window.removeEventListener('bc:element-added', onAdded);
  }, []);

  const selected = scene.selectedId ? findNode(scene.root, scene.selectedId) : null;

  // 多选 / 未选中 / 根节点 / 正常属性 四种内容，统一放进"元素"页签
  let elementBody: React.ReactNode;
  // v0.4.7 第 23 批收尾：全局板块顺序接入真实渲染（用 CSS order 重排，不改各板块内部）
  const inspectorPrefs = useInspectorPrefs();
  const secOrderStyle = {
    '--sec-order-identity': inspectorPrefs.order.indexOf('identity') + 1,
    '--sec-order-layout': inspectorPrefs.order.indexOf('layout') + 1,
    '--sec-order-css': inspectorPrefs.order.indexOf('css') + 1,
    '--sec-order-pseudo': inspectorPrefs.order.indexOf('pseudo') + 1
  } as React.CSSProperties;
  if (scene.selectedIds.length > 1) {
    const ids = scene.selectedIds;
    elementBody = (
      <>
        <div className="panel-title">已选 {ids.length} 个元素</div>
        <div className="hint" style={{ marginBottom: 8 }}>
          Ctrl+点击画布或图层树，可取消个别元素；在画布空白处拖框可重新框选。
        </div>
        <div className="multi-sel-list">
          {ids.map((id) => {
            const n = findNode(scene.root, id);
            if (!n) return null;
            return (
              <div key={id} className="multi-sel-item">
                <span>&lt;{n.type}&gt;{n.text ? ` · ${n.text.slice(0, 24)}` : ''}</span>
                <button
                  className="btn-mini"
                  title="从多选中移除"
                  onClick={() => useScene.getState().toggleSelect(id)}
                >移除</button>
              </div>
            );
          })}
        </div>
        <MultiClassNameRow ids={ids} />
        <MultiRelSelectorRow ids={ids} />
        <div className="inspector-actions">
          <button className="btn-danger" onClick={() => removeMany(ids)}>删除全部 {ids.length} 个</button>
          <button className="btn-secondary" onClick={() => selectMany([])}>取消选中</button>
        </div>
      </>
    );
  } else if (!selected) {
    elementBody = (
      <div className="inspector-empty">
        <div className="empty-icon"><Icon name="target" size={30} /></div>
        <div className="empty-title">未选中元素</div>
        <div className="empty-desc">
          在画布上直接点击任意元素，或在左侧「图层」中点选，即可在此调整大小、颜色、文字与排版。
        </div>
      </div>
    );
  } else if (selected.id === scene.root.id) {
    elementBody = (
      <div className="inspector-empty">
        <div className="empty-icon"><Icon name="pageReset" size={30} /></div>
        <div className="empty-title">画布根容器</div>
        <div className="empty-desc">
          画布根节点代表整个网页主体。若要修改整页背景色、文字颜色或字体，请切换到上方 <b>「页面」</b> 页签。
        </div>
      </div>
    );
  } else {
    elementBody = <ElementPropsBody selected={selected} justAddedKey={justAddedKey} onJustAdded={setJustAddedKey} />;
  }

  return (
    <div className="panel inspector">
      <div className="inspector-tabs">
        {/*
          蓝色焦点条改成"滑块"：不再靠每个按钮自己的 border-bottom 硬切，
          而是下面一条 2px 的蓝色指示条按 25% 步长滑过去（用户要的"焦点做滑动切换动画"）。
        */}
        <span
          className="insp-tab-ind"
          aria-hidden="true"
          style={{
            width: `${100 / TAB_ORDER.length}%`,
            transform: `translateX(${(TAB_ORDER.indexOf(inspectorTab) * 100).toFixed(2)}%)`
          }}
        />
        <button
          className={'inspector-tab' + (inspectorTab === 'element' ? ' active' : '')}
          onClick={() => setInspectorTab('element')}
        >元素</button>
        <button
          className={'inspector-tab' + (inspectorTab === 'class' ? ' active' : '')}
          onClick={() => setInspectorTab('class')}
        >类名</button>
        <button
          className={'inspector-tab' + (inspectorTab === 'page' ? ' active' : '')}
          onClick={() => setInspectorTab('page')}
        >页面</button>
        <button
          className={'inspector-tab' + (inspectorTab === 'token' ? ' active' : '')}
          onClick={() => setInspectorTab('token')}
          title="设计变量：把主色 / 圆角 / 间距定义成名字，改一处全站跟着变"
        >变量</button>
      </div>
      <div className="insp-tab-body" ref={bodyRef} data-dir={tabDir > 0 ? 'right' : 'left'}>
        <div
          className={'insp-tab-anim' + (inspectorTab === 'element' ? ' is-element' : '')}
          key={inspectorTab}
          style={inspectorTab === 'element' ? secOrderStyle : undefined}
        >
          {inspectorTab === 'class'
            ? <ClassManager />
            : inspectorTab === 'token'
              ? <TokenPanel />
              : inspectorTab === 'page'
                ? <PageCssBody />
                : elementBody}
        </div>
        {/* 出场用的"静态快照"容器：只由上面的 switchTab 往里塞克隆节点，React 不管它 */}
        <div className="insp-tab-ghost-host" ref={ghostHostRef} aria-hidden="true" />
      </div>
    </div>
  );
}
