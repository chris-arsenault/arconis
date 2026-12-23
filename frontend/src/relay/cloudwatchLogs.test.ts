import { describe, expect, it, vi } from "vitest";
import {
  createCloudWatchLogSink,
  type CloudWatchLogEvent,
  type CloudWatchLogsTransport,
} from "./cloudwatchLogs";

function transportDouble() {
  const created: Array<{ group: string; stream: string }> = [];
  const batches: Array<{ group: string; stream: string; events: CloudWatchLogEvent[] }> = [];
  const transport: CloudWatchLogsTransport = {
    createLogStream: vi.fn<CloudWatchLogsTransport["createLogStream"]>((group, stream) => {
      created.push({ group, stream });
      return Promise.resolve();
    }),
    putLogEvents: vi.fn<CloudWatchLogsTransport["putLogEvents"]>((group, stream, events) => {
      batches.push({ group, stream, events });
      return Promise.resolve();
    }),
  };
  return { transport, created, batches };
}

describe("CloudWatch log sink", () => {
  it("creates the stream once, sorts events chronologically and flushes cleanly", async () => {
    const { transport, created, batches } = transportDouble();
    const sink = createCloudWatchLogSink({
      logGroupName: "/aws/arconis/relay",
      logStreamName: "i-12345",
      transport,
      flushIntervalMs: 60_000,
    });

    sink.enqueue('{"event":"b"}', 200);
    sink.enqueue('{"event":"a"}', 100);
    await sink.flush();

    sink.enqueue('{"event":"c"}', 300);
    await sink.close();

    expect(created).toEqual([{ group: "/aws/arconis/relay", stream: "i-12345" }]);
    expect(batches).toHaveLength(2);
    expect(batches[0].events.map((e) => e.message)).toEqual(['{"event":"a"}', '{"event":"b"}']);
    expect(batches[1].events.map((e) => e.message)).toEqual(['{"event":"c"}']);
  });

  it("ignores ResourceAlreadyExistsException and recreates on ResourceNotFoundException", async () => {
    const exists = Object.assign(new Error("exists"), { name: "ResourceAlreadyExistsException" });
    const missing = Object.assign(new Error("missing"), { name: "ResourceNotFoundException" });
    const createLogStream = vi
      .fn<CloudWatchLogsTransport["createLogStream"]>()
      .mockRejectedValueOnce(exists)
      .mockResolvedValueOnce(undefined);
    const putLogEvents = vi
      .fn<CloudWatchLogsTransport["putLogEvents"]>()
      .mockRejectedValueOnce(missing)
      .mockResolvedValueOnce(undefined);

    const sink = createCloudWatchLogSink({
      logGroupName: "/aws/arconis/relay",
      logStreamName: "i-12345",
      transport: { createLogStream, putLogEvents },
      flushIntervalMs: 60_000,
    });

    sink.enqueue('{"event":"retry"}', 100);
    await sink.close();

    expect(createLogStream).toHaveBeenCalledTimes(2);
    expect(putLogEvents).toHaveBeenCalledTimes(2);
  });

  it("caps queue size and swallows CloudWatch transport failures", async () => {
    const { transport, batches } = transportDouble();
    const sink = createCloudWatchLogSink({
      logGroupName: "/aws/arconis/relay",
      logStreamName: "i-12345",
      transport,
      maxQueueSize: 2,
      maxBatchEvents: 10,
      flushIntervalMs: 60_000,
    });

    sink.enqueue("first", 1);
    sink.enqueue("second", 2);
    sink.enqueue("third", 3);
    await sink.close();
    expect(batches[0].events.map((e) => e.message)).toEqual(["second", "third"]);

    const failing = createCloudWatchLogSink({
      logGroupName: "/aws/arconis/relay",
      logStreamName: "i-12345",
      transport: {
        createLogStream: () => Promise.reject(new Error("network down")),
        putLogEvents: () => Promise.reject(new Error("network down")),
      },
      flushIntervalMs: 60_000,
    });
    failing.enqueue("dropped", 1);
    await expect(failing.close()).resolves.toBeUndefined();
  });
});
