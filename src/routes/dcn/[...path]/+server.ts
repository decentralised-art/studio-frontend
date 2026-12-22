import { serveExplorer } from "$lib/server/dcnBridge";
import { resolveSource } from "$lib/server/dcnSource";
import type { RequestHandler } from "@sveltejs/kit";

export const GET: RequestHandler = ({ request, params }) =>
  serveExplorer(request, params.path ?? "", resolveSource);
export const POST = GET;
