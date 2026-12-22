import { Catch, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { dashboardAuthHttpException } from "../auth/dashboard-auth-errors.js";

export type GithubResource = "organization" | "installation" | "repository" | "mapping";

/** An organization-scoped GitHub resource is missing or owned by another organization. */
export class GithubNotFoundError extends Error {
  public readonly name = "GithubNotFoundError";

  public constructor(public readonly resource: GithubResource) {
    super(`${resource}_not_found`);
  }
}

/** Ownership-guarded upserts return no row when the target belongs to another organization. */
export function firstOwnedRow<T>(rows: readonly T[], resource: GithubResource): T {
  const row = rows[0];
  if (row === undefined) throw new GithubNotFoundError(resource);
  return row;
}

/** Maps ownership misses to the same 404 an unknown resource gets, so other tenants' IDs are not confirmed. */
@Catch(GithubNotFoundError)
export class GithubNotFoundFilter implements ExceptionFilter {
  public catch(_error: GithubNotFoundError, host: ArgumentsHost): void {
    const exception = dashboardAuthHttpException({ code: "not_found", message: "Not found", statusCode: 404 });
    host.switchToHttp().getResponse<{ status(code: number): { send(body: unknown): void } }>().status(404).send(exception.getResponse());
  }
}
