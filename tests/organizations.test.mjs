import assert from "node:assert/strict";
import test from "node:test";

import { createTestServer, registerDashboardOwner } from "./test-helper.mjs";

test("signed-in users list their organizations and create new ones as owner", async () => {
  const harness = await createTestServer();
  try {
    const alice = await registerDashboardOwner(harness, "org-alice");
    const bob = await registerDashboardOwner(harness, "org-bob");
    const call = async (method, headers, payload) => {
      const response = await harness.inject({ method, url: "/v1/orgs", headers, payload });
      return { code: response.statusCode, body: JSON.parse(response.payload) };
    };
    const slug = `team-${process.pid}-${Date.now()}`;

    assert.equal((await call("GET", {})).code, 401);
    assert.equal((await call("POST", {}, { name: "Team", slug })).code, 401);
    assert.equal((await call("POST", { Authorization: "Token test_token_not_secret" }, { name: "Team", slug })).code, 401);

    const before = await call("GET", alice.headers);
    assert.deepEqual(before.body.organizations, [{ organizationSlug: alice.orgSlug, role: "owner" }]);

    for (const bad of [{}, { name: "Team" }, { name: "", slug }, { name: "Team", slug: "Bad Slug" }, { name: "Team", slug: "-x" }]) {
      const response = await call("POST", alice.headers, bad);
      assert.equal(response.code, 400, JSON.stringify(bad));
      assert.equal(response.body.error.code, "validation_failed");
    }

    const created = await call("POST", alice.headers, { name: "Team", slug });
    assert.equal(created.code, 201, JSON.stringify(created.body));
    assert.deepEqual(created.body, { organizationSlug: slug, role: "owner" });
    const after = await call("GET", alice.headers);
    assert.ok(after.body.organizations.some((org) => org.organizationSlug === slug && org.role === "owner"));

    const duplicate = await call("POST", bob.headers, { name: "Other", slug });
    assert.equal(duplicate.code, 409);
    assert.equal(duplicate.body.error.code, "duplicate_resource");
    const bobOrgs = await call("GET", bob.headers);
    assert.ok(!bobOrgs.body.organizations.some((org) => org.organizationSlug === slug), "no cross-tenant leak");

    const membership = await harness.inject({ method: "GET", url: `/v1/dashboard/orgs/${slug}/membership`, headers: alice.headers });
    assert.equal(membership.statusCode, 200, "creator can use the new org in the dashboard");
  } finally {
    await harness.close();
  }
});
