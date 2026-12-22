// Entirely intercepted. Even static assets are fulfilled from the exported tree.
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
const root = resolve(process.argv[2] ?? "");
await readFile(resolve(root, "developers.html"));
const origin = "http://127.0.0.1:48239";
const args = ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"];
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL || undefined,
  args,
});
try {
  const actor = "0x" + "1".repeat(40);
  const other = "0x" + "2".repeat(40);
  const token = "test.services.session";
  const member = { user_id: actor, role: "owner" };
  const pid = "a".repeat(32);
  const kid = "b".repeat(32);
  const plans = [
    {
      id: "sandbox",
      name: "Sandbox",
      daily_cu: 10000,
      monthly_cu: 100000,
      price_micro_usd: 0,
      max_keys: 3,
      max_members: 3,
    },
    {
      id: "team",
      name: "Team",
      daily_cu: 100000,
      monthly_cu: 1000000,
      price_micro_usd: 2,
      max_keys: 20,
      max_members: 20,
    },
  ];
  let project;
  let members = [member];
  let key;
  let account = { daily_cu: 100000, monthly_cu: 1000000, day_used: 236, month_used: 236 };
  const problems = [];
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const month = now.slice(0, 7);
  const calls = { cu: 236, calls: 8, micro_usd: 472 };
  const page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 1366, height: 850 },
  });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("dialog", async (dialog) => dialog.accept());
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(msg.text());
  });
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const json = (data) => route.fulfill({ json: data });
    try {
      assert.equal(url.origin, origin);
      if (path === "/developers")
        return route.fulfill({ path: resolve(root, "developers.html"), contentType: "text/html" });
      if (/^\/_app\/[a-zA-Z0-9._/-]+$/.test(path) && !path.includes(".."))
        return route.fulfill({ path: resolve(root, path.slice(1)) });
      if (path === "/services/auth/siwe/challenge" && method === "POST") {
        assert.deepEqual(req.postDataJSON(), { address: actor, chain_id: 1, app_origin: origin });
        return json({ message: "offline-fixture" });
      }
      if (path === "/services/auth/siwe/verify" && method === "POST") {
        assert.deepEqual(req.postDataJSON(), {
          message: "offline-fixture",
          signature: "offline-signature",
        });
        return json({ token });
      }
      assert.equal(req.headers().authorization, "Bearer " + token);
      if (path === "/services/auth/logout" && method === "POST") return json({ ok: true });
      if (path === "/services/auth/me") return json({ id: actor });
      const base = "/services/developer/";
      assert(path.startsWith(base));
      const endpoint = path.slice(base.length);
      const projectPath = "projects/" + pid;
      const body = req.postData() ? req.postDataJSON() : undefined;
      if (endpoint === "plans") return json({ plans });
      if (endpoint === "projects") {
        if (method === "POST") {
          assert.deepEqual(body, { name: "Afterimage", plan_id: "sandbox" });
          project = {
            ...body,
            id: pid,
            role: "owner",
            owner_id: actor,
            daily_cu: 10000,
            monthly_cu: 100000,
          };
          return json({ project });
        }
        return json({ projects: project ? [project] : [] });
      }
      if (endpoint === "account" && method === "PATCH") {
        account = { ...account, ...body };
        return json({ account });
      }
      if (endpoint === projectPath) {
        if (method === "PATCH") {
          Object.assign(project, body);
          return json({ project });
        }
        return json({
          project,
          keys: key ? [key] : [],
          members,
          account: project.role === "owner" ? account : null,
        });
      }
      const sub = endpoint.slice(projectPath.length + 1);
      assert(endpoint.startsWith(projectPath + "/"));
      if (sub === "usage") {
        assert.equal(url.searchParams.get("month"), month);
        return json({
          month,
          ...calls,
          simulated: true,
          closed: false,
          tariffs: [{ plan_id: project.plan_id, ...calls }],
          days: [{ day, ...calls }],
          keys: [{ key_id: kid, ...calls }],
        });
      }
      if (sub === "usage.csv")
        return route.fulfill({ body: "day,cu\r\n" + day + ",236\r\n", contentType: "text/csv" });
      if (sub === "audit")
        return json({
          events: [
            {
              actor,
              action: "key.rotated",
              target: kid,
              created_at: Math.trunc(Date.now() / 1000),
            },
          ],
        });
      if (sub === "keys" && method === "POST") {
        assert.deepEqual(body, {
          name: "Studio agent",
          scopes: ["read", "follow"],
          daily_cu: 500,
          monthly_cu: 20000,
        });
        key = {
          ...body,
          id: kid,
          created_by: actor,
          version: 1,
          revoked_at: null,
          created_at: Math.trunc(Date.now() / 1000),
        };
        return json({ key, secret: "fixture-secret-1" });
      }
      if (sub === "keys/" + kid + "/rotate" && method === "POST") {
        key.version++;
        return json({ key, secret: "fixture-secret-2" });
      }
      if (sub === "keys/" + kid + "/revoke" && method === "POST") {
        key.revoked_at = Math.trunc(Date.now() / 1000);
        return json({ ok: true });
      }
      if (sub === "members" && method === "POST") {
        members = [member, body];
        return json({ ok: true });
      }
      if (sub === "members/" + other && method === "DELETE") {
        members = [member];
        return json({ ok: true });
      }
      throw new Error("Unexpected route " + path);
    } catch (error) {
      problems.push(error.message);
      return route.abort();
    }
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  const click = (name) => button(name).click();
  try {
    await page.goto(origin + "/developers");
    await expect(button("Login with MetaMask")).toBeVisible();
    await page.evaluate((wallet) => {
      window.ethereum = {
        request: async ({ method }) => {
          if (method === "eth_requestAccounts") return [wallet];
          if (method === "eth_chainId") return "0x1";
          if (method === "personal_sign") return "offline-signature";
          throw new Error("Unexpected wallet action");
        },
      };
    }, actor);
    await click("Login with MetaMask");
    await click("Proceed to login");
    await label("Project name").fill("Afterimage");
    await click("Create project");
    await click("Plan & limits");
    await label("Account daily CU").fill("45000");
    await click("Save account limits");
    await expect(page.getByText("Account limits saved.")).toBeVisible();
    await expect(label("Account daily CU")).toHaveValue("45000");
    await page.getByRole("combobox", { name: "Plan", exact: true }).selectOption("team");
    await label("Daily CU").fill("20000");
    await click("Save settings");
    await expect(page.getByText("Project settings saved.")).toBeVisible();
    assert.equal(project.plan_id, "team");
    assert.equal(account.daily_cu, 45000);
    await click("API keys");
    await click("New key");
    await label("Key name").fill("Studio agent");
    await label("Daily CU").fill("500");
    await label("Monthly CU").fill("20000");
    await page.getByRole("checkbox").check();
    await click("Create key");
    await expect(page.getByRole("dialog")).toContainText("fixture-secret-1");
    await click("Done");
    await expect(page.getByText("fixture-secret-1")).toHaveCount(0);
    await click("Rotate");
    await expect(page.getByRole("dialog")).toContainText("fixture-secret-2");
    await click("Done");
    await expect(page.getByText("fixture-secret-2")).toHaveCount(0);
    assert(
      !(await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage]).includes("fixture-secret"),
      )),
    );
    if (process.argv[3])
      await page.screenshot({ path: resolve(process.argv[3], "keys.png"), fullPage: true });
    await click("Members");
    await label("Services wallet address").fill(other);
    await click("Add member");
    await click("Make editor");
    await expect(button("Make viewer")).toBeVisible();
    assert.equal(members[1].role, "editor");
    await click("Remove");
    await click("Show activity");
    await expect(page.getByText("key.rotated")).toBeVisible();
    await click("Usage & billing");
    await expect(page.getByText("8 calls · 236 CU · $0.000472")).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), click("Download CSV")]);
    assert((await readFile(await download.path(), "utf8")).includes(day + ",236"));
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
    if (process.argv[3])
      await page.screenshot({ path: resolve(process.argv[3], "mobile.png"), fullPage: true });
    await click("API keys");
    await click("Revoke");
    await expect(page.getByText(/Revoked/)).toBeVisible();
    project.role = "viewer";
    await click("Refresh");
    await expect(page.getByText("Team · viewer")).toBeVisible();
    await expect(button("New key")).toHaveCount(0);
    await page.getByRole("button", { name: /^0x1111/ }).click();
    await page.getByRole("menuitem", { name: "Logout" }).click();
    await expect(button("Login with MetaMask")).toBeVisible();
    await expect(page.getByText("Afterimage")).toHaveCount(0);
  } catch (error) {
    console.error(problems);
    console.error((await page.locator("body").innerText()).slice(0, 1300));
    throw error;
  }
  assert.deepEqual(problems, []);
  console.log(
    "OK. Offline developer UI, access controls, projects, account and project limits, keys, members, audit, metering, CSV, desktop and mobile.",
  );
} finally {
  await browser.close();
}
