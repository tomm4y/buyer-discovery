export function ErrorBox({ error, className = "" }: { error: unknown; className?: string }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div
      role="alert"
      className={`rounded-md border px-3 py-2 text-sm ${className}`}
      style={{ borderColor: "var(--status-critical)", color: "var(--foreground)" }}
    >
      <span style={{ color: "var(--status-critical)", fontWeight: 700 }}>✕ </span>
      {message}
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" }) {
  return (
    <div
      className="rounded-md border px-3 py-2 text-sm"
      style={{ borderColor: tone === "warn" ? "var(--status-warning)" : "var(--border)" }}
    >
      {tone === "warn" && <span style={{ color: "var(--status-warning)", fontWeight: 700 }}>! </span>}
      {children}
    </div>
  );
}
