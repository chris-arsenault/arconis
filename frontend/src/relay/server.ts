import { createServer } from "node:http";
import { hostname } from "node:os";
import { attachRelay } from "./attach";
import { tokenCaller } from "./accessTokens";
import { AgentGateway } from "./mcpHttp";
import type { McpConfig } from "../protocol/mcp";
import { Relay, TICK_MS } from "./relay";
import { s3Pictures } from "./s3Pictures";
import { Uploads } from "./uploads";
import { normalizeRoute, reportAccess, reportEvent, reportFailure, setLogSink } from "./errors";
import { awsCloudWatchLogsTransport, createCloudWatchLogSink } from "./cloudwatchLogs";
import { agentPictureStorage } from "./agentPictures";
import { lambdaWorkspaceStorage } from "./agentWorkspaceStorage";

// The EC2 entry point. A clean exit shuts the instance down (see the unit in user_data); a crash
// restarts the process.
const port = Number(process.env.PORT ?? 8080);
const controlUrl = process.env.CONTROL_URL ?? "";
const allowedOrigin = process.env.ALLOWED_ORIGIN ?? "";
const pictureBucket = process.env.PICTURE_BUCKET ?? "";
const accountsFunction = process.env.ACCOUNTS_FUNCTION;
const logGroupName = process.env.LOG_GROUP_NAME ?? "";
const logStreamName = process.env.LOG_STREAM_NAME || `${hostname()}-${process.pid}`;
if (!controlUrl || !allowedOrigin) throw new Error("CONTROL_URL and ALLOWED_ORIGIN are required.");

const cwSink = logGroupName
  ? createCloudWatchLogSink({
      logGroupName,
      logStreamName,
      transport: awsCloudWatchLogsTransport(process.env.AWS_REGION),
    })
  : null;
if (cwSink) setLogSink((line, timestamp) => cwSink.enqueue(line, timestamp));

const FLUSH_BEFORE_EXIT_MS = 1000;

function flushAndExit(code: number) {
  const timer = setTimeout(() => process.exit(code), FLUSH_BEFORE_EXIT_MS);
  timer.unref();
  void (cwSink?.close() ?? Promise.resolve()).finally(() => process.exit(code));
}

process.on("uncaughtException", (error) => {
  reportFailure("uncaught_exception", error, { surface: "relay_process" });
  flushAndExit(1);
});
process.on("unhandledRejection", (reason) => {
  reportFailure("unhandled_rejection", reason, { surface: "relay_process" });
});
process.on("SIGTERM", () => {
  reportEvent("relay_signal", { surface: "relay_process", signal: "SIGTERM" });
  flushAndExit(0);
});
process.on("SIGINT", () => {
  reportEvent("relay_signal", { surface: "relay_process", signal: "SIGINT" });
  flushAndExit(0);
});

const relay = new Relay({
  now: Date.now,
  stop: (reason) => {
    reportEvent("relay_stopping", { surface: "relay_process", reason });
    flushAndExit(0);
  },
  withinBudget: async () => {
    const response = await fetch(`${controlUrl}/control/status`);
    const { status } = (await response.json()) as { status: string };
    return status !== "limit";
  },
  uploads: pictureBucket ? new Uploads(s3Pictures(pictureBucket)) : null,
});

/** Agents connect over MCP when the deployment names the sign-in service for them. */
function agentGateway() {
  const config: McpConfig = {
    resource: process.env.MCP_RESOURCE ?? "",
    issuer: process.env.AUTH_ISSUER ?? "",
  };
  if (!Object.values(config).every(Boolean)) return null;
  return new AgentGateway(
    () => relay,
    config,
    tokenCaller,
    Date.now,
    agentPictureStorage(allowedOrigin, () => relay),
    allowedOrigin,
    accountsFunction ? lambdaWorkspaceStorage(accountsFunction) : null
  );
}
const agents = agentGateway();

const server = createServer((request, response) => {
  const started = performance.now();
  void (async () => {
    if (agents && (await agents.handle(request, response))) return;
    // The ALB's health check. Everything else here is a WebSocket upgrade.
    const isHealth = request.url === "/health";
    response.statusCode = isHealth ? 200 : 404;
    response.end();
    if (!isHealth) {
      reportAccess({
        surface: "relay_http",
        method: request.method ?? "unknown",
        route: normalizeRoute(request.url ?? "/"),
        status: 404,
        durationMs: performance.now() - started,
      });
    }
  })().catch((error: unknown) => {
    const route = normalizeRoute(request.url ?? "/");
    const errorId = reportFailure("http", error, {
      surface: "relay_http",
      method: request.method ?? "unknown",
      route,
    });
    reportAccess({
      surface: "relay_http",
      method: request.method ?? "unknown",
      route,
      status: 500,
      durationMs: performance.now() - started,
      errorId,
    });
    if (response.headersSent) return response.end();
    response.writeHead(500, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ error: "Arconis could not complete the request.", errorId }));
  });
});
attachRelay(server, () => relay, { allowedOrigin, accepting: () => true });
server.listen(port, () => {
  const address = server.address();
  const listeningPort = typeof address === "object" ? (address?.port ?? port) : port;
  console.log(`Relay listening on ${listeningPort}`);
  reportEvent("relay_started", {
    surface: "relay_process",
    port: listeningPort,
    cloudwatch: Boolean(cwSink),
  });
});
setInterval(() => {
  relay.tick();
  agents?.sweep();
}, TICK_MS);
