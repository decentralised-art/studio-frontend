import { asset } from "$app/paths";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account, Work } from "../src/lib/discovery/network";
import {
  bindProfiles,
  emptyProfiles,
  loadProfiles,
  profileFor,
  setFollowing,
} from "../src/lib/discovery/profiles";

vi.mock("$app/environment", () => ({ browser: true, building: false, dev: false }));

const self = "0x" + "ab".repeat(20);
const peer = "0x" + "cd".repeat(20);
const stranger = "0x" + "ef".repeat(20);
const mixed = "0x" + "Cd".repeat(20);
const signal = () => new AbortController().signal;
const me = {
  id: self,
  status: "active",
  display_name: "Mira",
  profile_json: { public: { followed_user_addresses: [stranger] } },
};
const user = {
  id: mixed,
  status: "active",
  display_name: "Nico",
  profile_json: { public: { avatar_url: "/avatars/jun.svg", chain_source_addresses: [stranger] } },
};
const tokenKey = "hypermusic_token";
const directory = "/services/users?limit=32&page=0";
const paths = () => ({
  [directory]: [self, mixed],
  ["/services/users/" + peer]: user,
  ["/services/users/" + self]: me,
  "/services/auth/me": me,
  "/services/social/following": [],
  "/services/social/followers": [mixed, peer],
});

function services(
  data: Record<string, unknown>,
  action?: (path: string, init: RequestInit) => Response | undefined,
) {
  const mock = vi.fn(async (path: string, init: RequestInit) => {
    const special = action?.(path, init);
    if (special) return special;
    return path in data ? Response.json(data[path]) : new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
function work(account: Account): Work {
  return {
    id: "work",
    kind: "contract",
    name: "B",
    href: "/",
    detail: "",
    text: "b",
    links: [],
    account,
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});
describe("Services-backed Explorer accounts", () => {
  it("hydrates a public ID directory without sending credentials and binds canonical IDs only", async () => {
    const mock = services(paths());
    const profiles = await loadProfiles(signal(), [stranger]);
    expect(profiles.viewer).toBeUndefined();
    expect(profiles.canFollow).toBe(false);
    expect(profiles.users).toContainEqual({
      id: peer,
      label: "Nico",
      avatar: asset("/avatars/jun.svg"),
    });
    const deployer = work({
      id: "evm:31337:" + mixed,
      label: "Wallet",
      identity: mixed,
      role: "Deployer",
    });
    const world = work({
      id: "user:" + mixed,
      label: "Wallet",
      identity: mixed,
      role: "World owner",
    });
    const alias = work({
      id: "user:" + peer,
      label: "Wallet",
      identity: stranger,
      role: "PT owner",
    });
    const bound = bindProfiles([deployer, world, alias], profiles);
    expect(bound[0].account).toEqual({
      id: "user:" + peer,
      label: "Nico",
      identity: mixed,
      role: "Deployer",
    });
    expect(bound[0].text).toContain("nico");
    expect(bound[1].account?.role).toBe("World owner");
    expect(bound[1].account?.id).toBe(bound[0].account?.id);
    expect(bound[2]).toBe(alias);
    expect(profileFor(alias.account, profiles)).toBeUndefined();
    expect(
      profileFor({ id: "user:" + peer, label: "x", role: "Publisher" }, profiles),
    ).toBeUndefined();
    await expect(setFollowing(profiles, peer, true, signal())).rejects.toThrow("Sign in");
    expect(mock).toHaveBeenCalledTimes(3);
    for (const [path, init] of mock.mock.calls) {
      expect(path).toMatch(/^\/services\/users/);
      expect(init).toMatchObject({
        credentials: "omit",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
      });
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
    }
  });

  it("keeps viewer and reads backend follows after both mutations, independent of profile JSON", async () => {
    localStorage.setItem(tokenKey, "fixture");
    const data = paths();
    const follows: string[] = [];
    const mock = services(data, (path, init) => {
      if (path === "/services/social/following") return Response.json(follows);
      if (init.method === "POST") {
        expect(JSON.parse(String(init.body))).toEqual({ followed_id: peer });
        if (path === "/services/social/follow") follows.push(mixed);
        else if (path === "/services/social/unfollow") follows.pop();
        else throw Error("Unexpected route");
        return new Response(null, { status: 204 });
      }
    });
    const first = await loadProfiles(signal());
    expect(first.viewer?.label).toBe("Mira");
    expect(first.following).toEqual([]);
    expect(first.followers).toEqual([peer]);
    expect(first.canFollow).toBe(true);
    await expect(setFollowing(first, self, true, signal())).rejects.toThrow("another");
    await expect(setFollowing(first, stranger, true, signal())).rejects.toThrow("another");
    const next = await setFollowing(first, mixed, true, signal());
    expect(next.following).toEqual([peer]);
    expect(first.following).toEqual([]);
    expect((await loadProfiles(signal())).following).toEqual([peer]);
    expect((await setFollowing(next, peer, false, signal())).following).toEqual([]);
    expect(mock.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(2);
    for (const [path, init] of mock.mock.calls) {
      expect(new Headers(init.headers).get("Authorization")).toBe(
        path.startsWith("/services/users") ? null : "Bearer fixture",
      );
    }
    expect(localStorage.length).toBe(1);
  });

  it("rejects foreign avatars, inactive profiles and returned IDs that differ from the requested address", async () => {
    services({
      ...paths(),
      [directory]: [peer, self, stranger],
      ["/services/users/" + peer]: {
        ...user,
        profile_json: { public: { avatar: "https://example.invalid/avatar.png" } },
      },
      ["/services/users/" + self]: { ...me, status: "deleted" },
      ["/services/users/" + stranger]: me,
    });
    expect((await loadProfiles(signal())).users).toEqual([{ id: peer, label: "Nico" }]);
  });

  it("still resolves work and followed addresses if the directory is offline", async () => {
    localStorage.setItem(tokenKey, "fixture");
    const mock = services({ ...paths(), "/services/social/following": [peer] }, (path) =>
      path === directory ? new Response(null, { status: 503 }) : undefined,
    );
    const profiles = await loadProfiles(signal(), [peer, "invalid", peer]);
    expect(profiles.users.map((p) => p.id)).toEqual([self, peer]);
    expect(profiles.following).toEqual([peer]);
    expect(mock.mock.calls.filter(([url]) => url.startsWith("/services/users/"))).toHaveLength(1);
    expect(profiles.issues).toContain("Account directory unavailable.");
  });

  it("blocks writes when the list is unavailable and does not invent an empty collection", async () => {
    localStorage.setItem(tokenKey, "fixture");
    const mock = services({ ...paths(), "/services/social/following": {} });
    const result = await loadProfiles(signal());
    expect(result.canFollow).toBe(false);
    expect(result.issues).toContain("Following list unavailable.");
    await expect(setFollowing(result, peer, true, signal())).rejects.toThrow();
    expect(mock.mock.calls.some(([, init]) => init.method === "POST")).toBe(false);
  });

  it("rejects a stale viewer and a session switched during the /me check before posting", async () => {
    localStorage.setItem(tokenKey, "fixture");
    services(paths());
    const current = await loadProfiles(signal());
    const stale = services({ ...paths(), "/services/auth/me": user });
    await expect(setFollowing(current, peer, true, signal())).rejects.toThrow("changed");
    expect(stale).toHaveBeenCalledTimes(1);
    const switched = services(paths(), (path) => {
      if (path === "/services/auth/me") localStorage.setItem(tokenKey, "new");
      return undefined;
    });
    await expect(setFollowing(current, peer, true, signal())).rejects.toThrow("changed");
    expect(switched).toHaveBeenCalledTimes(1);
  });

  it("expires only the session that actually failed and discards private data on account changes", async () => {
    for (const change of [true, false]) {
      localStorage.setItem(tokenKey, "fixture");
      services(paths(), (path) => {
        if (path === "/services/auth/me") {
          if (change) localStorage.setItem(tokenKey, "new");
          return new Response(null, { status: 401 });
        }
      });
      const result = await loadProfiles(signal());
      expect(result.viewer).toBeUndefined();
      expect(result.following).toEqual([]);
      expect(result.canFollow).toBe(false);
      expect(localStorage.getItem(tokenKey)).toBe(change ? "new" : null);
    }
  });

  it("does not report success until the server confirms the change", async () => {
    localStorage.setItem(tokenKey, "fixture");
    services(paths(), (_, init) =>
      init.method === "POST" ? new Response(null, { status: 204 }) : undefined,
    );
    const profiles = await loadProfiles(signal());
    await expect(setFollowing(profiles, peer, true, signal())).rejects.toThrow("Refresh");
    expect(profiles.following).toEqual([]);
  });

  it("sends no requests after cancellation", async () => {
    const mock = services(paths());
    const controller = new AbortController();
    controller.abort();
    await expect(loadProfiles(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      setFollowing(emptyProfiles(), peer, true, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mock).not.toHaveBeenCalled();
  });
});
