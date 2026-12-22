type Env = Readonly<Record<string, string | undefined>>;

const MinSecretLength = 32;

function present(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== "";
}

function strongSecret(value: string | undefined): boolean {
  return value !== undefined && value.length >= MinSecretLength;
}

/**
 * Problems that would make the production server misbehave silently: deploys stuck in "queued" without
 * Redis, or secrets falling back to built-in test values. Returns names and rules only, never values.
 */
export function productionEnvProblems(env: Env): string[] {
  const problems: string[] = [];
  if (!present(env["DATABASE_URL"])) problems.push("DATABASE_URL is required");
  if (!present(env["REDIS_URL"])) problems.push("REDIS_URL is required: without it deploy, webhook and test-run jobs are never processed");
  if (!strongSecret(env["DASHBOARD_AUTH_SECRET"] ?? env["AUTH_SECRET"])) {
    problems.push(`DASHBOARD_AUTH_SECRET (or AUTH_SECRET) must be at least ${MinSecretLength} characters`);
  }
  if (!strongSecret(env["WEBHOOK_SECRETS_KEY"] || env["AUTH_SECRET"])) {
    problems.push(`WEBHOOK_SECRETS_KEY (or AUTH_SECRET) must be at least ${MinSecretLength} characters`);
  }
  if (env["DEPLOY_STORE"] === "memory" || env["API_TOKEN_STORE"] === "memory" || env["WEBHOOK_DELIVERY_STORE"] === "memory") {
    problems.push("DEPLOY_STORE, API_TOKEN_STORE and WEBHOOK_DELIVERY_STORE must not be \"memory\" in production");
  }
  return problems;
}
