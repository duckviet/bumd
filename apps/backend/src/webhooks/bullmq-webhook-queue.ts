import { Queue, type JobsOptions } from "bullmq";
import type { WebhookQueue } from "./webhook-ports.js";
import type { WebhookDeliveryJob } from "./webhook-types.js";
import { logBullMqErrors } from "../queue/bullmq-errors.js";

export const WEBHOOK_QUEUE_NAME = "webhooks";

export class BullMqWebhookQueue implements WebhookQueue {
  private readonly queue: Queue<WebhookDeliveryJob>;

  public constructor(connection: ConstructorParameters<typeof Queue<WebhookDeliveryJob>>[1]) {
    this.queue = logBullMqErrors(new Queue<WebhookDeliveryJob>(WEBHOOK_QUEUE_NAME, connection), WEBHOOK_QUEUE_NAME);
  }

  // Nest calls this for factory-provided instances too; an open Queue keeps a Redis socket alive past shutdown.
  public async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }

  public async enqueueDelivery(input: {
    readonly job: WebhookDeliveryJob;
    readonly delayMs: number;
  }): Promise<void> {
    const options: JobsOptions = {
      jobId: `webhook-${input.job.event.id}-${input.job.webhookId}-${input.job.attemptNumber}`,
      attempts: 1,
      delay: input.delayMs,
    };
    await this.queue.add("deliver-webhook", input.job, options);
  }
}
