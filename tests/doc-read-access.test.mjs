import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

import { createTestServer, registerDashboardOwner } from "./test-helper.mjs";

const { Pool } = pg;

async function seedDoc(pool, organizationId, slug, visibility) {
  const docId = `doc_${slug}_${process.pid}_${Date.now()}`;
  await pool.query(
    `INSERT INTO "Doc" (id, "organizationId", slug, name, visibility, "createdAt", "updatedAt") VALUES ($1, $2, $3, $3, $4::"DocVisibility", NOW(), NOW())`,
    [docId, organizationId, slug, visibility],
  );
  await pool.query(
    `INSERT INTO "Branch" (id, "organizationId", "docId", name, slug, "createdAt", "updatedAt") VALUES ($1, $2, $3, 'main', 'main', NOW(), NOW())`,
    [`br_${docId}`, organizationId, docId],
  );
  return docId;
}

async function issueToken(harness, orgSlug, scopes) {
  const response = await harness.inject({
    method: "POST",
    url: `/v1/orgs/${orgSlug}/api-tokens`,
    headers: { Authorization: "Bearer test_admin_session_not_secret" },
    payload: { name: "reader", role: "member", scopes },
  });
  assert.equal(response.statusCode, 201, response.payload);
  return { Authorization: `Token ${JSON.parse(response.payload).token}` };
}

test("private docs are readable only by organization members and scoped tokens; public docs stay anonymous", async () => {
  const pool = new Pool({ connectionString: process.env["DATABASE_URL"] });
  const harness = await createTestServer();
  try {
    const owner = await registerDashboardOwner(harness, "doc-owner");
    const outsider = await registerDashboardOwner(harness, "doc-outsider");
    await seedDoc(pool, owner.orgId, "secret-api", "private");
    await seedDoc(pool, owner.orgId, "open-api", "public");
    const privateDoc = `/v1/orgs/${owner.orgSlug}/docs/secret-api`;
    const tryItOut = `${privateDoc}/branches/main/versions/ver_missing/try-it-out`;
    const tryItOutBody = { serverUrl: "https://api.example.com", method: "GET", path: "/" };
    const readerToken = await issueToken(harness, owner.orgSlug, ["docs:read"]);
    const deployOnlyToken = await issueToken(harness, owner.orgSlug, ["docs:deploy"]);
    const foreignToken = await issueToken(harness, outsider.orgSlug, ["docs:read"]);

    const status = async (url, headers = {}, method = "GET", payload = undefined) => {
      const response = await harness.inject({ method, url, headers, payload });
      return { code: response.statusCode, error: response.statusCode >= 400 ? JSON.parse(response.payload).error?.code : undefined };
    };
    const hidden = { code: 404, error: "doc_not_found" };

    // Denials are indistinguishable from a missing doc.
    assert.deepEqual(await status(`/v1/orgs/${owner.orgSlug}/docs/does-not-exist`), hidden);
    for (const [label, headers] of [["anonymous", {}], ["outsider session", outsider.headers], ["foreign token", foreignToken], ["token without docs:read", deployOnlyToken], ["garbage credential", { Authorization: "Bearer nope" }]]) {
      assert.deepEqual(await status(privateDoc, headers), hidden, `${label}: doc`);
      assert.deepEqual(await status(`${privateDoc}/changes`, headers), hidden, `${label}: changes`);
      assert.deepEqual(await status(tryItOut, headers, "POST", tryItOutBody), hidden, `${label}: try-it-out`);
    }

    // Members and scoped tokens get through to the handlers.
    assert.equal((await status(privateDoc, owner.headers)).code, 200);
    assert.equal((await status(privateDoc, readerToken)).code, 200);
    assert.equal((await status(`${privateDoc}/changes`, owner.headers)).code, 200);
    const memberTryItOut = await status(tryItOut, owner.headers, "POST", tryItOutBody);
    assert.notDeepEqual(memberTryItOut, hidden, "a member reaches the try-it-out handler");

    // Public docs remain anonymous.
    assert.equal((await status(`/v1/orgs/${owner.orgSlug}/docs/open-api`)).code, 200);
  } finally {
    await pool.end();
    await harness.close();
  }
});
