// Shared tooltip box: the value leads (strong), the label follows (secondary).
export function TooltipBox({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="max-w-xs rounded-md px-3 py-2 text-xs shadow-md"
      style={{ background: "var(--chart-surface)", border: "1px solid var(--border)", color: "var(--chart-ink)" }}
    >
      {children}
    </div>
  );
}

export function TooltipValue({ value, label }: { value: React.ReactNode; label: React.ReactNode }) {
  return (
    <div>
      <div className="text-sm font-semibold">{value}</div>
      <div style={{ color: "var(--chart-ink-2)" }}>{label}</div>
    </div>
  );
}

// recharts passes these to custom tooltip content
export interface TooltipRenderProps {
  active?: boolean;
  payload?: readonly { payload?: unknown }[];
}

/** The data row under the pointer, or null when the tooltip shouldn't show. */
export function hoveredRow<T>({ active, payload }: TooltipRenderProps): T | null {
  if (!active || !payload?.length || !payload[0].payload) return null;
  return payload[0].payload as T;
}

export const AXIS_TICK = { fill: "var(--chart-ink-2)", fontSize: 12 };
