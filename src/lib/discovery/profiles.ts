import type { ServicesUserRecord } from "$lib/auth/api";
import { clearToken, getToken } from "$lib/auth/session";
import { short } from "$lib/explorer/model";
import {
  getServicesUserNickname,
  normalizeAuthorAddress,
  resolveServicesUserAvatarUrl,
} from "$lib/social/authorLabels";
import { buildServicesApiUrl } from "$lib/url/url";
import type { Account, Work } from "./network";

export type Profile = { id: string; label: string; avatar?: string };
export type Profiles = {
  users: Profile[];
  viewer?: Profile;
  following: string[];
  followers: string[];
  canFollow: boolean;
  issues: string[];
};
export const emptyProfiles = (): Profiles => ({
  users: [],
  following: [],
  followers: [],
  canFollow: false,
  issues: [],
});

const DIRECTORY_SIZE = 32;
const PAGE_HINTS = 48;
const CONCURRENCY = 4;
const invalidSession = "Sign in again to update your follows.";
const sessionChanged = "The active account changed. Refresh your follows.";

function token(): string | null {
  try {
    return getToken() || null;
  } catch {
    return null;
  }
}
function address(value: unknown): string {
  return typeof value === "string" ? normalizeAuthorAddress(value) : "";
}

// In Services a UserId is a wallet address. Only the server's canonical ID
// establishes a match. Profile JSON aliases are assertions made by users.
function profile(payload: unknown, expected?: string): Profile | undefined {
  if (!payload || typeof payload !== "object") return;
  const record = ("user" in payload ? payload.user : payload) as ServicesUserRecord;
  const id = address(record?.id);
  if (!id || (expected && id !== expected) || record.status !== "active") return;
  const label = getServicesUserNickname(record).slice(0, 100) || short(id);
  const avatar = resolveServicesUserAvatarUrl(record);
  const local = /^\/(?:[\w-]+\/)*avatars\/[\w-]+\.(?:svg|png|jpe?g|webp)$/i.test(avatar);
  return local ? { id, label, avatar } : { id, label };
}

export function profileFor(account: Account | undefined, profiles: Profiles): Profile | undefined {
  const identity = address(account?.identity);
  return identity ? profiles.users.find((p) => p.id === identity) : undefined;
}

export function bindProfiles(works: Work[], profiles: Profiles): Work[] {
  return works.map((work) => {
    const p = profileFor(work.account, profiles);
    if (!work.account || !p) return work;
    return {
      ...work,
      account: { ...work.account, id: "user:" + p.id, label: p.label },
      text: work.text + " " + p.label.toLowerCase() + " " + p.id,
    };
  });
}

// Bind the entire operation to the session checked at /auth/me. In particular,
// never pick up the next account's token while a write is in flight.
async function request(path: string, signal: AbortSignal, session?: string, target?: string) {
  signal.throwIfAborted();
  if (session && token() !== session) throw Error(sessionChanged);
  const headers = new Headers();
  if (session) headers.set("Authorization", "Bearer " + session);
  if (target) headers.set("Content-Type", "application/json");
  const response = await fetch(buildServicesApiUrl(path), {
    signal,
    headers,
    cache: "no-store",
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    ...(target ? { method: "POST", body: JSON.stringify({ followed_id: target }) } : {}),
  });
  signal.throwIfAborted();
  if (session && token() !== session) throw Error(sessionChanged);
  if (
    session &&
    (response.status === 401 ||
      response.status === 403 ||
      (path === "/auth/me" && response.status === 404))
  ) {
    clearToken();
    throw Error(invalidSession);
  }
  if (!response.ok) throw Error("Services unavailable.");
  if (!target) return response.json() as Promise<unknown>;
}

async function socialList(
  path: "/social/followers" | "/social/following",
  signal: AbortSignal,
  session: string,
) {
  const ids = await request(path, signal, session);
  if (!Array.isArray(ids) || ids.some((id) => !address(id))) throw Error("Invalid follow list.");
  return [...new Set(ids.map(address))];
}

async function viewerState(signal: AbortSignal, session: string | null): Promise<Profiles> {
  const state = emptyProfiles();
  if (!session) return state;
  try {
    const me = profile(await request("/auth/me", signal, session));
    if (!me) throw Error(invalidSession);
    state.viewer = me;
    const [following, followers] = await Promise.allSettled([
      socialList("/social/following", signal, session),
      socialList("/social/followers", signal, session),
    ]);
    if (following.status === "fulfilled") {
      state.following = following.value;
      state.canFollow = true;
    } else state.issues.push("Following list unavailable.");
    if (followers.status === "fulfilled") state.followers = followers.value;
    else state.issues.push("Followers unavailable.");
  } catch {
    state.issues.push("Account unavailable.");
  }
  return state;
}

export async function loadProfiles(
  signal: AbortSignal,
  identities: string[] = [],
): Promise<Profiles> {
  signal.throwIfAborted();
  const session = token();
  const timed = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  const [accounts, state] = await Promise.all([
    request("/users?limit=" + DIRECTORY_SIZE + "&page=0", timed).catch(() => null),
    viewerState(timed, session),
  ]);
  signal.throwIfAborted();
  if (token() !== session)
    return { ...emptyProfiles(), issues: [token() ? sessionChanged : invalidSession] };
  const ids = Array.isArray(accounts)
    ? accounts.slice(0, DIRECTORY_SIZE).map(address).filter(Boolean)
    : [];
  if (!Array.isArray(accounts)) state.issues.push("Account directory unavailable.");

  // GET /users returns IDs only. Prefer counts from /social even if directory
  // hydration is incomplete. Keep the work list responsive on large networks.
  if (!Array.isArray(accounts) || accounts.length >= DIRECTORY_SIZE) {
    const priority = [...identities, ...state.following, ...state.followers];
    ids.push(...[...new Set(priority.map(address).filter(Boolean))].slice(0, PAGE_HINTS));
  }
  const pending = [...new Set(ids)].filter((id) => id !== state.viewer?.id);
  const records = new Map<string, Profile>();
  let incomplete = false;
  async function worker() {
    while (pending.length && !timed.aborted && token() === session) {
      const id = pending.shift()!;
      try {
        const user = profile(await request("/users/" + id, timed), id);
        if (user) records.set(id, user);
      } catch {
        if (Array.isArray(accounts) && accounts.some((a) => address(a) === id)) incomplete = true;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, worker));
  signal.throwIfAborted();
  if (token() !== session) {
    return { ...emptyProfiles(), issues: [token() ? sessionChanged : invalidSession] };
  }
  if (incomplete || timed.aborted) state.issues.push("Some account details are unavailable.");
  if (state.viewer) records.set(state.viewer.id, state.viewer);
  state.users = [...records.values()].sort(
    (a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
  );
  return state;
}

export async function setFollowing(
  profiles: Profiles,
  id: string,
  on: boolean,
  signal: AbortSignal,
): Promise<Profiles> {
  signal.throwIfAborted();
  const target = address(id);
  const session = token();
  if (!session || !profiles.viewer || !profiles.canFollow) throw Error(invalidSession);
  if (!target || target === profiles.viewer.id || !profiles.users.some((p) => p.id === target))
    throw Error("Choose another active Services account.");
  const timed = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  let written = false;
  try {
    const me = profile(await request("/auth/me", timed, session));
    if (me?.id !== profiles.viewer.id) throw Error(sessionChanged);
    await request(on ? "/social/follow" : "/social/unfollow", timed, session, target);
    written = true;
    const following = await socialList("/social/following", timed, session);
    signal.throwIfAborted();
    if (token() !== session || following.includes(target) !== on)
      throw Error("Follow change unconfirmed.");
    return { ...profiles, viewer: me, following };
  } catch (error) {
    signal.throwIfAborted();
    if (!token()) throw Error(invalidSession);
    if (token() !== session || (error instanceof Error && error.message === sessionChanged))
      throw Error(sessionChanged);
    throw Error(
      written ? "Refresh to confirm your follow list." : "Could not update your follow list.",
    );
  }
}
