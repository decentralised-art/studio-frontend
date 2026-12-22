import { clearToken, getToken, setToken } from "$lib/auth/session";
import { amount, developerApi } from "$lib/developer/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("Developer API", () => {
  const mock = vi.fn<typeof fetch>();
  const controller = new AbortController();
  beforeEach(() => {
    vi.stubGlobal("fetch", mock);
    setToken("mock.session");
  });
  afterEach(() => {
    mock.mockReset();
    clearToken();
    vi.unstubAllGlobals();
  });
  it("uses a Services bearer and does not persist the one-time response", async () => {
    const secret = "local-read-key";
    mock.mockResolvedValueOnce(Response.json({ key: { id: "k" }, secret }));
    const api = developerApi(controller.signal);
    const key = { name: "Fixture", scopes: ["read" as const], daily_cu: 3, monthly_cu: 30 };
    expect((await api.issue("p", key)).secret).toBe(secret);
    const [url, init] = mock.mock.calls[0];
    expect(String(url)).toBe(location.origin + "/services/developer/projects/p/keys");
    expect(init).toMatchObject({
      method: "POST",
      body: JSON.stringify(key),
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      headers: { Authorization: "Bearer mock.session" },
    });
    expect(JSON.stringify(localStorage)).not.toContain(secret);
    expect(JSON.stringify(sessionStorage)).not.toContain(secret);
  });
  it("checks project permissions independently of login", async () => {
    const api = developerApi(controller.signal);
    mock
      .mockResolvedValueOnce(Response.json({ error: "access_denied" }, { status: 403 }))
      .mockResolvedValueOnce(new Response("", { status: 401 }));
    await expect(api.revoke("p", "k")).rejects.toThrow("role");
    expect(getToken()).toBe("mock.session");
    await expect(api.projects()).rejects.toThrow("401");
    expect(getToken()).toBeNull();
  });
  it("drops late responses and never sends an old action with a newer session", async () => {
    const api = developerApi(controller.signal);
    mock.mockImplementationOnce(async () => {
      setToken("second.session");
      return Response.json({ secret: "old-secret" });
    });
    await expect(api.rotate("p", "k")).rejects.toThrow("session changed");
    await expect(api.revoke("p", "k")).rejects.toThrow("session changed");
    expect(mock).toHaveBeenCalledTimes(1);
    expect(getToken()).toBe("second.session");
  });
  it("validates paths, report months and exact micro-dollar formatting", async () => {
    const api = developerApi(controller.signal);
    expect(() => api.report("p", "2026-13")).toThrow();
    expect(() => api.csv("../q", "2026-11")).toThrow();
    expect(() => api.revoke("p", "..")).toThrow();
    expect(mock).not.toHaveBeenCalled();
    mock.mockResolvedValueOnce(new Response("day,cu\n"));
    await api.csv("p", "2026-11");
    expect(String(mock.mock.calls[0][0])).toBe(
      location.origin + "/services/developer/projects/p/usage.csv?month=2026-11",
    );
    expect(amount(2)).toBe("$0.000002");
    expect(amount(1_000_003)).toBe("$1.000003");
  });
});
