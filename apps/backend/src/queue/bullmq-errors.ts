import { Logger } from "@nestjs/common";

type ErrorEmitter = { on(event: "error", listener: (error: Error) => void): unknown };

const logger = new Logger("BullMq");

/**
 * BullMQ workers and queues emit "error" on Redis failures; without a listener Node turns that into an
 * unhandled rejection and kills the process. Logs only the queue name and error class: ioredis messages
 * can echo connection details.
 */
export function logBullMqErrors<T extends ErrorEmitter>(emitter: T, queueName: string): T {
  emitter.on("error", (error) => {
    logger.error(`BullMQ ${queueName} error: ${error.name}`);
  });
  return emitter;
}
