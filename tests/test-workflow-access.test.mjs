import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

import { createTestServer, registerDashboardOwner } from "./test-helper.mjs";

const { Pool } = pg;

async function seedDoc(pool, organizationId, slug) {
  const docId = `doc_${slug}_${process.pid}_${Date.now()}`;
  await pool.query(
    `INSERT INTO "Doc" (id, "organizationId", slug, name, visibility, "createdAt", "updatedAt") VALUES ($1, $2, $3, $3, 'private'::"DocVisibility", NOW(), NOW())`,
    [docId, organizationId, slug],
  );
  await pool.query(
    `INSERT INTO "Branch" (id, "organizationId", "docId", name, slug, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'main', 'main', NOW(), NOW())`,
    [`br_${docId}`, organizationId, docId],
  );
}

async function issueToken(harness, orgSlug, role, scopes) {
  const response = await harness.inject({
    method: "POST",
    url: `/v1/orgs/${orgSlug}/api-tokens`,
    headers: { Authorization: "Bearer test_admin_session_not_secret" },
    payload: { name: `${role}-token`, role, scopes },
  });
  assert.equal(response.statusCode, 201, response.payload);
  return { Authorization: `Token ${JSON.parse(response.payload).token}` };
}

test("test workflows need docs:test, guests cannot mutate, and environments stay inside their doc and branch", async () => {
  const pool = new Pool({ connectionString: process.env["DATABASE_URL"] });
  const harness = await createTestServer();
  try {
    const owner = await registerDashboardOwner(harness, "wf-access");
    await seedDoc(pool, owner.orgId, "alpha");
    await seedDoc(pool, owner.orgId, "beta");
    const alpha = `/v1/orgs/${owner.orgSlug}/docs/alpha/branches/main`;
    const beta = `/v1/orgs/${owner.orgSlug}/docs/beta/branches/main`;
    const call = async (method, url, headers, payload) => {
      const response = await harness.inject({ method, url, headers, payload });
      return { code: response.statusCode, body: response.payload === "" ? null : JSON.parse(response.payload) };
    };

    const readOnly = await issueToken(harness, owner.orgSlug, "member", ["docs:read"]);
    const tester = await issueToken(harness, owner.orgSlug, "member", ["docs:test"]);
    const guest = await issueToken(harness, owner.orgSlug, "guest", ["docs:test"]);
    const workflow = { name: "Smoke" };

    assert.equal((await call("GET", `${alpha}/test-workflows`, readOnly)).code, 403, "docs:test is required");
    assert.equal((await call("GET", `${alpha}/test-environments`, readOnly)).code, 403);
    assert.equal((await call("GET", `${alpha}/test-workflows`, tester)).code, 200);
    assert.equal((await call("GET", `${alpha}/test-workflows`, guest)).code, 200, "guests may read");
    assert.equal((await call("POST", `${alpha}/test-workflows`, guest, workflow)).code, 403, "guests may not create");
    const created = await call("POST", `${alpha}/test-workflows`, tester, workflow);
    assert.equal(created.code, 201, JSON.stringify(created.body));
    assert.equal((await call("POST", `${alpha}/test-workflows/${created.body.id}/runs`, guest, {})).code, 403, "guests may not run");
    // createTestServer runs without REDIS_URL: the run is refused instead of sitting in "queued" forever.
    const noQueue = await call("POST", `${alpha}/test-workflows/${created.body.id}/runs`, tester, {});
    assert.equal(noQueue.code, 503, JSON.stringify(noQueue.body));
    assert.equal(noQueue.body.error.code, "QUEUE_UNAVAILABLE");
    const runs = await call("GET", `${alpha}/test-workflows/${created.body.id}/runs`, tester);
    assert.equal(runs.code, 200);
    assert.equal(JSON.stringify(runs.body).includes("queued"), false, "no orphaned queued run");

    const env = await call("POST", `${alpha}/test-environments`, owner.headers, { name: "staging" });
    assert.equal(env.code, 201, JSON.stringify(env.body));
    const envId = env.body.id;
    assert.equal((await call("PATCH", `${beta}/test-environments/${envId}`, owner.headers, { name: "hijack" })).code, 404, "update through another doc");
    assert.equal((await call("DELETE", `${beta}/test-environments/${envId}`, owner.headers)).code, 404, "delete through another doc");
    assert.equal((await call("DELETE", `${alpha}/test-environments/${envId}`, owner.headers)).code, 204, "delete in its own doc");
  } finally {
    await harness.close();
    await pool.end();
  }
});
