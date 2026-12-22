import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";

import { createTestServer } from "./test-helper.mjs";

const { productionEnvProblems } = await import("../apps/backend/dist/startup-env.js");

const strong = "test_secret_not_secret_at_least_32_chars";
const complete = {
  DATABASE_URL: "postgresql://bumd:bumd@localhost:5436/bumd",
  REDIS_URL: "redis://127.0.0.1:6380",
  DASHBOARD_AUTH_SECRET: strong,
  WEBHOOK_SECRETS_KEY: strong,
};

test("production env check passes a complete config and names every gap", () => {
  assert.deepEqual(productionEnvProblems(complete), []);
  assert.deepEqual(productionEnvProblems({ ...complete, DASHBOARD_AUTH_SECRET: undefined, WEBHOOK_SECRETS_KEY: undefined, AUTH_SECRET: strong }), []);

  const problems = productionEnvProblems({ DEPLOY_STORE: "memory", DASHBOARD_AUTH_SECRET: "short" });
  assert.equal(problems.length, 5);
  for (const name of ["DATABASE_URL", "REDIS_URL", "DASHBOARD_AUTH_SECRET", "WEBHOOK_SECRETS_KEY", "DEPLOY_STORE"]) {
    assert.ok(problems.some((problem) => problem.includes(name)), name);
  }
});

test("main refuses to start on an incomplete env without echoing secret values", async () => {
  const secret = "test_token_not_secret_short";
  const child = spawn(process.execPath, ["apps/backend/dist/main.js"], {
    cwd: new URL("..", import.meta.url),
    env: { PATH: process.env["PATH"], DATABASE_URL: `postgresql://bumd:${secret}@localhost:5436/bumd`, DASHBOARD_AUTH_SECRET: secret },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const [code] = await once(child, "close");

  assert.equal(code, 1);
  assert.match(stderr, /REDIS_URL is required/u);
  assert.match(stderr, /DASHBOARD_AUTH_SECRET/u);
  assert.doesNotMatch(stdout, /backend-ready/u);
  assert.equal(stdout.includes(secret), false);
  assert.equal(stderr.includes(secret), false);
});

test("health reports ok with a database and 503 without details when it is down", async () => {
  const harness = await createTestServer();
  try {
    const ok = await harness.inject({ method: "GET", url: "/health" });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(JSON.parse(ok.payload), { status: "ok" });
  } finally {
    await harness.close();
  }

  const previous = process.env["DATABASE_URL"];
  process.env["DATABASE_URL"] = "postgresql://bumd:test_token_not_secret@127.0.0.1:1/bumd";
  const down = await createTestServer();
  try {
    const response = await down.inject({ method: "GET", url: "/health" });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(JSON.parse(response.payload), { status: "unavailable", checks: { database: "down" } });
    assert.equal(response.payload.includes("test_token_not_secret"), false);
  } finally {
    await down.close();
    if (previous === undefined) delete process.env["DATABASE_URL"];
    else process.env["DATABASE_URL"] = previous;
  }
});
