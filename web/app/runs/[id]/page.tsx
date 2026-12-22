import { Suspense } from "react";
import { LiveRun } from "@/components/LiveRun";

export default function RunPage() {
  // the run id comes from the URL (/runs/42), read on the client inside this boundary
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading run…</p>}>
      <LiveRun />
    </Suspense>
  );
}
