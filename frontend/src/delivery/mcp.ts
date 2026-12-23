import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { tokenCaller } from "../relay/accessTokens";
import { reportEvent, reportFailure } from "../relay/errors";
import { SCOPES } from "../protocol/mcp";
import { DeliveryError, deliveryDiscoveryPath, type DeliveryService } from "./hosted";
import { operations } from "./actions";
import { deliveryInstructions } from "./review";
import { uploadSchema } from "./hosted";
import { fileSearch } from "./search";

function response(value: unknown) {
  const data = JSON.stringify(value);
  const reply = {
    content: [{ type: "text" as const, text: data }],
    structuredContent: { data: value },
  };
  if (Buffer.byteLength(JSON.stringify(reply)) > 850_000)
    throw new Error("Select a smaller result or download the project files.");
  return reply;
}
async function traceTool<T>(operation: string, work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await work();
    reportEvent("tool_finished", {
      surface: "delivery_mcp",
      operation,
      outcome: "succeeded",
      durationMs: Math.round((performance.now() - started) * 10) / 10,
    });
    return result;
  } catch (error) {
    const durationMs = Math.round((performance.now() - started) * 10) / 10;
    if (error instanceof DeliveryError) {
      reportEvent(
        "tool_finished",
        {
          surface: "delivery_mcp",
          operation,
          outcome: "refused",
          status: error.status,
          durationMs,
        },
        "warn"
      );
      throw error;
    }
    reportFailure("delivery_mcp_tool", error, {
      surface: "delivery_mcp",
      operation,
      outcome: "failed",
      durationMs,
    });
    throw error;
  }
}

function register(server: McpServer, service: DeliveryService, user: string) {
  server.registerTool(
    "list_projects",
    { description: "Find your Arconis Delivery projects." },
    () => traceTool("list_projects", async () => response(await service.list(user)))
  );
  server.registerTool(
    "create_project",
    { description: "Create a standalone project.", inputSchema: { title: z.string().min(1) } },
    ({ title }) =>
      traceTool("create_project", async () => response(await service.create(user, title)))
  );
  server.registerTool(
    "download_project",
    {
      description: "Get a signed link to the current portable project revision.",
      inputSchema: { project: z.string() },
    },
    ({ project }) =>
      traceTool("download_project", async () => response(await service.download(user, project)))
  );
  server.registerTool(
    "batch_edit",
    {
      description:
        "Apply ordinary Delivery CLI edits together. Use the displayed titles or numbers. Do not include the command prefix. For example: work edit Districts --next 'Add interior parks'.",
      inputSchema: { project: z.string(), target: z.string(), edits: z.array(z.string()).min(1) },
    },
    ({ project, target, edits }) =>
      traceTool("batch_edit", async () =>
        response(await service.batch(user, project, target, edits))
      )
  );
  registerArtifacts(server, service, user);
  registerOperations(server, service, user);
}

function registerArtifacts(server: McpServer, service: DeliveryService, user: string) {
  server.registerTool(
    "begin_upload",
    {
      description:
        "Get a signed PUT link for attachment bytes. Supply byte count and base64 SHA-256. Send the given headers with the upload.",
      inputSchema: { project: z.string(), ...uploadSchema.shape },
    },
    ({ project, size, checksum }) =>
      traceTool("begin_upload", async () =>
        response(await service.stage(user, project, size, checksum))
      )
  );
  server.registerTool(
    "attach_upload",
    {
      description: "Attach an uploaded screenshot to the exact result under review.",
      inputSchema: {
        project: z.string(),
        target: z.string(),
        path: z.string(),
        transfer: z.string(),
      },
    },
    ({ project, ...input }) =>
      traceTool("attach_upload", async () => response(await service.attach(user, project, input)))
  );
  server.registerTool(
    "file_search",
    {
      description:
        "Find Markdown sections by words in their title, tags, heading, or text. Pass a result's path as target to file_read and include its section when present. Start with a short query such as 'district coverage'.",
      inputSchema: fileSearch.extend({ project: z.string() }),
      annotations: { readOnlyHint: true },
    },
    ({ project, ...args }) =>
      traceTool("file_search", async () =>
        response(await service.call(user, project, { operation: "file_search", args }))
      )
  );
  server.registerTool(
    "open_file",
    {
      description:
        "Download a diagram, design document, dataset or review artifact by project path.",
      inputSchema: { project: z.string(), target: z.string() },
    },
    ({ project, target }) =>
      traceTool("open_file", async () => response(await service.readFile(user, project, target)))
  );
}
function registerOperations(server: McpServer, service: DeliveryService, user: string) {
  for (const [name, operation] of Object.entries(operations)) {
    if (!(operation.schema instanceof z.ZodObject)) continue;
    const schema = operation.schema.extend({ project: z.string() });
    server.registerTool(
      name,
      {
        description: operationDescriptions[name] ?? name.replaceAll("_", " "),
        inputSchema: schema,
        annotations: { readOnlyHint: operation.read },
      },
      ({ project, ...args }) =>
        traceTool(name, async () =>
          response(await service.call(user, z.string().parse(project), { operation: name, args }))
        )
    );
  }
}
const operationDescriptions: Record<string, string> = {
  work_read:
    "Read one item with live ancestor guidance and current result. Use review=true for the guided design review.",
  work_add:
    "Create independent work under an existing item. Pass source references in from to link the work to its basis.",
  work_edit:
    "Change only supplied fields of the selected work item. Keep unrelated work and governing decisions.",
  result_add:
    "Record what changed and the design state it was based on. Follow with attach_upload for an image.",
  review_add: "Record accepted parts and remaining work against an exact result.",
  link_add:
    "Relate work, design sections, dataset row keys, diagram objects or results. Supply the purpose of the link.",
  link_list: "List relationships from either endpoint.",
  dataset_read: "Read the schema or filter and project rows by fields and key.",
  file_list:
    "List project files with their paths, titles, and tags. An optional tag matches exactly.",
  file_read:
    "Read a file by path. Pass a section from file_search to read just that Markdown section.",
  file_write: "Save a mutable design document, typed dataset, or portable Draw file in a project.",
};

export function deliveryMcp(
  service: DeliveryService,
  resource: string,
  issuer: string,
  verify = tokenCaller
) {
  const metadataUrl = new URL(deliveryDiscoveryPath, resource).href;
  const challenge = () => {
    reportEvent(
      "mcp_request_refused",
      { surface: "delivery_mcp", reason: "authentication_required" },
      "warn"
    );
    return Response.json(
      { error: "Sign in to Arconis Delivery." },
      { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${metadataUrl}"` } }
    );
  };
  return async (request: Request) => {
    if (request.method === "GET" && new URL(request.url).pathname === deliveryDiscoveryPath)
      return Response.json({
        resource,
        authorization_servers: [issuer],
        scopes_supported: SCOPES,
        bearer_methods_supported: ["header"],
        resource_name: "Arconis Delivery",
      });
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return challenge();
    try {
      const caller = await verify(authorization.slice(7));
      if (!caller) return challenge();
      return executeCall(request, service, caller.user);
    } catch (error) {
      const errorId = reportFailure("delivery_mcp_verify_token", error, {
        surface: "delivery_mcp",
      });
      return Response.json(
        { error: "Arconis could not verify sign-in. Retry later.", errorId },
        { status: 503 }
      );
    }
  };
}

async function executeCall(request: Request, service: DeliveryService, user: string) {
  if (request.method === "GET")
    return new Response(null, { status: 405, headers: { allow: "POST" } });
  const server = new McpServer(
    { name: "Arconis Delivery", version: "1.0.0" },
    { instructions: deliveryInstructions }
  );
  register(server, service, user);
  server.server.onerror = (error) =>
    reportFailure("delivery_mcp_transport", error, { surface: "delivery_mcp" });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    const reply = await transport.handleRequest(request);
    return new Response(reply.body ? await reply.text() : null, {
      status: reply.status,
      headers: reply.headers,
    });
  } finally {
    await server.close();
  }
}
