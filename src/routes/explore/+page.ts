import { base } from "$app/paths";
import { inspectorTabs } from "$lib/site/navigation";
import { redirect } from "@sveltejs/kit";
import type { PageLoad } from "./$types";

// Resolve old Explorer links before rendering. The inspector fetches its data on mount.
export const ssr = true;

export const load: PageLoad = ({ url }) => {
  const params = url.searchParams;
  if (
    params.get("view") === "graph" ||
    params.has("address") ||
    params.has("chain") ||
    inspectorTabs.some((tab) => tab.toLowerCase() === params.get("tab"))
  ) {
    return;
  }
  redirect(307, `${base}/${url.search}`);
};
