import { base } from "$app/paths";
import { redirect } from "@sveltejs/kit";
import { env } from "node:process";

export function load() {
  if (env.DCN_LOCAL_DEMAND_CLIENT) redirect(307, base + "/explore?view=graph&chain=1");
  const live = env.DCN_SEPOLIA_READ === "1";
  const demo = env.DCN_DEMO === "1";
  const demoLogin = demo && !live && env.DCN_DEMO_SERVICES === "1";
  const publisher =
    demoLogin && /^0x[0-9a-f]{40}$/i.test(env.DCN_DEMO_PUBLISHER || "")
      ? env.DCN_DEMO_PUBLISHER?.toLowerCase()
      : "";
  return {
    demoLogin,
    publisher: publisher || "",
    live,
    demo,
    localOnly: demo || live,
    hasPT: !live && (!demo || Boolean(env.DCN_LOCAL_PT_URL)),
  };
}
