import { Worker, type Job, type WorkerOptions } from "bullmq";
import type { DeployJobData } from "./deploy-types.js";
import { VersionsWorker } from "./versions-worker.js";
import { logBullMqErrors } from "../queue/bullmq-errors.js";

export const DEPLOY_QUEUE_NAME = "deploy";

export function createBullMqDeployWorker(options: {
  readonly worker: VersionsWorker;
  readonly bullMqOptions: WorkerOptions;
}): Worker<DeployJobData> {
  return logBullMqErrors(new Worker<DeployJobData>(
    DEPLOY_QUEUE_NAME,
    async (job: Job<DeployJobData>) => options.worker.process(job.data),
    options.bullMqOptions,
  ), DEPLOY_QUEUE_NAME);
}

