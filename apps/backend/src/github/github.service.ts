import { createHmac, timingSafeEqual } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { Pool } from "pg";
import { firstOwnedRow, GithubNotFoundError } from "./github-errors.js";
import type {
  CreateMappingInput,
  GithubInstallationRecord,
  GithubRepoBranchMappingRecord,
  GithubRepositoryRecord,
  LinkRepositoryInput,
  PushWebhookPayload,
  PullRequestWebhookPayload,
} from "./github-types.js";

@Injectable()
export class GithubService {
  private readonly pool: Pool;

  public constructor() {
    const databaseUrl = process.env["DATABASE_URL"] ?? "postgresql://bumd:bumd@localhost:5436/bumd";
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  // ---------------------------------------------------------------------------
  // Signature verification
  // ---------------------------------------------------------------------------

  public verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    const secret = process.env["GITHUB_WEBHOOK_SECRET"];
    if (secret === undefined || secret.trim() === "") {
      // Fail closed everywhere: production hosts do not reliably set NODE_ENV.
      return false;
    }
    const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
    try {
      return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(signature, "utf8"));
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Installations
  // ---------------------------------------------------------------------------

  public async listInstallations(orgSlug: string): Promise<GithubInstallationRecord[]> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    const res = await this.pool.query<GithubInstallationRecord>(
      `SELECT id, "organizationId", "githubInstallationId", "accountName", "createdAt", "updatedAt"
       FROM "GithubInstallation"
       WHERE "organizationId" = $1
       ORDER BY "createdAt" DESC`,
      [organizationId],
    );
    return res.rows;
  }

  public async upsertInstallation(input: {
    readonly organizationId: string;
    readonly githubInstallationId: string;
    readonly accountName: string;
  }): Promise<GithubInstallationRecord> {
    const res = await this.pool.query<GithubInstallationRecord>(
      `INSERT INTO "GithubInstallation" (id, "organizationId", "githubInstallationId", "accountName", "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, NOW(), NOW())
       ON CONFLICT ("githubInstallationId") DO UPDATE SET "accountName" = EXCLUDED."accountName", "updatedAt" = NOW()
       WHERE "GithubInstallation"."organizationId" = EXCLUDED."organizationId"
       RETURNING id, "organizationId", "githubInstallationId", "accountName", "createdAt", "updatedAt"`,
      [input.organizationId, input.githubInstallationId, input.accountName],
    );
    return firstOwnedRow(res.rows, "installation");
  }

  public async deleteInstallation(organizationId: string, githubInstallationId: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM "GithubInstallation" WHERE "organizationId" = $1 AND "githubInstallationId" = $2`,
      [organizationId, githubInstallationId],
    );
  }

  public async upsertInstallationForOrg(orgSlug: string, githubInstallationId: string, accountName: string): Promise<GithubInstallationRecord> {
    return this.upsertInstallation({ organizationId: await this.organizationIdForSlug(orgSlug), githubInstallationId, accountName });
  }

  // ---------------------------------------------------------------------------
  // Repositories
  // ---------------------------------------------------------------------------

  public async listRepositories(orgSlug: string): Promise<GithubRepositoryRecord[]> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    const res = await this.pool.query<GithubRepositoryRecord>(
      `SELECT id, "organizationId", "githubInstallationId", "githubRepoId", "fullName", "docId", "createdAt", "updatedAt"
       FROM "GithubRepository"
       WHERE "organizationId" = $1
       ORDER BY "fullName" ASC`,
      [organizationId],
    );
    return res.rows;
  }

  public async linkRepository(
    orgSlug: string,
    input: LinkRepositoryInput,
  ): Promise<GithubRepositoryRecord> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    // The installation must belong to this organization, and an existing repository row is only updated by its owner.
    const res = await this.pool.query<GithubRepositoryRecord>(
      `INSERT INTO "GithubRepository" (id, "organizationId", "githubInstallationId", "githubRepoId", "fullName", "createdAt", "updatedAt")
       SELECT gen_random_uuid(), $1, $2, $3, $4, NOW(), NOW()
       WHERE EXISTS (SELECT 1 FROM "GithubInstallation" WHERE "organizationId" = $1 AND "githubInstallationId" = $2)
       ON CONFLICT ("githubRepoId") DO UPDATE SET "fullName" = EXCLUDED."fullName", "updatedAt" = NOW()
       WHERE "GithubRepository"."organizationId" = EXCLUDED."organizationId"
       RETURNING id, "organizationId", "githubInstallationId", "githubRepoId", "fullName", "docId", "createdAt", "updatedAt"`,
      [organizationId, input.githubInstallationId, String(input.githubRepoId), input.fullName],
    );
    return firstOwnedRow(res.rows, "repository");
  }

  public async unlinkRepository(orgSlug: string, repoId: string): Promise<void> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    await this.pool.query(
      `DELETE FROM "GithubRepository" WHERE "organizationId" = $1 AND id = $2`,
      [organizationId, repoId],
    );
  }

  public async assignRepository(orgSlug: string, repoId: string, docId: string | null): Promise<void> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    const result = await this.pool.query(
      `UPDATE "GithubRepository" SET "docId" = $3, "updatedAt" = NOW()
       WHERE "organizationId" = $1 AND id = $2
         AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM "Doc" WHERE id = $3 AND "organizationId" = $1))`,
      [organizationId, repoId, docId],
    );
    if (result.rowCount === 0) throw new GithubNotFoundError("repository");
  }

  public async findRepositoryByGithubRepoId(githubRepoId: string): Promise<GithubRepositoryRecord | null> {
    const res = await this.pool.query<GithubRepositoryRecord>(
      `SELECT id, "organizationId", "githubInstallationId", "githubRepoId", "fullName", "docId", "createdAt", "updatedAt"
       FROM "GithubRepository"
       WHERE "githubRepoId" = $1`,
      [githubRepoId],
    );
    return res.rows[0] ?? null;
  }

  // ---------------------------------------------------------------------------
  // Branch Mappings
  // ---------------------------------------------------------------------------

  public async createMapping(
    orgSlug: string,
    githubRepoId: string,
    input: CreateMappingInput,
  ): Promise<GithubRepoBranchMappingRecord> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    // Both the linked repository and the target doc must belong to this organization; never overwrite another org's mapping.
    const res = await this.pool.query<GithubRepoBranchMappingRecord>(
      `INSERT INTO "GithubRepoBranchMapping" (id, "organizationId", "githubRepoId", "branchName", "specPath", "docId", "createdAt", "updatedAt")
       SELECT gen_random_uuid(), $1, $2, $3, $4, $5, NOW(), NOW()
       WHERE EXISTS (SELECT 1 FROM "GithubRepository" WHERE "organizationId" = $1 AND "githubRepoId" = $2)
         AND EXISTS (SELECT 1 FROM "Doc" WHERE "organizationId" = $1 AND id = $5)
       ON CONFLICT ("githubRepoId", "branchName", "specPath") DO UPDATE SET "docId" = EXCLUDED."docId", "updatedAt" = NOW()
       WHERE "GithubRepoBranchMapping"."organizationId" = EXCLUDED."organizationId"
       RETURNING id, "organizationId", "githubRepoId", "branchName", "specPath", "docId", "createdAt", "updatedAt"`,
      [organizationId, githubRepoId, input.branchName, input.specPath, input.docId],
    );
    return firstOwnedRow(res.rows, "mapping");
  }

  public async listMappingsForDoc(orgSlug: string, docId: string): Promise<GithubRepoBranchMappingRecord[]> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    const result = await this.pool.query<GithubRepoBranchMappingRecord>(
      `SELECT id, "organizationId", "githubRepoId", "branchName", "specPath", "docId", "createdAt", "updatedAt"
       FROM "GithubRepoBranchMapping" WHERE "organizationId" = $1 AND "docId" = $2 ORDER BY "createdAt" DESC`,
      [organizationId, docId],
    );
    return result.rows;
  }

  public async deleteMapping(orgSlug: string, mappingId: string): Promise<void> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    await this.pool.query(
      `DELETE FROM "GithubRepoBranchMapping" WHERE "organizationId" = $1 AND id = $2`,
      [organizationId, mappingId],
    );
  }

  public async findMappingsForBranch(
    githubRepoId: string,
    branchName: string,
  ): Promise<GithubRepoBranchMappingRecord[]> {
    const res = await this.pool.query<GithubRepoBranchMappingRecord>(
      `SELECT id, "organizationId", "githubRepoId", "branchName", "specPath", "docId", "createdAt", "updatedAt"
       FROM "GithubRepoBranchMapping"
       WHERE "githubRepoId" = $1 AND "branchName" = $2`,
      [githubRepoId, branchName],
    );
    return res.rows;
  }

  // ---------------------------------------------------------------------------
  // Push webhook processing
  // ---------------------------------------------------------------------------

  private async organizationIdForSlug(orgSlug: string): Promise<string> {
    const result = await this.pool.query<{ id: string }>('SELECT "id" FROM "Organization" WHERE slug = $1', [orgSlug]);
    const row = result.rows[0];
    if (!row) {
      throw new GithubNotFoundError("organization");
    }
    return row.id;
  }
  /** Returns false when this delivery was already accepted (a replay). */
  public async claimWebhookDelivery(deliveryId: string, event: string): Promise<boolean> {
    // shortcut: rows are never pruned; add a receivedAt-based cleanup job if the table grows large.
    const result = await this.pool.query(
      `INSERT INTO "GithubWebhookDelivery" ("deliveryId", event) VALUES ($1, $2) ON CONFLICT ("deliveryId") DO NOTHING`,
      [deliveryId, event],
    );
    return result.rowCount === 1;
  }

  /** Lets GitHub redeliver when accepting the event failed after the claim. */
  public async releaseWebhookDelivery(deliveryId: string): Promise<void> {
    await this.pool.query(`DELETE FROM "GithubWebhookDelivery" WHERE "deliveryId" = $1`, [deliveryId]);
  }

  public async processPushWebhook(payload: PushWebhookPayload): Promise<{
    readonly repoFound: boolean;
    readonly mappings: readonly GithubRepoBranchMappingRecord[];
  }> {
    const githubRepoId = String(payload.repository.id);
    const repo = await this.findRepositoryByGithubRepoId(githubRepoId);
    if (repo === null) {
      return { repoFound: false, mappings: [] };
    }

    const branchName = payload.ref.replace("refs/heads/", "");
    const mappings = await this.findMappingsForBranch(githubRepoId, branchName);
    return { repoFound: true, mappings };
  }

  public async simulatedPush(orgSlug: string, mappingId: string): Promise<PushWebhookPayload | null> {
    const organizationId = await this.organizationIdForSlug(orgSlug);
    const result = await this.pool.query<{ readonly branchName: string; readonly githubRepoId: string; readonly fullName: string; readonly githubInstallationId: string }>(
      `SELECT m."branchName", m."githubRepoId", r."fullName", r."githubInstallationId"
       FROM "GithubRepoBranchMapping" m JOIN "GithubRepository" r ON r."githubRepoId" = m."githubRepoId" AND r."organizationId" = m."organizationId"
       WHERE m."organizationId" = $1 AND m.id = $2 LIMIT 1`, [organizationId, mappingId],
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return { ref: `refs/heads/${row.branchName}`, after: "simulated", repository: { id: Number(row.githubRepoId), full_name: row.fullName }, installation: { id: Number(row.githubInstallationId) } };
  }

  // ---------------------------------------------------------------------------
  // Pull request webhook processing
  // ---------------------------------------------------------------------------

  public async processPullRequestWebhook(payload: PullRequestWebhookPayload): Promise<{
    readonly repoFound: boolean;
    readonly mappings: readonly GithubRepoBranchMappingRecord[];
  }> {
    const githubRepoId = String(payload.repository.id);
    const repo = await this.findRepositoryByGithubRepoId(githubRepoId);
    if (repo === null) {
      return { repoFound: false, mappings: [] };
    }

    const headBranch = payload.pull_request.head.ref;
    const mappings = await this.findMappingsForBranch(githubRepoId, headBranch);
    return { repoFound: true, mappings };
  }
}
