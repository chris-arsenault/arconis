import {
  CloudWatchLogsClient,
  CreateLogStreamCommand,
  PutLogEventsCommand,
} from "@aws-sdk/client-cloudwatch-logs";

export interface CloudWatchLogEvent {
  timestamp: number;
  message: string;
}

export interface CloudWatchLogsTransport {
  createLogStream(logGroupName: string, logStreamName: string): Promise<void>;
  putLogEvents(
    logGroupName: string,
    logStreamName: string,
    events: CloudWatchLogEvent[]
  ): Promise<void>;
}

export interface CloudWatchLogLimits {
  flushIntervalMs: number;
  maxBatchEvents: number;
  maxBatchBytes: number;
  maxQueueSize: number;
}

export type CloudWatchLogSinkOptions = {
  logGroupName: string;
  logStreamName: string;
  transport: CloudWatchLogsTransport;
} & Partial<CloudWatchLogLimits>;

export interface CloudWatchLogSink {
  enqueue(line: string, timestamp?: number): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

const EVENT_OVERHEAD_BYTES = 26;
const MAX_MESSAGE_BYTES = 240_000;
const DEFAULT_LIMITS: CloudWatchLogLimits = {
  flushIntervalMs: 2_000,
  maxBatchEvents: 100,
  maxBatchBytes: 256 * 1024,
  maxQueueSize: 1_000,
};

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

function clampMessage(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= MAX_MESSAGE_BYTES) return line;
  const suffix = "...[truncated]";
  return `${line.slice(0, MAX_MESSAGE_BYTES - suffix.length)}${suffix}`;
}

function takeBatch(
  queue: CloudWatchLogEvent[],
  maxBatchEvents: number,
  maxBatchBytes: number
): CloudWatchLogEvent[] {
  const batch: CloudWatchLogEvent[] = [];
  let bytes = 0;
  while (queue.length > 0 && batch.length < maxBatchEvents) {
    const next = queue[0];
    const nextBytes = Buffer.byteLength(next.message, "utf8") + EVENT_OVERHEAD_BYTES;
    if (batch.length > 0 && bytes + nextBytes > maxBatchBytes) break;
    queue.shift();
    batch.push(next);
    bytes += nextBytes;
  }
  batch.sort((a, b) => a.timestamp - b.timestamp);
  return batch;
}

export function awsCloudWatchLogsTransport(region?: string): CloudWatchLogsTransport {
  const client = new CloudWatchLogsClient(region ? { region } : {});
  return {
    createLogStream: async (logGroupName, logStreamName) => {
      await client.send(new CreateLogStreamCommand({ logGroupName, logStreamName }));
    },
    putLogEvents: async (logGroupName, logStreamName, logEvents) => {
      await client.send(new PutLogEventsCommand({ logGroupName, logStreamName, logEvents }));
    },
  };
}

class CloudWatchBatcher implements CloudWatchLogSink {
  private readonly limits: CloudWatchLogLimits;
  private queue: CloudWatchLogEvent[] = [];
  private streamReady = false;
  private activeFlush: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly options: CloudWatchLogSinkOptions) {
    this.limits = { ...DEFAULT_LIMITS, ...options };
  }

  enqueue(line: string, timestamp = Date.now()) {
    if (this.closed || !line) return;
    if (this.queue.length >= this.limits.maxQueueSize)
      this.queue = this.queue.slice(this.queue.length - this.limits.maxQueueSize + 1);
    this.queue.push({ timestamp, message: clampMessage(line) });
    if (this.queue.length >= this.limits.maxBatchEvents) {
      void this.flush();
      return;
    }
    this.schedule();
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.activeFlush ??= this.drain().finally(() => {
      this.activeFlush = null;
      if (!this.closed && this.queue.length > 0) this.schedule();
    });
    return this.activeFlush;
  }

  async close() {
    this.closed = true;
    await this.flush();
  }

  private schedule() {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.limits.flushIntervalMs);
    this.timer.unref();
  }

  private async ensureStream() {
    if (this.streamReady) return;
    try {
      await this.options.transport.createLogStream(
        this.options.logGroupName,
        this.options.logStreamName
      );
    } catch (error) {
      if (errorName(error) !== "ResourceAlreadyExistsException") throw error;
    }
    this.streamReady = true;
  }

  private async sendBatch(batch: CloudWatchLogEvent[]) {
    const { logGroupName, logStreamName, transport } = this.options;
    await this.ensureStream();
    try {
      await transport.putLogEvents(logGroupName, logStreamName, batch);
    } catch (error) {
      if (errorName(error) !== "ResourceNotFoundException") throw error;
      this.streamReady = false;
      await this.ensureStream();
      await transport.putLogEvents(logGroupName, logStreamName, batch);
    }
  }

  private async drain() {
    while (this.queue.length > 0) {
      const batch = takeBatch(this.queue, this.limits.maxBatchEvents, this.limits.maxBatchBytes);
      if (batch.length === 0) break;
      try {
        await this.sendBatch(batch);
      } catch {
        break;
      }
    }
  }
}

/**
 * Non-blocking, bounded CloudWatch Logs batcher for the EC2 relay. Failures are swallowed so
 * telemetry outages never disrupt rooms or MCP calls.
 */
export function createCloudWatchLogSink(options: CloudWatchLogSinkOptions): CloudWatchLogSink {
  return new CloudWatchBatcher(options);
}
