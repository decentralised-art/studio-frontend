import { env } from "node:process";

export function load() {
  const live = env.DCN_SEPOLIA_READ === "1";
  const demo = env.DCN_DEMO === "1";
  return {
    live,
    demo,
    localOnly: demo || live,
    hasPT: !live && (!demo || Boolean(env.DCN_LOCAL_PT_URL)),
  };
}
