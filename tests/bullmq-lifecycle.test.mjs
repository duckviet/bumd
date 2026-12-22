import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createConnection } from "node:net";
import test from "node:test";

const SECRET = "test_redis_password_not_secret";
// Docker Compose publishes the project Redis here; the suite skips when it is not running.
const REDIS = { host: "127.0.0.1", port: 6380 };

function redisSkipReason() {
  return new Promise((resolve) => {
    const socket = createConnection(REDIS, () => {
      socket.destroy();
      resolve(undefined);
    });
    socket.on("error", () => resolve("project Redis on 127.0.0.1:6380 is not running"));
  });
}

// Resolved before any test is declared so the runner sees every test.
const redisSkip = await redisSkipReason();

const tcpSockets = () => process.getActiveResourcesInfo().filter((resource) => resource === "TCPSocketWrap").length;

test("BullMQ error events are logged without the error message instead of crashing", async (t) => {
  const { logBullMqErrors } = await import("../apps/backend/dist/queue/bullmq-errors.js");
  const lines = [];
  t.mock.method(process.stdout, "write", (chunk) => { lines.push(String(chunk)); return true; });
  t.mock.method(process.stderr, "write", (chunk) => { lines.push(String(chunk)); return true; });
  const emitter = logBullMqErrors(new EventEmitter(), "deploy");
  // Without a listener this emit would throw ERR_UNHANDLED_ERROR.
  emitter.emit("error", new Error(`connect redis://:${SECRET}@cache:6379 refused`));
  t.mock.restoreAll();
  const output = lines.join("");
  assert.match(output, /BullMQ deploy error: Error/u);
  assert.doesNotMatch(output, new RegExp(SECRET, "u"));
});

test("BullMQ deploy and webhook queues release their Redis connections on module destroy", { skip: redisSkip }, async () => {
  const { BullMqDeployQueue } = await import("../apps/backend/dist/versions/bullmq-deploy-queue.js");
  const { BullMqWebhookQueue } = await import("../apps/backend/dist/webhooks/bullmq-webhook-queue.js");
  const queues = [new BullMqDeployQueue({ connection: REDIS }), new BullMqWebhookQueue({ connection: REDIS })];
  // Force the lazy connections open before shutting down.
  await Promise.all(queues.map((queue) => queue.queue.waitUntilReady()));
  const open = tcpSockets();
  await Promise.all(queues.map((queue) => queue.onModuleDestroy()));
  await new Promise((resolve) => setTimeout(resolve, 100));
  // Each queue must give back its socket; a leaked one keeps the process alive after app.close().
  assert.ok(open - tcpSockets() >= queues.length, `sockets open=${open} after=${tcpSockets()}`);
});
