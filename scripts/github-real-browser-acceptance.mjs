import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const repository = String(process.env.YARDHUB_DATA_REPOSITORY || "").trim();
const token = String(process.env.YARDHUB_DATA_TOKEN || "").trim();
const branch = String(process.env.YARDHUB_DATA_BRANCH || "").trim();
if (!repository || !token) throw new Error("Real browser acceptance requires YARDHUB_DATA_REPOSITORY and YARDHUB_DATA_TOKEN.");
const [owner, repo, ...extra] = repository.split("/");
if (!owner || !repo || extra.length) throw new Error("YARDHUB_DATA_REPOSITORY must be owner/repo.");
if ((owner + "/" + repo).toLowerCase() === "aka30art/downtime" ||
    (owner + "/" + repo).toLowerCase() === "aka30art/downtimeui") {
  throw new Error("Protected DOWNTIME and application-source repositories are forbidden test targets.");
}

const root = path.resolve(".");
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.resolve(root, "." + pathname);
    if (!file.startsWith(root + path.sep) && file !== root) throw new Error("Path outside workspace");
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const contexts = [];
const probeId = "yardhub-browser-acceptance-" + globalThis.crypto.randomUUID();
const secondId = probeId + "-second";
const staleId = probeId + "-stale";
let committed = false;
let pageA, pageB;
let acceptanceBranch = null;
const apiHeaders = {
  Accept: "application/vnd.github+json",
  Authorization: "Bearer " + token,
  "X-GitHub-Api-Version": "2022-11-28",
  "Content-Type": "application/json"
};
const apiBase = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
const staffRoleId = globalThis.crypto.randomUUID();
const fixtureSuffix = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
const staffViewerA = { username: "HUBVIEWA" + fixtureSuffix, pin: "2468", userId: globalThis.crypto.randomUUID(), staffId: globalThis.crypto.randomUUID() };
const staffViewerB = { username: "HUBVIEWB" + fixtureSuffix, pin: "1357", userId: globalThis.crypto.randomUUID(), staffId: globalThis.crypto.randomUUID() };
const pinHash = async (pin, salt) => {
  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(salt), iterations: 150000, hash: "SHA-256" },
    key,
    256
  );
  return Buffer.from(bits).toString("hex");
};

try {
  const metadataResponse = await fetch(apiBase, { headers: apiHeaders });
  const metadata = await metadataResponse.json();
  assert.equal(metadataResponse.ok, true, "The configured private YARDHUB data repository must be readable.");
  assert.equal(metadata.private, true, "Browser acceptance target must be private.");
  assert.equal(metadata.archived, false, "Browser acceptance target must be writable.");
  assert.equal(metadata.permissions?.push, true, "Browser acceptance token must have repository write access.");
  const sourceBranch = branch || metadata.default_branch || "main";
  const sourceRefResponse = await fetch(
    apiBase + "/git/ref/heads/" + sourceBranch.split("/").map(encodeURIComponent).join("/"),
    { headers: apiHeaders }
  );
  const sourceRef = await sourceRefResponse.json();
  assert.equal(sourceRefResponse.ok, true, "The configured YARDHUB data branch must exist.");
  acceptanceBranch = "yardhub-browser-acceptance-" + globalThis.crypto.randomUUID().replace(/-/g, "");
  const createBranchResponse = await fetch(apiBase + "/git/refs", {
    method: "POST",
    headers: apiHeaders,
    body: JSON.stringify({ ref: "refs/heads/" + acceptanceBranch, sha: sourceRef.object.sha })
  });
  assert.equal(createBranchResponse.ok, true, "A disposable browser-acceptance branch must be created.");
  async function observeGitHubNativeSettingsApi(page) {
    // Re-install after every GitHub connection/reconnection because the edge
    // runtime replaces window.fetch when it is activated.
    await page.evaluate(() => {
      const edgeFetch = window.fetch.bind(window);
      window.__yardhubSettingsApiResponses = [];
      window.fetch = async (...args) => {
        const input = args[0];
        const url = String(input?.url || input || "");
        let requestBody = args[1]?.body || "";
        if (!requestBody && input instanceof Request) {
          try { requestBody = await input.clone().text(); } catch {}
        }
        let action = "";
        try { action = JSON.parse(requestBody || "{}").action || ""; } catch {}
        const response = await edgeFetch(...args);
        if (url.includes("yard-hub-settings-api")) {
          const body = await response.clone().json().catch(() => null);
          window.__yardhubSettingsApiResponses.push({ action, status: response.status, body, url });
        }
        return response;
      };
    });
  }

  for (let i = 0; i < 2; i += 1) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    contexts.push(context);
    const page = await context.newPage();
    // The GitHub-native edge runtime replaces window.fetch after connection.
    // Keep only page-error diagnostics in the pre-bootstrap init script; API
    // observation is installed after the virtual edge fetch has been published.
    await page.addInitScript(() => {
      window.__yardhubSettingsApiResponses = [];
      window.__yardhubAcceptancePageErrors = [];
      window.addEventListener("error", event => {
        window.__yardhubAcceptancePageErrors.push(String(event.message || event.error?.message || "window error"));
      });
      window.addEventListener("unhandledrejection", event => {
        window.__yardhubAcceptancePageErrors.push(String(event.reason?.message || event.reason || "unhandled rejection"));
      });
    });
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.__acceptanceErrors = pageErrors;
    await page.goto("http://127.0.0.1:" + address.port + "/yardhub/runtime/index.html", { waitUntil: "networkidle" });
    await page.locator("#yardhub-github-connect-overlay").waitFor({ state: "visible" });
    await page.locator('#yardhub-github-connect-form [name="owner"]').fill(owner);
    await page.locator('#yardhub-github-connect-form [name="repo"]').fill(repo);
    await page.locator('#yardhub-github-connect-form [name="branch"]').fill(acceptanceBranch);
    await page.locator('#yardhub-github-connect-form [name="token"]').fill(token);
    await page.locator('#yardhub-github-connect-form [type="submit"]').click();
    try {
      await page.locator("#yardhub-github-connect-overlay").waitFor({ state: "hidden", timeout: 60000 });
    } catch {
      const connectionStatus = await page.locator("[data-yardhub-github-status]").textContent().catch(() => "");
      const authStatus = await page.locator("#authMsg").textContent().catch(() => "");
      throw new Error("Real browser profile " + (i + 1) + " could not connect to the private repository. Status: " + connectionStatus + "; auth: " + authStatus + "; browser errors: " + pageErrors.join(" | "));
    }
    await page.waitForFunction(() => window.YARDHUB_GITHUB_CONNECTED === true && !!window.YARDHUB_GITHUB_STORE, null, { timeout: 60000 });
    await observeGitHubNativeSettingsApi(page);
    const status = await page.locator("[data-yardhub-github-status]").textContent();
    assert.match(status || "", /Connected to private GitHub data repository/i, "Each independent browser profile must establish a live private-repository connection.");
    if (i === 0) pageA = page;
    else pageB = page;
  }

  // Create two distinct canonical USER identities on the disposable private-data
  // branch. Both receive Management VIEW only; neither receives MANAGE.
  const staffFixtureAccounts = await Promise.all([staffViewerA, staffViewerB].map(async (fixture, index) => {
    const pinSalt = "yardhub-real-browser-" + globalThis.crypto.randomUUID();
    return {
      username: fixture.username,
      displayName: "Browser Acceptance Viewer " + (index === 0 ? "A" : "B"),
      tier: "USER",
      enabled: true,
      status: "ACTIVE",
      userId: fixture.userId,
      staffId: fixture.staffId,
      yardRoleId: staffRoleId,
      pinSalt,
      pinHash: await pinHash(fixture.pin, pinSalt)
    };
  }));
  const staffPermissions = ["SCPL", "R&M", "Management", "SCFL", "Traffic"].map(department => ({
    id: globalThis.crypto.randomUUID(),
    yard_role_id: staffRoleId,
    department,
    can_view: department === "Management",
    can_enter: false,
    can_edit: false,
    can_manage: false
  }));
  const fixtureCommit = await pageA.evaluate(async ({ roleId, accounts, permissions }) => {
    const store = window.YARDHUB_GITHUB_STORE;
    const current = await store.readDatabase();
    const committed = await store.transactDatabase({
      expectedRevision: current.revision,
      actorId: "REAL-BROWSER-STAFF-ACCEPTANCE",
      operationId: "staff-view-fixture-" + crypto.randomUUID(),
      mutate(tables) {
        const bank = (tables.downtime_central_bank || []).find(row => Number(row.id) === 1);
        if (!bank?.payload || !Array.isArray(bank.payload.users)) throw new Error("Central USER registry is unavailable in the private test repository.");
        bank.payload.users.push(...accounts);
        bank.version = Number(bank.version || 0) + 1;
        bank.updated_at = new Date().toISOString();
        tables.yard_roles ||= [];
        tables.yard_role_department_permissions ||= [];
        tables.yard_role_assignments ||= [];
        tables.yard_roles.push({ id: roleId, name: "BROWSER VIEW ACCEPTANCE", description: "Temporary browser test role", status: "ACTIVE", version: 1, created_at: new Date().toISOString() });
        tables.yard_role_department_permissions.push(...permissions);
        accounts.forEach(account => tables.yard_role_assignments.push({
          id: crypto.randomUUID(),
          user_id: account.userId,
          staff_id: account.staffId,
          yard_role_id: roleId,
          status: "ACTIVE",
          version: 1,
          verified_at: new Date().toISOString()
        }));
      }
    });
    return { revision: committed.revision, commitSha: committed.commitSha };
  }, { roleId: staffRoleId, accounts: staffFixtureAccounts, permissions: staffPermissions });
  assert.ok(fixtureCommit?.revision > 0, "The two temporary canonical VIEW accounts and Management VIEW role must commit to the private test branch.");

  // Re-open each isolated browser profile so central authentication and the
  // settings API must read the freshly committed users and canonical role.
  for (const page of [pageA, pageB]) {
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => window.YARDHUB_GITHUB_CONNECTED === true && !!window.YARDHUB_GITHUB_STORE, null, { timeout: 60000 });
    // A reload destroys the earlier observer and the auto-connect flow installs
    // a fresh edge fetch. Re-wrap it before authenticating either VIEW-only user.
    await observeGitHubNativeSettingsApi(page);
  }
  async function authenticateAndOpenStaff(page, fixture) {
    await page.locator("#centralUsername option[value='" + fixture.username + "']").waitFor({ state: "attached", timeout: 30000 });
    await page.locator("#centralUsername").selectOption(fixture.username);
    // The production PIN field is intentionally read-only; authenticate through its real keypad.
    for (const digit of fixture.pin) {
      await page.locator('.pinpad[data-pinpad="teamPin"] button[data-key="' + digit + '"]').click();
    }
    assert.equal(await page.locator("#teamPin").inputValue(), fixture.pin, "The real PIN keypad must enter the complete test PIN.");
    await page.locator("#unlockBtn").click();
    await page.waitForFunction(() => {
      const hub = document.getElementById("yardHub");
      return !!hub && !hub.hidden;
    }, null, { timeout: 60000 });
    const waitForActionResponse = async action => {
      await page.waitForFunction(actionName =>
        (window.__yardhubSettingsApiResponses || []).some(item => item.action === actionName),
      action, { timeout: 30000 });
      return page.evaluate(actionName =>
        (window.__yardhubSettingsApiResponses || []).find(item => item.action === actionName),
      action);
    };

    await page.evaluate(() => {
      window.__yardhubSettingsApiResponses = [];
      window.dispatchEvent(new Event("yard-hub:shown"));
    });
    let accessResponse;
    try {
      accessResponse = await waitForActionResponse("my-access");
    } catch (error) {
      const diagnostic = await page.evaluate(() => ({
        hasSession: Boolean(window.DowntimeCentral?.session?.token),
        sessionUser: window.DowntimeCentral?.session?.user?.username || null,
        settingsApi: window.YARD_HUB_SETTINGS_API || null,
        hubVisible: Boolean(document.getElementById("yardHub") && !document.getElementById("yardHub").hidden),
        capturedResponses: window.__yardhubSettingsApiResponses || [],
        structureBound: window.__YARDHUB_STAFF_ACCESS_DIAGNOSTICS?.bound ?? null,
        staffAccess: window.__YARDHUB_STAFF_ACCESS_DIAGNOSTICS || null,
        pageErrors: window.__yardhubAcceptancePageErrors || []
      }));
      throw new Error("Timed out waiting for real my-access response for " + fixture.username + ". Runtime diagnostic: " + JSON.stringify(diagnostic) + ". " + error.message);
    }
    assert.equal(accessResponse.status, 200, "The real my-access API response must be HTTP 200 for " + fixture.username + ".");
    const accessBody = accessResponse.body;
    assert.equal(accessBody.canViewStaffUsers, true, "The authenticated user must have Management VIEW.");
    assert.equal(accessBody.canManageStaffUsers, false, "The VIEW-only user must not have Management MANAGE.");

    await page.waitForFunction(() => {
      const tile = document.getElementById("launchStaffManagementBtn");
      return !!tile && !tile.disabled && getComputedStyle(tile).display !== "none";
    }, null, { timeout: 30000 });

    const settingsResponsePromise = waitForActionResponse("settings-state");
    await page.locator("#launchStaffManagementBtn").click();
    const settingsResponse = await settingsResponsePromise;
    assert.equal(settingsResponse.status(), 200, "The real settings-state response must be HTTP 200 for " + fixture.username + ".");
    const settingsBody = await settingsResponse.json();
    assert.ok(settingsBody && typeof settingsBody === "object", "The settings-state response must contain a valid state object.");

    await page.waitForFunction(() => {
      const screen = document.getElementById("yardHubSettingsScreen");
      return !!screen && !screen.hidden;
    }, null, { timeout: 30000 });
    const result = await page.evaluate(() => ({
      homeVisible: !!document.getElementById("yardHubSettingsHome") && !document.getElementById("yardHubSettingsHome").hidden
    }));
    assert.equal(result.homeVisible, true, "The dedicated Staff & Management home must render after the real tile click.");
    console.log("PASS: " + fixture.username + " independently authenticated; my-access and settings-state returned HTTP 200 with Management VIEW=true and MANAGE=false; Staff & Management home rendered.");
  }
  await authenticateAndOpenStaff(pageA, staffViewerA);
  await authenticateAndOpenStaff(pageB, staffViewerB);

  const baselineB = await pageB.evaluate(async () => {
    const result = await window.YARDHUB_GITHUB_STORE.readDatabase();
    return { revision: result.revision, offline: result.offline, tableCount: Object.keys(result.tables).length };
  });
  assert.equal(baselineB.offline, false, "Browser profile B must read the live repository, not its offline cache.");
  assert.equal(baselineB.tableCount, 39, "Browser profile B must receive all 39 YARDHUB tables.");

  const firstCommit = await pageA.evaluate(async id => {
    const store = window.YARDHUB_GITHUB_STORE;
    let lastError = null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const current = await store.readDatabase();
      try {
        const result = await store.transactDatabase({
          expectedRevision: current.revision,
          actorId: "REAL-BROWSER-ACCEPTANCE",
          operationId: id + "-write-a-" + attempt,
          mutate(tables) {
            tables.downtime_reports ||= [];
            if (!tables.downtime_reports.some(row => row.id === id)) {
              tables.downtime_reports.push({ id, title: "Temporary two-browser refresh probe", created_at: new Date().toISOString() });
            }
          }
        });
        return { revision: result.revision };
      } catch (error) {
        lastError = error;
        if (error?.status !== 409 || attempt === 11) {
          throw new Error("Browser A probe commit failed after " + (attempt + 1) + " attempts; last conflict: " + (error?.message || String(error)));
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(500 * (2 ** attempt), 4000)));
      }
    }
    throw lastError || new Error("Browser A could not commit its probe record.");
  }, probeId);
  committed = true;

  await pageB.evaluate(() => {
    window.__yardhubRefreshEvent = null;
    window.addEventListener("yardhub:shared-data-refreshed", event => {
      window.__yardhubRefreshEvent = event.detail || {};
    }, { once: true });
  });
  const refreshed = await pageB.evaluate(async () => {
    const result = await window.YARDHUB_GITHUB_REFRESH();
    return { revision: result.revision, offline: result.offline };
  });
  assert.equal(refreshed.offline, false, "Manual browser refresh must retrieve live GitHub state.");
  assert.ok(refreshed.revision >= baselineB.revision, "Manual refresh must not return an older database revision.");
  const visibleOnB = await pageB.evaluate(async id => {
    const result = await window.YARDHUB_GITHUB_STORE.readDatabase();
    return result.tables.downtime_reports.some(row => row.id === id);
  }, probeId);
  assert.equal(visibleOnB, true, "A real independent browser profile must see browser A's committed record after manual refresh.");
  for (const page of [pageA, pageB]) {
    assert.deepEqual(page.__acceptanceErrors, [], "YARDHUB browser runtime errors: " + page.__acceptanceErrors.join(" | "));
  }

  const staleBaseline = await pageB.evaluate(async () => {
    const result = await window.YARDHUB_GITHUB_STORE.readDatabase();
    return result.revision;
  });
  await pageA.evaluate(async id => {
    const store = window.YARDHUB_GITHUB_STORE;
    const current = await store.readDatabase();
    await store.transactDatabase({
      expectedRevision: current.revision,
      actorId: "REAL-BROWSER-ACCEPTANCE",
      operationId: id + "-write-a-second",
      mutate(tables) { tables.downtime_reports.push({ id, title: "Temporary concurrent conflict probe" }); }
    });
  }, secondId);
  let staleStatus = null;
  try {
    await pageB.evaluate(async ({ id, expectedRevision }) => {
      await window.YARDHUB_GITHUB_STORE.transactDatabase({
        expectedRevision,
        actorId: "REAL-BROWSER-ACCEPTANCE",
        operationId: id + "-stale-write-b",
        mutate(tables) { tables.downtime_reports.push({ id, title: "Must never commit" }); }
      });
    }, { id: staleId, expectedRevision: staleBaseline });
  } catch (error) {
    staleStatus = await pageB.evaluate(() => {
      const match = String(window.__lastYardhubError || "").match(/409/);
      return match ? 409 : null;
    }).catch(() => null);
    if (!staleStatus && /409|revision changed|conflict/i.test(String(error))) staleStatus = 409;
  }
  assert.equal(staleStatus, 409, "A stale write from the independent browser profile must be rejected with a conflict.");
  const staleRecordPresent = await pageA.evaluate(async id => {
    const result = await window.YARDHUB_GITHUB_STORE.readDatabase();
    return result.tables.downtime_reports.some(row => row.id === id);
  }, staleId);
  assert.equal(staleRecordPresent, false, "The stale browser write must not appear in central GitHub data.");

  console.log("PASS: two independent Chromium browser profiles connected to the real private YARDHUB repository; browser A commit became visible to browser B after manual refresh; stale browser B write was rejected.");
} finally {
  if (committed && pageA) {
    try {
      await pageA.evaluate(async ids => {
        const store = window.YARDHUB_GITHUB_STORE;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const latest = await store.readDatabase();
          try {
            await store.transactDatabase({
              expectedRevision: latest.revision,
              actorId: "REAL-BROWSER-ACCEPTANCE-CLEANUP",
              operationId: ids[0] + "-cleanup-" + attempt,
              mutate(tables) {
                tables.downtime_reports = (tables.downtime_reports || []).filter(row => !ids.includes(row.id));
              }
            });
            return true;
          } catch (error) {
            if (error?.status !== 409 || attempt === 2) throw error;
          }
        }
        return false;
      }, [probeId, secondId, staleId]);
    } catch (error) {
      console.error("CRITICAL: browser acceptance cleanup failed. Temporary test record IDs:", probeId, secondId, "Error:", error?.message || String(error));
      throw error;
    }
  }
  try {
    if (acceptanceBranch) {
      const response = await fetch(apiBase + "/git/refs/heads/" + encodeURIComponent(acceptanceBranch), {
        method: "DELETE",
        headers: apiHeaders
      });
      if (!response.ok && response.status !== 404) {
        const body = await response.text();
        throw new Error("Disposable browser-acceptance branch cleanup failed: " + response.status + " " + body.slice(0, 500));
      }
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
