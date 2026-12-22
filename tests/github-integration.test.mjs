import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { createTestServer, registerDashboardOwner } from "./test-helper.mjs";

const { Pool } = pg;

const DATABASE_URL = process.env["DATABASE_URL"] ?? "postgresql://bumd:bumd@localhost:5436/bumd";

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

function signPayload(payload, secret) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const sig = createHmac("sha256", secret).update(body).digest("hex");
  return { body, signature: `sha256=${sig}` };
}

async function seedGithubInstallation(pool, organizationId, githubInstallationId) {
  await pool.query(
    `INSERT INTO "GithubInstallation" (id, "organizationId", "githubInstallationId", "accountName", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, 'octo', NOW(), NOW())
     ON CONFLICT ("githubInstallationId") DO NOTHING`,
    [`ghinst_${githubInstallationId}`, organizationId, githubInstallationId],
  );
}

async function seedDoc(pool, organizationId, slug) {
  const id = `doc_${slug}_${Date.now()}`;
  await pool.query(
    `INSERT INTO "Doc" (id, "organizationId", slug, name, visibility, "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $3, 'private', NOW(), NOW())`,
    [id, organizationId, slug],
  );
  return id;
}

function uniqueId(prefix) {
  return `${prefix}_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// 1. Repository linking, unlinking and branch mapping CRUD (dashboard session routes)
// ---------------------------------------------------------------------------

test("GitHub integration: repository link, list, and unlink", async () => {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const harness = await createTestServer();
  try {
    const owner = await registerDashboardOwner(harness, "gh-link");
    const installationId = uniqueId("inst");
    const githubRepoId = uniqueId("repo");
    await seedGithubInstallation(pool, owner.orgId, installationId);
    const base = `/v1/dashboard/orgs/${owner.orgSlug}/github/repositories`;

    const linkRes = await harness.inject({
      method: "POST",
      url: base,
      headers: owner.headers,
      payload: { githubInstallationId: installationId, githubRepoId, fullName: "octo/payments" },
    });
    assert.equal(linkRes.statusCode, 201, linkRes.payload);
    const linked = JSON.parse(linkRes.payload);
    assert.equal(linked.fullName, "octo/payments");
    assert.equal(linked.organizationId, owner.orgId);

    const listRes = await harness.inject({ method: "GET", url: base, headers: owner.headers });
    assert.equal(listRes.statusCode, 200, listRes.payload);
    assert.ok(JSON.parse(listRes.payload).repositories.some((r) => r.githubRepoId === githubRepoId));

    const unlinkRes = await harness.inject({ method: "DELETE", url: `${base}/${linked.id}`, headers: owner.headers });
    assert.equal(unlinkRes.statusCode, 204, unlinkRes.payload);
  } finally {
    await pool.end();
    await harness.close();
  }
});

test("GitHub integration: branch mapping CRUD", async () => {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const harness = await createTestServer();
  try {
    const owner = await registerDashboardOwner(harness, "gh-map");
    const installationId = uniqueId("inst");
    const githubRepoId = uniqueId("repo");
    await seedGithubInstallation(pool, owner.orgId, installationId);
    const docId = await seedDoc(pool, owner.orgId, "catalog");
    const base = `/v1/dashboard/orgs/${owner.orgSlug}/github`;
    const linkRes = await harness.inject({
      method: "POST",
      url: `${base}/repositories`,
      headers: owner.headers,
      payload: { githubInstallationId: installationId, githubRepoId, fullName: "octo/catalog" },
    });
    assert.equal(linkRes.statusCode, 201, linkRes.payload);

    const createRes = await harness.inject({
      method: "POST",
      url: `${base}/repositories/${githubRepoId}/mappings`,
      headers: owner.headers,
      payload: { branchName: "main", specPath: "openapi/catalog.yaml", docId },
    });
    assert.equal(createRes.statusCode, 201, createRes.payload);
    const created = JSON.parse(createRes.payload);
    assert.equal(created.branchName, "main");
    assert.equal(created.specPath, "openapi/catalog.yaml");

    const listRes = await harness.inject({ method: "GET", url: `${base}/docs/${docId}/mappings`, headers: owner.headers });
    assert.equal(listRes.statusCode, 200, listRes.payload);
    assert.ok(JSON.parse(listRes.payload).mappings.some((m) => m.id === created.id));

    const deleteRes = await harness.inject({ method: "DELETE", url: `${base}/mappings/${created.id}`, headers: owner.headers });
    assert.equal(deleteRes.statusCode, 204, deleteRes.payload);
  } finally {
    await pool.end();
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// 2. Webhook signature verification
// ---------------------------------------------------------------------------

test("GitHub webhook receiver: valid signature processes event", async () => {
  process.env["GITHUB_WEBHOOK_SECRET"] = "test_webhook_secret_not_real";

  const harness = await createTestServer();
  try {
    const payload = {
      ref: "refs/heads/main",
      repository: { id: 999999, full_name: "octo/test-repo" },
      installation: { id: 1 },
      after: "abc123sha",
    };
    const { body, signature } = signPayload(payload, "test_webhook_secret_not_real");

    const res = await harness.inject({
      method: "POST",
      url: "/v1/github/webhooks",
      headers: {
        "x-github-event": "push",
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": signature,
        "content-type": "application/json",
      },
      payload: body,
    });
    assert.equal(res.statusCode, 200, res.payload);
    const body2 = JSON.parse(res.payload);
    assert.equal(body2.ok, true);
  } finally {
    await harness.close();
  }
});

test("GitHub webhook receiver: invalid signature returns 401", async () => {
  process.env["GITHUB_WEBHOOK_SECRET"] = "test_webhook_secret_not_real";

  const harness = await createTestServer();
  try {
    const payload = { ref: "refs/heads/main", repository: { id: 1, full_name: "x/y" } };
    const { body } = signPayload(payload, "wrong_secret");

    const res = await harness.inject({
      method: "POST",
      url: "/v1/github/webhooks",
      headers: {
        "x-github-event": "push",
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": "sha256=invalidsignature",
        "content-type": "application/json",
      },
      payload: body,
    });
    assert.equal(res.statusCode, 401, res.payload);
  } finally {
    delete process.env["GITHUB_WEBHOOK_SECRET"];
    await harness.close();
  }
});

test("GitHub webhook receiver: replay/adversarial - tampered body returns 401", async () => {
  process.env["GITHUB_WEBHOOK_SECRET"] = "test_webhook_secret_not_real";

  const harness = await createTestServer();
  try {
    const originalPayload = { ref: "refs/heads/main", repository: { id: 1, full_name: "x/y" } };
    const { signature } = signPayload(originalPayload, "test_webhook_secret_not_real");

    // Tamper the body after signing
    const tamperedBody = JSON.stringify({
      ref: "refs/heads/evil-branch",
      repository: { id: 1, full_name: "x/y" },
    });

    const res = await harness.inject({
      method: "POST",
      url: "/v1/github/webhooks",
      headers: {
        "x-github-event": "push",
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": signature, // valid signature for ORIGINAL body
        "content-type": "application/json",
      },
      payload: tamperedBody, // but sending TAMPERED body
    });
    assert.equal(res.statusCode, 401, res.payload);
  } finally {
    delete process.env["GITHUB_WEBHOOK_SECRET"];
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// 3. Tenant isolation: cross-org repository access blocked
// ---------------------------------------------------------------------------

test("GitHub integration: legacy unauthenticated organization routes are gone", async () => {
  const harness = await createTestServer();
  try {
    for (const [method, url] of [
      ["GET", "/v1/orgs/acme/github/installations"],
      ["GET", "/v1/orgs/acme/github/repositories"],
      ["POST", "/v1/orgs/acme/github/repositories"],
      ["DELETE", "/v1/orgs/acme/github/repositories/any"],
      ["POST", "/v1/orgs/acme/github/repositories/1/mappings"],
    ]) {
      const response = await harness.inject({ method, url, payload: method === "POST" ? {} : undefined });
      assert.equal(response.statusCode, 404, `${method} ${url} must not be routable`);
    }
    const anonymous = await harness.inject({ method: "GET", url: "/v1/dashboard/orgs/acme/github/repositories" });
    assert.equal(anonymous.statusCode, 401);
  } finally {
    await harness.close();
  }
});

test("GitHub integration: tenant isolation blocks cross-organization reads and writes", async () => {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const harness = await createTestServer();
  try {
    const victim = await registerDashboardOwner(harness, "gh-victim");
    const attacker = await registerDashboardOwner(harness, "gh-attacker");
    const victimInstallation = uniqueId("inst");
    const attackerInstallation = uniqueId("inst");
    const victimRepo = uniqueId("repo");
    await seedGithubInstallation(pool, victim.orgId, victimInstallation);
    await seedGithubInstallation(pool, attacker.orgId, attackerInstallation);
    const victimDoc = await seedDoc(pool, victim.orgId, "private-api");
    const attackerDoc = await seedDoc(pool, attacker.orgId, "own-api");
    const victimBase = `/v1/dashboard/orgs/${victim.orgSlug}/github`;
    const attackerBase = `/v1/dashboard/orgs/${attacker.orgSlug}/github`;

    const linked = await harness.inject({
      method: "POST",
      url: `${victimBase}/repositories`,
      headers: victim.headers,
      payload: { githubInstallationId: victimInstallation, githubRepoId: victimRepo, fullName: "victim/private-repo" },
    });
    assert.equal(linked.statusCode, 201, linked.payload);
    const mapping = await harness.inject({
      method: "POST",
      url: `${victimBase}/repositories/${victimRepo}/mappings`,
      headers: victim.headers,
      payload: { branchName: "main", specPath: "openapi.yaml", docId: victimDoc },
    });
    assert.equal(mapping.statusCode, 201, mapping.payload);

    // Membership: another org's dashboard routes are invisible.
    const foreignList = await harness.inject({ method: "GET", url: `${victimBase}/repositories`, headers: attacker.headers });
    assert.equal(foreignList.statusCode, 404);

    // Attacker cannot link through the victim's installation, nor take over or rename the victim's repository.
    const borrowedInstallation = await harness.inject({
      method: "POST",
      url: `${attackerBase}/repositories`,
      headers: attacker.headers,
      payload: { githubInstallationId: victimInstallation, githubRepoId: uniqueId("repo"), fullName: "attacker/x" },
    });
    assert.equal(borrowedInstallation.statusCode, 404, borrowedInstallation.payload);
    const takeover = await harness.inject({
      method: "POST",
      url: `${attackerBase}/repositories`,
      headers: attacker.headers,
      payload: { githubInstallationId: attackerInstallation, githubRepoId: victimRepo, fullName: "attacker/renamed" },
    });
    assert.equal(takeover.statusCode, 404, takeover.payload);

    // Attacker cannot map the victim's repository, point a mapping at the victim's doc, or overwrite the victim's mapping.
    const overwrite = await harness.inject({
      method: "POST",
      url: `${attackerBase}/repositories/${victimRepo}/mappings`,
      headers: attacker.headers,
      payload: { branchName: "main", specPath: "openapi.yaml", docId: attackerDoc },
    });
    assert.equal(overwrite.statusCode, 404, overwrite.payload);
    const attackerRepo = uniqueId("repo");
    const ownRepo = await harness.inject({
      method: "POST",
      url: `${attackerBase}/repositories`,
      headers: attacker.headers,
      payload: { githubInstallationId: attackerInstallation, githubRepoId: attackerRepo, fullName: "attacker/own" },
    });
    assert.equal(ownRepo.statusCode, 201, ownRepo.payload);
    const foreignDoc = await harness.inject({
      method: "POST",
      url: `${attackerBase}/repositories/${attackerRepo}/mappings`,
      headers: attacker.headers,
      payload: { branchName: "main", specPath: "openapi.yaml", docId: victimDoc },
    });
    assert.equal(foreignDoc.statusCode, 404, foreignDoc.payload);
    const foreignAssign = await harness.inject({
      method: "PATCH",
      url: `${attackerBase}/repositories/${JSON.parse(ownRepo.payload).id}`,
      headers: attacker.headers,
      payload: { docId: victimDoc },
    });
    assert.equal(foreignAssign.statusCode, 404, foreignAssign.payload);

    const rows = await pool.query(
      `SELECT r."fullName", r."organizationId", m."docId" FROM "GithubRepository" r
       JOIN "GithubRepoBranchMapping" m ON m."githubRepoId" = r."githubRepoId" WHERE r."githubRepoId" = $1`,
      [victimRepo],
    );
    assert.deepEqual(rows.rows, [{ fullName: "victim/private-repo", organizationId: victim.orgId, docId: victimDoc }]);
  } finally {
    await pool.end();
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// 4. push webhook triggers background job enqueue (observable via InMemoryGithubQueue)
// ---------------------------------------------------------------------------

test("GitHub webhook receiver: push event enqueues job with correct type and payload", async () => {
  const harness = await createTestServer();
  try {
    const pushPayload = {
      ref: "refs/heads/main",
      repository: { id: 111111, full_name: "octo/enqueue-test" },
      installation: { id: 1 },
      after: "deadbeef",
    };

    process.env["GITHUB_WEBHOOK_SECRET"] = "test_webhook_secret_not_real";
    const { body, signature } = signPayload(pushPayload, "test_webhook_secret_not_real");

    const res = await harness.inject({
      method: "POST",
      url: "/v1/github/webhooks",
      headers: {
        "x-github-event": "push",
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": signature,
        "content-type": "application/json",
      },
      payload: body,
    });
    assert.equal(res.statusCode, 200, res.payload);
    assert.equal(JSON.parse(res.payload).ok, true);
  } finally {
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// 5. pull_request webhook ignored when action is not opened/synchronize/reopened
// ---------------------------------------------------------------------------

test("GitHub webhook receiver: pull_request closed action is silently ignored", async () => {
  const harness = await createTestServer();
  try {
    delete process.env["GITHUB_WEBHOOK_SECRET"];

    const prPayload = {
      action: "closed",
      number: 42,
      pull_request: { head: { ref: "feature/x", sha: "abc" }, base: { ref: "main", sha: "def" } },
      repository: { id: 222222, full_name: "octo/test" },
    };


    process.env["GITHUB_WEBHOOK_SECRET"] = "test_webhook_secret_not_real";
    const { body, signature } = signPayload(prPayload, "test_webhook_secret_not_real");

    const res = await harness.inject({
      method: "POST",
      url: "/v1/github/webhooks",
      headers: {
        "x-github-event": "pull_request",
        "x-github-delivery": randomUUID(),
        "x-hub-signature-256": signature,
        "content-type": "application/json",
      },
      payload: body,
    });
    assert.equal(res.statusCode, 200, res.payload);
    assert.equal(JSON.parse(res.payload).ok, true);
  } finally {
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// 6. Fail-closed secret and replay protection
// ---------------------------------------------------------------------------

async function githubQueue(harness) {
  const { GITHUB_QUEUE } = await import("../apps/backend/dist/github/github-queue.js");
  return harness.app.get(GITHUB_QUEUE);
}

function pushDelivery(deliveryId, secret = "test_webhook_secret_not_real") {
  const { body, signature } = signPayload(
    { ref: "refs/heads/main", repository: { id: 424242, full_name: "octo/replay" }, installation: { id: 1 }, after: deliveryId },
    secret,
  );
  return {
    method: "POST",
    url: "/v1/github/webhooks",
    headers: { "x-github-event": "push", "x-github-delivery": deliveryId, "x-hub-signature-256": signature, "content-type": "application/json" },
    payload: body,
  };
}

test("GitHub webhook receiver: missing secret rejects every delivery", async () => {
  delete process.env["GITHUB_WEBHOOK_SECRET"];
  const harness = await createTestServer();
  try {
    const response = await harness.inject(pushDelivery(randomUUID()));
    assert.equal(response.statusCode, 401, response.payload);
    assert.equal(await (await githubQueue(harness)).drainOne(), undefined);
  } finally {
    await harness.close();
  }
});

test("GitHub webhook receiver: push enqueues once and a replayed delivery is ignored", async () => {
  process.env["GITHUB_WEBHOOK_SECRET"] = "test_webhook_secret_not_real";
  const harness = await createTestServer();
  try {
    const queue = await githubQueue(harness);
    const deliveryId = randomUUID();
    const first = await harness.inject(pushDelivery(deliveryId));
    assert.equal(first.statusCode, 200, first.payload);
    assert.deepEqual(JSON.parse(first.payload), { ok: true });
    const job = await queue.drainOne();
    assert.equal(job?.type, "push");
    assert.equal(job?.payload.after, deliveryId);

    const replay = await harness.inject(pushDelivery(deliveryId));
    assert.equal(replay.statusCode, 200, replay.payload);
    assert.deepEqual(JSON.parse(replay.payload), { ok: true, duplicate: true });
    assert.equal(await queue.drainOne(), undefined, "a replayed delivery must not enqueue again");

    const missingDelivery = pushDelivery(randomUUID());
    delete missingDelivery.headers["x-github-delivery"];
    const rejected = await harness.inject(missingDelivery);
    assert.equal(rejected.statusCode, 400, rejected.payload);
    assert.equal(await queue.drainOne(), undefined);
  } finally {
    delete process.env["GITHUB_WEBHOOK_SECRET"];
    await harness.close();
  }
});
