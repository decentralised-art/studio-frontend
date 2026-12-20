import { forwardLocal } from "$lib/server/localPlatform";
import type { RequestHandler } from "@sveltejs/kit";

export const GET: RequestHandler = ({ request, params }) =>
  forwardLocal("chain", request, params.path ?? "");
export const HEAD = GET;
export const POST = GET;
