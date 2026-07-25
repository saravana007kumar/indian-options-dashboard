"use client";

/** Recharts Bar custom shape for OHLC candles (dataKey = hl: [low, high]). */
export function CandlestickShape(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: {
    open: number;
    high: number;
    low: number;
    close: number;
  };
}) {
  const { x = 0, y = 0, width = 0, height = 0, payload } = props;
  if (!payload) return null;

  const { open, high, low, close } = payload;
  const isUp = close >= open;
  const color = isUp ? "#22c55e" : "#f43f5e";
  // Cap slot width so sparse sessions (few bars) don't stretch candles across the pane
  const MAX_SLOT = 14;
  const slot = Math.min(width, MAX_SLOT);
  const cx = x + width / 2;
  const bodyWidth = Math.max(Math.min(slot * 0.72, 10), 3);
  const wickWidth = Math.max(1.25, Math.min(2, slot * 0.12));

  // Flat or sub-pixel bar: still draw a visible doji at mid-slot
  if (height < 3 || high === low) {
    const cy = height > 0 ? y + height / 2 : y;
    return (
      <g>
        <line
          x1={cx}
          y1={cy - 5}
          x2={cx}
          y2={cy + 5}
          stroke={color}
          strokeWidth={wickWidth}
        />
        <rect
          x={cx - bodyWidth / 2}
          y={cy - 2}
          width={bodyWidth}
          height={4}
          fill={color}
          stroke={color}
        />
      </g>
    );
  }

  const span = high - low;
  const openY = y + ((high - open) / span) * height;
  const closeY = y + ((high - close) / span) * height;
  const bodyTop = Math.min(openY, closeY);
  const bodyHeight = Math.max(Math.abs(closeY - openY), 2);

  return (
    <g>
      <line
        x1={cx}
        y1={y}
        x2={cx}
        y2={y + height}
        stroke={color}
        strokeWidth={wickWidth}
      />
      <rect
        x={cx - bodyWidth / 2}
        y={bodyTop}
        width={bodyWidth}
        height={bodyHeight}
        fill={color}
        stroke={color}
      />
    </g>
  );
}

export function ChartTypeToggle({
  value,
  onChange,
}: {
  value: "line" | "candle";
  onChange: (v: "line" | "candle") => void;
}) {
  return (
    <div className="flex rounded-md border border-terminal-border p-0.5 text-xs">
      <button
        type="button"
        onClick={() => onChange("line")}
        className={`rounded px-2 py-1 font-medium ${
          value === "line" ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
        }`}
      >
        Line
      </button>
      <button
        type="button"
        onClick={() => onChange("candle")}
        className={`rounded px-2 py-1 font-medium ${
          value === "candle" ? "bg-zinc-700 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
        }`}
      >
        Candle
      </button>
    </div>
  );
}
