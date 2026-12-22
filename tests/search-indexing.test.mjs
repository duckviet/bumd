import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

const { Pool } = pg;

async function createHarness() {
  const module = await import("../apps/backend/dist/testing/create-test-server.js");
  return module.createTestServer();
}

async function issueToken(harness) {
  const token = await harness.issueApiToken({
    organizationId: "acme",
    name: "ci",
    role: "member",
    scopes: ["docs:deploy", "docs:read"],
  });
  return token.token;
}

function specBase64(spec) {
  return Buffer.from(JSON.stringify(spec)).toString("base64");
}

async function deploy(harness, token, spec) {
  const response = await harness.inject({
    method: "POST",
    url: "/v1/versions",
    headers: { Authorization: `Token ${token}` },
    payload: {
      orgSlug: "acme",
      docSlug: "payments",
      branchSlug: "main",
      filename: "openapi.json",
      sourceFormat: "openapi",
      specBase64: specBase64(spec),
    },
  });

  assert.equal(response.statusCode, 202);
  return harness.processDeployJobs();
}

test("worker indexes ready OpenAPI operations by doc branch version", async () => {
  const harness = await createHarness();

  try {
    const token = await issueToken(harness);
    const first = await deploy(harness, token, {
      openapi: "3.1.0",
      info: { title: "Payments", version: "1.0.0" },
      paths: {
        "/payments": {
          post: {
            operationId: "createPayment",
            tags: ["payments"],
            summary: "Create a payment",
            description: "Creates a payment for a customer.",
            responses: { "201": { description: "created" } },
          },
        },
      },
    });

    assert.deepEqual(first.steps, ["parse", "validate", "diff", "search", "webhook"]);
    const createResponse = await harness.inject({
      method: "GET",
      url: "/v1/orgs/acme/docs/payments/search?q=createPayment&branchSlug=main",
      headers: { Authorization: `Token ${token}` },
    });
    assert.equal(createResponse.statusCode, 200);
    const createBody = JSON.parse(createResponse.payload);
    assert.equal(createBody.hits.length, 1);
    assert.equal(createBody.hits[0].operationId, "createPayment");
    assert.equal(createBody.hits[0].path, "/payments");
    assert.deepEqual(createBody.hits[0].tags, ["payments"]);
    assert.equal(createBody.hits[0].summary, "Create a payment");
    assert.equal(createBody.hits[0].description, "Creates a payment for a customer.");

    await deploy(harness, token, {
      openapi: "3.1.0",
      info: { title: "Payments", version: "1.1.0" },
      paths: {
        "/refunds": {
          post: {
            operationId: "createRefund",
            tags: ["refunds"],
            summary: "Create a refund",
            description: "Creates a refund for a payment.",
            responses: { "201": { description: "created" } },
          },
        },
      },
    });

    const refundResponse = await harness.inject({
      method: "GET",
      url: "/v1/orgs/acme/docs/payments/search?q=createRefund&branchSlug=main",
      headers: { Authorization: `Token ${token}` },
    });
    assert.equal(refundResponse.statusCode, 200);
    const refundBody = JSON.parse(refundResponse.payload);
    assert.equal(refundBody.hits.length, 1);
    assert.equal(refundBody.hits[0].operationId, "createRefund");

    const staleResponse = await harness.inject({
      method: "GET",
      url: "/v1/orgs/acme/docs/payments/search?q=createPayment&branchSlug=main",
      headers: { Authorization: `Token ${token}` },
    });
    assert.equal(staleResponse.statusCode, 200);
    assert.equal(JSON.parse(staleResponse.payload).hits.length, 0);
  } finally {
    await harness.close();
  }
});

test("search of a private doc is hidden from anonymous callers and other organizations", async () => {
  const pool = new Pool({ connectionString: process.env["DATABASE_URL"] ?? "postgresql://bumd:bumd@localhost:5436/bumd" });
  const harness = await createHarness();
  const docId = `doc_search_private_${process.pid}_${Date.now()}`;
  const docSlug = `search-private-${process.pid}-${Date.now()}`;

  try {
    await pool.query(
      `INSERT INTO "Doc" (id, "organizationId", slug, name, visibility, "createdAt", "updatedAt") VALUES ($1, 'org_acme', $2, $2, 'private', NOW(), NOW())`,
      [docId, docSlug],
    );
    const url = `/v1/orgs/acme/docs/${docSlug}/search?q=createPayment`;

    const missing = await harness.inject({ method: "GET", url });
    assert.equal(missing.statusCode, 404);
    assert.equal(JSON.parse(missing.payload).error.code, "doc_not_found");

    const other = await harness.issueApiToken({
      organizationId: "other",
      name: "reader",
      role: "member",
      scopes: ["docs:read"],
    });
    const forbidden = await harness.inject({ method: "GET", url, headers: { Authorization: `Token ${other.token}` } });
    assert.equal(forbidden.statusCode, 404);
    assert.equal(JSON.parse(forbidden.payload).error.code, "doc_not_found");

    const own = await issueToken(harness);
    const allowed = await harness.inject({ method: "GET", url, headers: { Authorization: `Token ${own}` } });
    assert.equal(allowed.statusCode, 200);
  } finally {
    await pool.query(`DELETE FROM "Doc" WHERE id = $1`, [docId]);
    await pool.end();
    await harness.close();
  }
});
