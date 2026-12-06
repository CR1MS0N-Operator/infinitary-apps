/**
 * The mark the Wrapped picture carries (`wrappedDraw.ts`, `mark`) at 16 px,
 * for Wrapped's doors (docs/usage.md, "The December door"): a hexagon with a
 * point on each corner and one in the middle, drawn in the color of the text
 * around it. The picture's inner turned hexagon is left out: at this size it
 * turns the mark into a cog beside the top bar's Settings.
 */
export function WrappedMark({ size = 16 }: { size?: number }) {
  const corners = "8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9";
  const points = `${corners} 8,8`;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" data-wrapped-mark="">
      <polygon
        points={corners}
        fill="none"
        stroke="currentColor"
        strokeWidth={1}
        strokeLinejoin="round"
        opacity={0.7}
      />
      {points.split(" ").map((point) => {
        const [cx, cy] = point.split(",");
        return <circle key={point} cx={cx} cy={cy} r={1.5} fill="currentColor" />;
      })}
    </svg>
  );
}
