// 越界箭头图标（v0.4.7 第 23 批）
//
// 用户反馈：不要再依赖字体里的「↑」字符（不同机器字形/大小/基线不一致），改成纯 SVG。
// 造型仍是「↑」：一根竖杆 + 人字形箭头，颜色跟随时按钮的 currentColor（选中橙 #f97316），
// 方向由按钮上的 data-bc-sel-arrow 旋转。按钮自带 drop-shadow 光晕，SVG 透明的部分不参与投影。
export function SelArrowIcon() {
  return (
    <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false">
      <path
        d="M32 54V10M12 29 32 9 52 29"
        fill="none"
        stroke="currentColor"
        strokeWidth="8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
