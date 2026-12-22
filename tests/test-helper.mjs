import assert from "node:assert/strict";

export async function createTestServer() {
  process.env["DEPLOY_STORE"] = "memory";
  process.env["API_TOKEN_STORE"] = "memory";
  process.env["WEBHOOK_DELIVERY_STORE"] = "memory";
  // Hermetic: never start BullMQ workers against whatever Redis the developer's .env points at.
  delete process.env["REDIS_URL"];
  process.env["DATABASE_URL"] ??= "postgresql://bumd:bumd@localhost:5436/bumd";
  process.env["BUMD_ADMIN_SESSION_TOKEN"] = "test_admin_session_not_secret";
  process.env["BUMD_ADMIN_SESSION_ORGS"] = "*";
  process.env["CDN_ACCOUNT_ID"] = "test_account_not_secret";
  process.env["CDN_ACCESS_KEY_ID"] = "test_access_key_not_secret";
  process.env["CDN_SECRET_ACCESS_KEY"] = "test_secret_key_not_secret";
  process.env["CDN_BUCKET_NAME"] = "test_bucket";
  const module = await import("../apps/backend/dist/testing/create-test-server.js");
  return module.createTestServer();
}

export async function createApiToken(harness, role, org = "acme", name = "management token") {
  const response = await harness.inject({
    method: "POST",
    url: `/v1/orgs/${org}/api-tokens`,
    headers: { Authorization: "Bearer test_admin_session_not_secret" },
    payload: {
      name,
      role,
      scopes: ["docs:read", "docs:deploy"],
    },
  });
  assert.equal(response.statusCode, 201, response.payload);
  return JSON.parse(response.payload).token;
}

// Registers a fresh dashboard user; registration creates an owned personal organization.
export async function registerDashboardOwner(harness, label = "owner") {
  const response = await harness.inject({
    method: "POST",
    url: "/v1/dashboard/auth/register",
    payload: {
      email: `${label}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
      password: "correct horse battery staple",
      name: label,
    },
  });
  assert.equal(response.statusCode, 201, response.payload);
  const { user, accessCredential } = JSON.parse(response.payload);
  return {
    headers: { Authorization: `Bearer ${accessCredential}` },
    orgSlug: `personal-${user.id}`,
    orgId: `org_personal_${user.id}`,
  };
}
