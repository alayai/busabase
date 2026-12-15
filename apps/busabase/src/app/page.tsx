import { redirect } from "next/navigation";
import { buildDashboardUrl } from "~/lib/dashboard-routes";

export default function HomePage() {
  redirect(process.env.ONTOLOGY_LOCAL === "1"||process.env.ONTOLOGY_TEAM==="1" ? "/ontology" : buildDashboardUrl("/home"));
}
