import type { ApiTokenRequest } from "../auth/api-token-request.js";
import { ApiTokenScope, type ApiTokenAuthContext } from "../auth/auth-types.js";
import { TestWorkflowError } from "./test-workflow-errors.js";

// Every test-workflow route needs docs:test; guests may read but not change or run workflows.
export function requireTestWorkflowAccess(request: ApiTokenRequest, access: "read" | "write"): ApiTokenAuthContext {
  const auth = request.apiTokenAuth;
  if (!auth) {
    throw new TestWorkflowError("UNAUTHORIZED", 401, "Unauthorized");
  }
  if (!auth.scopes.includes(ApiTokenScope.DocsTest)) {
    throw new TestWorkflowError("FORBIDDEN", 403, "Test workflows require the docs:test scope");
  }
  if (access === "write" && auth.role === "guest") {
    throw new TestWorkflowError("FORBIDDEN", 403, "Guests cannot change or run test workflows");
  }
  return auth;
}
