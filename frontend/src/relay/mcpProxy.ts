import type { RelayStatus } from "../collaboration/serviceProtocol";
import {
  MCP_PATH,
  MCP_RELAY_PATH,
  SCOPES,
  resourceMetadata,
  type McpConfig,
  type TokenVerifier,
} from "../protocol/mcp";
import { reportEvent, reportFailure } from "./errors";
import { hostedToolsMetadata } from "../agents/roomTools";
import { AGENT_INSTRUCTIONS } from "../agents/instructions";
import {
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from "@modelcontextprotocol/sdk/types.js";

interface AlbFields {
  path: string;
  httpMethod: string;
  headers: Record<string, string>;
  body: string | null;
  isBase64Encoded: boolean;
}
export type AlbRequest = Pick<AlbFields, "path" | "httpMethod"> &
  Partial<Omit<AlbFields, "path" | "httpMethod">>;

type RpcRequest = {
  jsonrpc: "2.0";
  method: string;
  params: unknown;
} & ({ kind: "notification" } | { kind: "request"; id: string | number });

interface AlbResponse {
  statusCode: number;
  isBase64Encoded: boolean;
  headers: Record<string, string>;
  body: string;
}

const AVAILABILITY: Record<RelayStatus, string> = {
  stopped:
    "The Arconis relay is stopped. Open the room in Arconis and start the relay, then reconnect the assistant.",
  starting: "The Arconis relay is starting. Keep the room open and retry shortly.",
  stopping:
    "The Arconis relay is stopping. Wait for it to stop, then start it from the room and reconnect.",
  running: "The Arconis relay is not accepting requests yet. Keep the room open and retry shortly.",
  limit:
    "The Arconis relay has reached its monthly spending limit. It cannot accept agent requests until the limit resets or the owner raises it.",
};

function reply(
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {}
): AlbResponse {
  return {
    statusCode,
    isBase64Encoded: false,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
    body: body === undefined ? "" : JSON.stringify(body),
  };
}

function parseRequest(raw: string): RpcRequest | null {
  try {
    const request = JSON.parse(raw) as Record<string, unknown>;
    if (request?.jsonrpc !== "2.0" || typeof request.method !== "string") return null;
    const content = { jsonrpc: "2.0" as const, method: request.method, params: request.params };
    return typeof request.id === "string" || typeof request.id === "number"
      ? { ...content, kind: "request", id: request.id }
      : { ...content, kind: "notification" };
  } catch {
    return null;
  }
}

function copyHeaders(headers: Headers, names: string[]) {
  const result: Record<string, string> = {};
  for (const name of names) {
    const value = headers.get(name);
    if (value !== null) result[name] = value;
  }
  return result;
}

function requestBody(event: AlbFields) {
  const raw = event.body ?? "";
  return event.isBase64Encoded ? Buffer.from(raw, "base64").toString("utf8") : raw;
}

/** MCP stays on the relay; this stateless entry point translates availability failures only. */
export class McpProxy {
  constructor(
    private config: McpConfig,
    private verify: TokenVerifier,
    private status: () => Promise<RelayStatus>,
    private upstream: typeof fetch = fetch,
    private start: (() => Promise<RelayStatus>) | null = null
  ) {}

  async handle(input: AlbRequest) {
    const event: AlbFields = { headers: {}, body: "", isBase64Encoded: false, ...input };
    if (event.path.startsWith("/.well-known/oauth-protected-resource"))
      return reply(200, resourceMetadata(this.config));
    if (event.path !== MCP_PATH) return null;
    const headers = new Headers(event.headers);
    const refused = await this.authenticate(headers.get("authorization") ?? "");
    if (refused) return refused;
    if (event.httpMethod !== "POST")
      return reply(
        405,
        { error: "Use POST for MCP requests and close_room to leave a room." },
        { allow: "POST" }
      );
    const raw = requestBody(event);
    const request = parseRequest(raw);
    if (!request) return reply(400, { error: "Expected an MCP JSON-RPC request." });
    const response = await this.forward(request, raw, headers);
    if (response) return response;
    return this.availabilityReply(request);
  }

  private async availabilityReply(request: RpcRequest) {
    try {
      let state = await this.status();
      if (state === "stopped" && this.start) state = await this.start();
      if (this.start && state !== "limit") return this.startingReply(request, state);
      return this.unavailable(request, AVAILABILITY[state]);
    } catch (error) {
      const errorId = reportFailure("mcp_availability", error);
      return this.unavailable(
        request,
        `The Arconis relay is unavailable and its status could not be checked. Retry later. Error reference: ${errorId}.`
      );
    }
  }

  private startingReply(request: RpcRequest, state: RelayStatus) {
    if (request.kind === "notification") return reply(202, undefined);
    const envelope = { jsonrpc: "2.0", id: request.id };
    if (request.method === "tools/list")
      return reply(200, { ...envelope, result: { tools: hostedToolsMetadata() } });
    if (request.method === "initialize") {
      const params = request.params as { protocolVersion: unknown } | null;
      const version =
        typeof params?.protocolVersion === "string" &&
        SUPPORTED_PROTOCOL_VERSIONS.includes(params.protocolVersion)
          ? params.protocolVersion
          : LATEST_PROTOCOL_VERSION;
      return reply(200, {
        ...envelope,
        result: {
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: { name: "arconis", version: "3.0.0" },
          instructions: `${AGENT_INSTRUCTIONS}\nThe relay is ${state}; retry room tools shortly. No browser activation step is needed.`,
        },
      });
    }
    return this.unavailable(
      request,
      state === "starting"
        ? "The Arconis relay is starting automatically. Retry shortly; no browser activation step is needed."
        : AVAILABILITY[state]
    );
  }

  private async authenticate(authorization: string) {
    const token = /^Bearer (.+)$/i.exec(authorization)?.[1];
    try {
      const caller = token ? await this.verify(token) : null;
      if (!caller) {
        reportEvent(
          "mcp_request_refused",
          { surface: "mcp_proxy", reason: "authentication_required" },
          "warn"
        );
        const metadata = `${new URL(this.config.resource).origin}/.well-known/oauth-protected-resource${MCP_PATH}`;
        return reply(
          401,
          { error: "invalid_token", error_description: "Sign in to Arconis to use agents." },
          {
            "www-authenticate": `Bearer resource_metadata="${metadata}", scope="${SCOPES.join(" ")}"`,
          }
        );
      }
    } catch (error) {
      const errorId = reportFailure("proxy_verify_token", error);
      return reply(503, { error: "Arconis could not verify sign-in. Retry later.", errorId });
    }
    return null;
  }

  private async forward(
    request: RpcRequest,
    raw: string,
    headers: Headers
  ): Promise<AlbResponse | null> {
    // X-Ahara-Auth: key marks a token the edge swapped from an API key; the relay host's key rule
    // checks it against the key issuer, as the MCP host's did.
    const forwarded = new Headers({
      ...copyHeaders(headers, [
        "authorization",
        "x-ahara-auth",
        "mcp-protocol-version",
        "mcp-session-id",
      ]),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    });
    try {
      const response = await this.upstream(new URL(MCP_RELAY_PATH, this.config.resource), {
        method: "POST",
        headers: forwarded,
        body: raw,
        signal: AbortSignal.timeout(25_000),
        redirect: "error",
      });
      // Relay-authored errors already carry their own explanation. ALB failures are bare HTML.
      const contentType = response.headers.get("content-type") ?? "";
      if (response.status < 500 || contentType.includes("application/json")) {
        return {
          statusCode: response.status,
          headers: {
            "cache-control": "no-store",
            ...copyHeaders(response.headers, [
              "content-type",
              "www-authenticate",
              "retry-after",
              "allow",
              "mcp-session-id",
            ]),
          },
          isBase64Encoded: false,
          body: await response.text(),
        };
      }
      await response.body?.cancel();
      if (response.status !== 503) {
        reportEvent(
          "mcp_proxy_upstream_error",
          { surface: "mcp_proxy", upstreamStatus: response.status, rpcMethod: request.method },
          "error"
        );
        return this.unavailable(
          request,
          "The load balancer could not receive the Arconis relay's response. The outcome of any edit is unverified. Read the canvas before retrying an edit."
        );
      }
      return null;
    } catch (error) {
      // Do not retry a forwarded write: it may have committed before its response was lost.
      const errorId = reportFailure("mcp_forward", error);
      return this.unavailable(
        request,
        `Arconis could not receive the relay's response. Error reference: ${errorId}. The outcome of any edit is unverified. Read the canvas before retrying an edit.`
      );
    }
  }

  private unavailable(request: RpcRequest, message: string) {
    if (request.kind === "notification") return reply(202, undefined);
    const envelope = { jsonrpc: "2.0", id: request.id };
    if (request.method === "tools/call")
      return reply(
        200,
        { ...envelope, result: { isError: true, content: [{ type: "text", text: message }] } },
        { "retry-after": "10" }
      );
    return reply(503, { ...envelope, error: { code: -32000, message } }, { "retry-after": "10" });
  }
}
