import { Injectable, type CanActivate, type ExecutionContext, type OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";
import type { ApiTokenRequest } from "./api-token-request.js";
import { ApiTokenScope } from "./auth-types.js";
import { CatalogError, catalogHttpException } from "../catalog/catalog-errors.js";
import { DashboardOrApiTokenGuard } from "./dashboard-or-api-token.guard.js";

type DocScopedRequest = ApiTokenRequest & { readonly params?: { readonly orgSlug?: string; readonly docSlug?: string } };

/**
 * Public-doc read path: public docs are readable anonymously; private docs need a dashboard member of the
 * organization or an API token for it with docs:read. Denials look exactly like a missing doc, so other
 * tenants cannot probe which private docs exist.
 */
@Injectable()
export class DocReadAccessGuard implements CanActivate, OnModuleDestroy {
  private pool: Pool | null = null;

  public constructor(private readonly credentials: DashboardOrApiTokenGuard) {}

  public async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<DocScopedRequest>();
    const orgSlug = request.params?.orgSlug;
    const docSlug = request.params?.docSlug;
    if (orgSlug === undefined || docSlug === undefined) throw docNotFound();
    // Unknown docs fall through so handlers keep their own not-found responses.
    if ((await this.visibility(orgSlug, docSlug)) !== "private") return true;
    const authenticated = await this.credentials.canActivate(context).catch(() => false);
    const auth = request.apiTokenAuth;
    if (!authenticated || auth === undefined || auth.organizationId !== orgSlug || !auth.scopes.includes(ApiTokenScope.DocsRead)) {
      throw docNotFound();
    }
    return true;
  }

  private async visibility(orgSlug: string, docSlug: string): Promise<string | null> {
    this.pool ??= new Pool({ connectionString: process.env["DATABASE_URL"] ?? "postgresql://bumd:bumd@localhost:5436/bumd" });
    const result = await this.pool.query<{ readonly visibility: string }>(
      `SELECT d.visibility FROM "Doc" d JOIN "Organization" o ON o.id = d."organizationId" WHERE o.slug = $1 AND d.slug = $2 LIMIT 1`,
      [orgSlug, docSlug],
    );
    return result.rows[0]?.visibility ?? null;
  }
}

// Same envelope the portal returns for a doc that does not exist.
function docNotFound() {
  return catalogHttpException(new CatalogError("doc_not_found", 404, "Doc not found"));
}
