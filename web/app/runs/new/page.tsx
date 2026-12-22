import { Suspense } from "react";
import { NewRunForm } from "@/components/NewRunForm";

export default function NewRunPage() {
  // the form reads ?from=<run id> (Duplicate), which needs a Suspense boundary
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
      <NewRunForm />
    </Suspense>
  );
}
