// ============================================================================
// BlockCanvas · 标签上的「单页 / 多页」标识（v0.4.7 第 8 批）
// ----------------------------------------------------------------------------
// 用户原话（上一轮构思）：「标签上要有单/多页的 SVG 标识，点它做单→多的切换」。
//
// 两个形态用**同一套几何**画（都是一个圆角矩形，多页就再错位叠一张在后面），
// 这样视觉上"多了一张纸"的语义一眼能认出来，也不需要额外图例。
//
// 为什么是 SVG 而不是 Icon 里的符号：Icon 是 24×24 的既有点阵，
// 这里两个形态差别只在"叠一层"，用内联 SVG 两行就能表达，加进 Icon 反而要改图标生成器。
export function TabPagesBadge(props: {
  pages: number;
  onClick: (e: React.MouseEvent) => void;
  /** 只读快照标签不显示（它没有工程页表） */
  hidden?: boolean;
}) {
  const { pages, onClick, hidden } = props;
  if (hidden) return null;
  const multi = pages > 1;
  return (
    <button
      className={'tab-pages-badge' + (multi ? ' is-multi' : ' is-single')}
      data-pages={multi ? 'multi' : 'single'}
      onClick={(e) => { e.stopPropagation(); onClick(e); }}
      title={multi
        ? `多页项目：${pages} 页（一个工程里放多页，导出时每页一个 HTML）`
        : '单页项目（点一下可以转成多页项目）'}
    >
      <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
        {multi && (
          <>
            {/* 后面那张错位的纸：只画左上两条边，避免和前面那张糊成一团 */}
            <path d="M4.4 1.6h5.1a2 2 0 0 1 2 2v5.1" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
            <path d="M1.6 4.4h5.1a1.4 1.4 0 0 1 1.4 1.4v5.1a1.4 1.4 0 0 1-1.4 1.4H1.6z" fill="none" stroke="currentColor" strokeWidth="1.1" />
          </>
        )}
        {!multi && (
          <rect x="1.9" y="1.9" width="9.2" height="9.2" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.1" />
        )}
      </svg>
      {multi && <span className="tab-pages-num">{pages}</span>}
    </button>
  );
}