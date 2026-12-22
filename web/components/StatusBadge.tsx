import type { RunStatus, StageStatus } from "@/lib/types";

type Status = RunStatus | StageStatus;

// status color always comes with an icon and a word, never color alone
const STYLES: Record<Status, { icon: string; color: string; label: string }> = {
  queued: { icon: "○", color: "var(--muted)", label: "Queued" },
  waiting: { icon: "○", color: "var(--muted)", label: "Waiting" },
  running: { icon: "●", color: "var(--accent)", label: "Running" },
  done: { icon: "✓", color: "var(--status-good)", label: "Done" },
  failed: { icon: "✕", color: "var(--status-critical)", label: "Failed" },
  skipped: { icon: "–", color: "var(--muted)", label: "Skipped" },
  cancelled: { icon: "■", color: "var(--status-serious)", label: "Cancelled" },
  stale: { icon: "!", color: "var(--status-warning)", label: "Needs re-run" },
};

export function StatusBadge({ status, className = "" }: { status: Status; className?: string }) {
  const style = STYLES[status] ?? STYLES.waiting;
  return (
    <span className={`inline-flex items-center gap-1 text-xs whitespace-nowrap ${className}`}>
      <span
        aria-hidden
        className={status === "running" ? "animate-running" : ""}
        style={{ color: style.color, fontWeight: 700 }}
      >
        {style.icon}
      </span>
      <span>{style.label}</span>
    </span>
  );
}
