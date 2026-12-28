type ShimmerRowsProps = {
  rows?: number;
  label?: string;
};

const ROW_IDS = ["one", "two", "three", "four", "five", "six", "seven", "eight"] as const;

export function ShimmerRows({ rows = 4, label = "Loading" }: ShimmerRowsProps) {
  const count = Math.max(1, Math.min(8, Math.floor(rows) || 1));
  return (
    <output className="dlb-shimmer-rows" aria-label={label} data-testid="shimmer-rows">
      {ROW_IDS.slice(0, count).map((id) => (
        <span key={id} className="dlb-shimmer-row" aria-hidden="true" />
      ))}
    </output>
  );
}
