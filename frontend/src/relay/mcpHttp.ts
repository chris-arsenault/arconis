import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AgentSessions } from "./agentSessions";
import { createMcpServer } from "./mcp";
import type { AgentPictureStorage } from "./agentPictures";
import type { AgentWorkspaceStorage } from "./agentWorkspaceStorage";
import type { Relay } from "./relay";
import {
  authModeOf,
  diagnosticTag,
  httpLogLevel,
  mcpRpcSummary,
  normalizeRoute,
  reportAccess,
  reportEvent,
  reportFailure,
  requestLogContext,
} from "./errors";
import {
  MCP_PATH,
  MCP_RELAY_PATH,
  SCOPES,
  resourceMetadata,
  type Caller,
  type McpConfig,
  type TokenVerifier,
} from "../protocol/mcp";
const MAX_BODY_BYTES = 1024 * 1024;
const CALLS_PER_MINUTE = 120;

function json(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("Request too large");
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as unknown) : undefined;
}

type HttpLogDetails = Partial<{
  rpcMethod: string;
  tool: string;
  actorTag: string;
  clientTag: string;
}>;

function logHttp(
  request: IncomingMessage,
  response: ServerResponse,
  route: string,
  work: (details: HttpLogDetails) => Promise<void>
) {
  const requestId = randomUUID();
  const started = performance.now();
  const authMode = authModeOf(request.headers);
  const details: HttpLogDetails = {};
  const fields = () => ({
    surface: "mcp_relay",
    requestId,
    method: request.method ?? "unknown",
    route,
    authMode,
    sessionTag: diagnosticTag(
      request.headers["mcp-session-id"] ?? response.getHeader("mcp-session-id")
    ),
    ...(details.actorTag ? { actorTag: details.actorTag } : {}),
    ...(details.clientTag ? { clientTag: details.clientTag } : {}),
    ...(details.rpcMethod ? { rpcMethod: details.rpcMethod } : {}),
    ...(details.tool ? { tool: details.tool } : {}),
  });
  return requestLogContext.run(
    { requestId, sessionTag: fields().sessionTag, surface: "mcp_relay" },
    () => {
      reportEvent("mcp_http_started", fields());
      response.once("finish", () => {
        const status = response.statusCode;
        reportEvent(
          "mcp_http_finished",
          {
            ...fields(),
            status,
            durationMs: Math.round((performance.now() - started) * 10) / 10,
          },
          httpLogLevel(status)
        );
      });
      response.once("close", () => {
        if (!response.writableFinished)
          reportEvent(
            "mcp_http_aborted",
            { ...fields(), durationMs: Math.round((performance.now() - started) * 10) / 10 },
            "warn"
          );
      });
      return work(details);
    }
  );
}

/**
 * Authenticated MCP requests use disposable transports. Explicit room sessions live independently
 * in the registry, so initialize, HTTP disconnects and reconnects never select or clear a room.
 */
export class AgentGateway {
  private rooms: AgentSessions;
  private calls = new Map<string, number[]>();

  constructor(
    relay: () => Relay,
    private config: McpConfig,
    private verify: TokenVerifier,
    private now: () => number = Date.now,
    pictures: AgentPictureStorage | null = null,
    siteOrigin = "https://arconis.ahara.io",
    private workspaces: AgentWorkspaceStorage | null = null
  ) {
    this.rooms = new AgentSessions(relay, now, pictures, siteOrigin);
  }

  private get origin() {
    return new URL(this.config.resource).origin;
  }

  /** Answers MCP and its discovery document; returns false for anything else. */
  async handle(request: IncomingMessage, response: ServerResponse) {
    const path = (request.url ?? "/").split("?")[0];
    if (path.startsWith("/.well-known/oauth-protected-resource")) {
      const started = performance.now();
      json(response, 200, this.resourceMetadata());
      reportAccess({
        surface: "mcp_relay",
        method: request.method ?? "GET",
        route: normalizeRoute(path),
        status: 200,
        durationMs: performance.now() - started,
        authMode: authModeOf(request.headers),
      });
      return true;
    }
    if (path !== MCP_PATH && path !== MCP_RELAY_PATH) return false;
    await logHttp(request, response, path, (details) => this.serve(request, response, details));
    return true;
  }

  /** RFC 9728: the Ahara Cognito pool is where agents sign in for this endpoint. */
  resourceMetadata() {
    return resourceMetadata(this.config);
  }

  private challenge(response: ServerResponse, description: string) {
    reportEvent("mcp_request_refused", { reason: "authentication_required" }, "warn");
    const metadata = `${this.origin}/.well-known/oauth-protected-resource${MCP_PATH}`;
    json(
      response,
      401,
      { error: "invalid_token", error_description: description },
      {
        "www-authenticate": `Bearer resource_metadata="${metadata}", scope="${SCOPES.join(" ")}"`,
      }
    );
  }

  private async caller(request: IncomingMessage, response: ServerResponse) {
    const header = request.headers.authorization ?? "";
    const token = /^Bearer (.+)$/i.exec(header)?.[1];
    try {
      const caller = token ? await this.verify(token) : null;
      if (!caller) this.challenge(response, "Sign in to Arconis to use agents.");
      return caller;
    } catch (error) {
      const errorId = reportFailure("verify_token", error);
      json(response, 503, {
        error:
          "Arconis could not verify sign-in. Retry later; report the reference if it persists.",
        errorId,
      });
      return null;
    }
  }

  private async serve(request: IncomingMessage, response: ServerResponse, details: HttpLogDetails) {
    const caller = await this.caller(request, response);
    if (!caller) return;
    details.actorTag = diagnosticTag(caller.user);
    details.clientTag = diagnosticTag(caller.clientId);
    reportEvent("mcp_request_authenticated", {
      actorTag: details.actorTag,
      clientTag: details.clientTag,
    });
    if (request.method !== "POST")
      return json(
        response,
        405,
        { error: "Use POST for MCP requests and close_room to leave a room." },
        { allow: "POST" }
      );
    let body: unknown;
    try {
      body = await readBody(request);
    } catch {
      reportEvent("mcp_request_refused", { reason: "invalid_request_body" }, "warn");
      return json(response, 400, { error: "The request body is not valid JSON or is too large." });
    }
    const rpc = mcpRpcSummary(body);
    details.rpcMethod = rpc.rpcMethod;
    details.tool = rpc.tool;
    if (!this.withinRate(caller.user)) {
      reportEvent("mcp_request_refused", { reason: "rate_limited" }, "warn");
      return json(
        response,
        429,
        { error: "Too many requests; slow down." },
        { "retry-after": "10" }
      );
    }
    await this.dispatch(caller, request, response, body);
  }

  private withinRate(user: string) {
    const now = this.now();
    const calls = (this.calls.get(user) ?? []).filter((time) => now - time < 60_000);
    this.calls.set(user, calls);
    if (calls.length >= CALLS_PER_MINUTE) return false;
    calls.push(now);
    return true;
  }

  private async dispatch(
    caller: Caller,
    request: IncomingMessage,
    response: ServerResponse,
    body: unknown
  ) {
    const server = createMcpServer(this.rooms, caller, this.workspaces);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, body);
    } finally {
      await server.close().catch((error: unknown) => reportFailure("mcp_close", error));
    }
  }

  /** Releases idle room peers and expired rate windows. */
  sweep() {
    const now = this.now();
    this.rooms.sweep();
    this.calls.forEach((calls, user) => {
      if (calls.every((time) => now - time >= 60_000)) this.calls.delete(user);
    });
  }

  close() {
    this.rooms.close();
    this.calls.clear();
  }

  get sessionCount() {
    return this.rooms.size;
  }
}
