import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { AppModule } from "./app.module.js";
import { productionEnvProblems } from "./startup-env.js";

const envProblems = productionEnvProblems(process.env);
if (envProblems.length > 0) {
  console.error(`backend refused to start:\n- ${envProblems.join("\n- ")}`);
  process.exit(1);
}

const port = Number.parseInt(process.env["PORT"] ?? "3100", 10);
const host = process.env["HOST"] ?? "0.0.0.0";

const app = await NestFactory.create(AppModule, new FastifyAdapter(), {
  logger: ["error", "warn", "log", "debug"],
  rawBody: true,
});

await app.listen(port, host);
console.log(`backend-ready http://${host}:${port}`);

async function shutdown(): Promise<void> {
  await app.close();
}

process.once("SIGTERM", () => {
  void shutdown().then(() => process.exit(0));
});

process.once("SIGINT", () => {
  void shutdown().then(() => process.exit(0));
});
