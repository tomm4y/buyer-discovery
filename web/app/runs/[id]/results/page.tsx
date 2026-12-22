import { Suspense } from "react";
import { ResultsView } from "@/components/ResultsView";

export default function ResultsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading results…</p>}>
      <ResultsView />
    </Suspense>
  );
}
