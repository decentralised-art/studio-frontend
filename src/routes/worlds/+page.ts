import { base } from "$app/paths";
import { redirect } from "@sveltejs/kit";

export const ssr = true;

// Keep shared world and score links working from both former gallery URLs.
export const load = ({ url }: { url: URL }) => {
  const params = new URLSearchParams(url.search);
  params.set("kind", "worlds");
  redirect(307, `${base}/?${params}`);
};
