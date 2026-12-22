import { Controller, Post, Req, HttpException, HttpCode, Inject } from "@nestjs/common";
import { GithubService } from "./github.service.js";
import type { GithubJobData, PushWebhookPayload, PullRequestWebhookPayload } from "./github-types.js";
import { GITHUB_QUEUE, type GithubQueue } from "./github-queue.js";
import { requestId } from "../versions/deploy-errors.js";

type RawBodyRequest = {
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
};

@Controller("v1/github/webhooks")
export class GithubWebhookController {
  public constructor(
    private readonly githubService: GithubService,
    @Inject(GITHUB_QUEUE) private readonly queue: GithubQueue,
  ) {}

  @Post()
  @HttpCode(200)
  public async receive(@Req() req: RawBodyRequest): Promise<{ ok: boolean }> {
    const rawBody: Buffer = req.rawBody ?? Buffer.alloc(0);
    const signature = req.headers["x-hub-signature-256"];
    const event = req.headers["x-github-event"];

    if (typeof signature !== "string" || !this.githubService.verifyWebhookSignature(rawBody, signature)) {
      throw new HttpException(
        { error: { code: "unauthorized", message: "Invalid webhook signature", requestId: requestId(), details: {} } },
        401,
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8")) as unknown;
    } catch {
      throw new HttpException(
        { error: { code: "bad_request", message: "Malformed webhook body", requestId: requestId(), details: {} } },
        400,
      );
    }

    if (event === "push") {
      const pushPayload = payload as PushWebhookPayload;
      const jobData: GithubJobData = { type: "push", payload: pushPayload };
      await this.queue.enqueue(jobData);
    } else if (event === "pull_request") {
      const prPayload = payload as PullRequestWebhookPayload;
      const actionField = (prPayload as Record<string, unknown>)["action"];
      if (actionField === "opened" || actionField === "synchronize" || actionField === "reopened") {
        const jobData: GithubJobData = { type: "pull_request", payload: prPayload };
        await this.queue.enqueue(jobData);
      }
    } else if (event === "installation") {
      await this.handleInstallationEvent(payload);
    }

    return { ok: true };
  }

  private async handleInstallationEvent(payload: unknown): Promise<void> {
    const p = payload as Record<string, unknown>;
    const action = p["action"];
    if (action !== "created" && action !== "deleted") {
      return;
    }

    const installation = p["installation"] as Record<string, unknown> | undefined;
    if (installation === undefined) {
      return;
    }

    const installationId = String(installation["id"]);
    const account = installation["account"] as Record<string, unknown> | undefined;
    const accountName = typeof account?.["login"] === "string" ? account["login"] : "unknown";

    // Find the organizations linked to this installation
    // For now, emit a log — in production this would update the GithubInstallation table
    if (action === "deleted") {
      console.info(`[GithubWebhookController] Installation ${installationId} removed for account ${accountName}`);
    } else {
      console.info(`[GithubWebhookController] Installation ${installationId} created for account ${accountName}`);
    }
  }
}
