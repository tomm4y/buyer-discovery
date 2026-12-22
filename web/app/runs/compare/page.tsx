import { Suspense } from "react";
import { CompareRuns } from "@/components/CompareRuns";

export default function ComparePage() {
  // reads ?a=<run id>&b=<run id>
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
      <CompareRuns />
    </Suspense>
  );
}
