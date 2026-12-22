import { clearToken, getToken } from "$lib/auth/session";
import { buildServicesApiUrl } from "$lib/url/url";

export type Role = "owner" | "editor" | "viewer";
export type Caps = { daily_cu: number; monthly_cu: number };
export type Plan = Caps & {
  id: string;
  name: string;
  price_micro_usd: number;
  max_keys: number;
  max_members: number;
};
export type Project = Caps & {
  id: string;
  name: string;
  role: Role;
  owner_id: string;
  plan_id: string;
};
export type Key = Caps & {
  id: string;
  name: string;
  scopes: ("read" | "follow")[];
  version: number;
  created_by: string;
  created_at: number;
  revoked_at: number | null;
};
export type Event = { actor: string; action: string; target: string; created_at: number };
export type Details = {
  project: Project;
  keys: Key[];
  members: { user_id: string; role: Role }[];
  account: (Caps & { day_used: number; month_used: number }) | null;
};
export type Amount = { cu: number; calls: number; micro_usd: number };
export type Report = Amount & {
  month: string;
  simulated: true;
  closed: boolean;
  tariffs: (Amount & { plan_id: string })[];
  days: (Amount & { day: string })[];
  keys: (Amount & { key_id: string })[];
};
type Issued = { key: Key; secret: string };
export const units = (cu: number) => cu.toLocaleString("en-US");
export const amount = (micro: number) => "$" + (micro / 1_000_000).toFixed(6);
export const utcMonth = () => new Date().toISOString().slice(0, 7);
export const utcDay = () => new Date().toISOString().slice(0, 10);

function id(value: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error("Invalid identifier.");
  return value;
}

function reportQuery(project: string, month: string, csv = false) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Choose a month.");
  return `/projects/${id(project)}/usage${csv ? ".csv" : ""}?month=${month}`;
}

// Keep key material on the Studio origin. A 403 can be a valid session with
// insufficient project permissions. Only a 401 ends this Services session.
export function developerApi(signal: AbortSignal) {
  const token = getToken();
  function checkSession() {
    signal.throwIfAborted();
    if (!token || token !== getToken()) throw new Error("Your session changed. Sign in again.");
  }
  async function request<T>(path: string, method = "GET", body?: unknown, csv = false): Promise<T> {
    checkSession();
    const url = new URL(buildServicesApiUrl(path), location.origin);
    if (url.origin !== location.origin)
      throw new Error("The developer panel requires a same-origin Services endpoint.");
    const result = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: {
        Authorization: "Bearer " + token,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      method,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
    });
    checkSession();
    if (!result.ok) {
      if (result.status === 401) clearToken();
      const payload = await result.json().catch(() => null);
      const messages: Record<string, string> = {
        invalid_input:
          "Check names, addresses and limits. Daily limits cannot exceed monthly limits.",
        not_found:
          "This resource is unavailable. Check your project access or the account address.",
        access_denied: "Your current role does not allow this action.",
        meter_unavailable: "Usage data is temporarily unavailable. Try refreshing in a moment.",
        plan_limit: "This action exceeds your plan. Review the project limits.",
      };
      const message = messages[payload?.error] ?? payload?.message;
      throw new Error(
        typeof message === "string"
          ? message
          : `Services rejected this request (HTTP ${result.status}).`,
      );
    }
    const value = csv ? await result.blob() : await result.json();
    checkSession();
    return value;
  }
  const projects = "/developer/projects";
  const project = (pid: string) => projects + "/" + id(pid);
  return {
    adjust: (caps: Caps) => request("/developer/account", "PATCH", caps),
    audit: (pid: string) => request<{ events: Event[] }>(project(pid) + "/audit"),
    me: () => request<{ id: string }>("/auth/me"),
    plans: () => request<{ plans: Plan[] }>("/developer/plans"),
    projects: () => request<{ projects: Project[] }>(projects),
    create: (name: string) =>
      request<{ project: Project }>(projects, "POST", { name, plan_id: "sandbox" }),
    details: (pid: string) => request<Details>(project(pid)),
    update: (pid: string, data: Caps & { plan_id: string; name: string }) =>
      request<{ project: Project }>(project(pid), "PATCH", data),
    issue: (pid: string, data: Caps & { name: string; scopes: Key["scopes"] }) =>
      request<Issued>(project(pid) + "/keys", "POST", data),
    rotate: (pid: string, kid: string) =>
      request<Issued>(project(pid) + "/keys/" + id(kid) + "/rotate", "POST"),
    revoke: (pid: string, kid: string) =>
      request(project(pid) + "/keys/" + id(kid) + "/revoke", "POST"),
    add: (pid: string, user_id: string, role: Exclude<Role, "owner">) =>
      request(project(pid) + "/members", "POST", { user_id, role }),
    remove: (pid: string, uid: string) => request(project(pid) + "/members/" + id(uid), "DELETE"),
    report: (pid: string, month: string) => request<Report>("/developer" + reportQuery(pid, month)),
    csv: (pid: string, month: string) =>
      request<Blob>("/developer" + reportQuery(pid, month, true), "GET", undefined, true),
  };
}
