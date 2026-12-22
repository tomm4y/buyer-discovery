import { redirect } from "next/navigation";

// the dashboard's home is the run history
export default function Home() {
  redirect("/runs");
}
