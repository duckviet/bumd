import { Queue, type JobsOptions } from "bullmq";
import type { DeployJobData, DeployJobRecord } from "./deploy-types.js";
import type { DeployQueue } from "./deploy-ports.js";
import { DEPLOY_QUEUE_NAME } from "./bullmq-deploy-worker.js";
import { logBullMqErrors } from "../queue/bullmq-errors.js";

export class BullMqDeployQueue implements DeployQueue {
  private readonly queue: Queue<DeployJobData>;

  public constructor(connection: ConstructorParameters<typeof Queue<DeployJobData>>[1]) {
    this.queue = logBullMqErrors(new Queue<DeployJobData>(DEPLOY_QUEUE_NAME, connection), DEPLOY_QUEUE_NAME);
  }

  // Nest calls this for factory-provided instances too; an open Queue keeps a Redis socket alive past shutdown.
  public async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }

  public async enqueueDeploy(data: DeployJobData): Promise<DeployJobRecord> {
    const jobKey = `version:${data.versionId}:parse`;
    const options: JobsOptions = {
      jobId: `version-${data.versionId}-parse`,
      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 1000,
      },
    };
    await this.queue.add("parse-validate-diff-webhook", data, options);
    return {
      id: jobKey,
      versionId: data.versionId,
      jobKey,
      status: "queued",
    };
  }
}
