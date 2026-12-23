import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AccountsApi, tokenSubject, type AccountTable } from "./api";
import { dynamoLibrary } from "./libraryTable";
import { dynamoWorkspaces } from "./workspaceTable";
import type { WorkspaceInvocation } from "../protocol/account";
import {
  deliveryApiPath,
  deliveryDiscoveryPath,
  deliveryMcpPath,
  DeliveryService,
} from "../delivery/hosted";
import { deliveryFailure, deliveryRequest } from "../delivery/http";
import { deliveryMcp } from "../delivery/mcp";
import { deleteDeliveryUser, s3Delivery } from "../delivery/s3";
import { tokenCaller } from "../relay/accessTokens";
import {
  authModeOf,
  diagnosticTag,
  headerValue,
  mcpRpcSummary,
  normalizeRoute,
  reportAccess,
  reportFailure,
  requestLogContext,
} from "../relay/errors";

const ACCOUNTS_SERVICE = "arconis-accounts";

const TableName = process.env.TABLE_NAME ?? "";
const Bucket = process.env.BUCKET_NAME ?? "";
// The CLI uses the account API audience and the pool's OIDC issuer.
const deliveryResource = process.env.AUTH_RESOURCE ?? "";
const deliveryIssuer = process.env.AUTH_ISSUER ?? "";
const mcpResource = process.env.MCP_RESOURCE ?? "";
const mcpIssuer = process.env.MCP_OAUTH_ISSUER ?? "";
const siteOrigin = process.env.SITE_ORIGIN ?? "";
const LINK_SECONDS = 300;

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({ requestChecksumCalculation: "WHEN_REQUIRED" });
const delivery =
  deliveryResource && deliveryIssuer
    ? new DeliveryService(s3Delivery(s3, Bucket), new URL(deliveryResource).origin)
    : null;

const userKey = (user: string) => `USER#${user}`;
const objectKey = (user: string, id: string) => `workspaces/${user}/${id}`;

const table: AccountTable = {
  ...dynamoLibrary(dynamo, TableName),
  ...dynamoWorkspaces(dynamo, TableName),
  isDeleting: async (user) => {
    const { Item } = await dynamo.send(
      new GetCommand({ TableName, Key: { pk: userKey(user), sk: "PROFILE" }, ConsistentRead: true })
    );
    return Boolean(Item?.deleting);
  },
  profile: async (user) => {
    const { Item } = await dynamo.send(
      new GetCommand({ TableName, Key: { pk: userKey(user), sk: "PROFILE" }, ConsistentRead: true })
    );
    if (!Item?.name || Item.deleting) return null;
    return { name: Item.name as string, bytes: Number(Item.bytes ?? 0) };
  },
  saveProfile: async (user, { name }) => {
    try {
      await dynamo.send(
        new UpdateCommand({
          TableName,
          Key: { pk: userKey(user), sk: "PROFILE" },
          UpdateExpression: "SET #name = :name",
          ConditionExpression: "attribute_not_exists(deleting)",
          ExpressionAttributeNames: { "#name": "name" },
          ExpressionAttributeValues: { ":name": name },
        })
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === "ConditionalCheckFailedException") return false;
      throw error;
    }
  },
  beginDelete: async (user) => {
    await dynamo.send(
      new UpdateCommand({
        TableName,
        Key: { pk: userKey(user), sk: "PROFILE" },
        UpdateExpression: "SET deleting = :yes",
        ExpressionAttributeValues: { ":yes": true },
      })
    );
  },
  deleteProfile: async (user) => {
    await dynamo.send(
      new UpdateCommand({
        TableName,
        Key: { pk: userKey(user), sk: "PROFILE" },
        UpdateExpression: "SET deleting = :yes REMOVE #name, #bytes, workspaceCount",
        ExpressionAttributeNames: { "#name": "name", "#bytes": "bytes" },
        ExpressionAttributeValues: { ":yes": true },
      })
    );
  },
};

const handleDeliveryMcp =
  delivery && mcpResource && mcpIssuer
    ? deliveryMcp(delivery, mcpResource, mcpIssuer, async (token) => {
        const caller = await tokenCaller(token);
        return caller && !(await table.isDeleting(caller.user)) ? caller : null;
      })
    : null;

const api = new AccountsApi(
  table,
  {
    objectInfo: async (user, id) => {
      try {
        const result = await s3.send(
          new HeadObjectCommand({ Bucket, Key: objectKey(user, id), ChecksumMode: "ENABLED" })
        );
        return { size: result.ContentLength ?? 0, checksum: result.ChecksumSHA256 ?? "" };
      } catch (error) {
        if (error instanceof Error && error.name === "NotFound") return null;
        throw error;
      }
    },
    signUpload: (user, id, size, checksum) =>
      getSignedUrl(
        s3,
        new PutObjectCommand({
          Bucket,
          Key: objectKey(user, id),
          ContentType: "application/octet-stream",
          ContentLength: size,
          ChecksumSHA256: checksum,
        }),
        {
          expiresIn: LINK_SECONDS,
          signableHeaders: new Set(["content-type", "content-length"]),
          unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
        }
      ),
    signDownload: (user, id) =>
      getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: objectKey(user, id) }), {
        expiresIn: LINK_SECONDS,
      }),
    deleteObject: async (user, id) => {
      await s3.send(new DeleteObjectCommand({ Bucket, Key: objectKey(user, id) }));
    },
    now: Date.now,
    newRevision: () => crypto.randomUUID(),
  },
  (user) => deleteDeliveryUser(s3, Bucket, user)
);

interface AlbEvent {
  path: string;
  httpMethod: string;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded: boolean;
}
type AlbInput = Pick<AlbEvent, "path" | "httpMethod"> &
  Partial<Omit<AlbEvent, "path" | "httpMethod">>;

function response(statusCode: number, body: unknown) {
  return {
    statusCode,
    isBase64Encoded: false,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": siteOrigin,
      "cache-control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

function accountsSurface(path: string) {
  if (path === deliveryMcpPath || path === deliveryDiscoveryPath) return "delivery_mcp";
  if (path === "/delivery/cli" || matchesDelivery(path)) return "delivery_api";
  return "accounts_api";
}

async function callerTags(authorization: string) {
  const token = /^Bearer (.+)$/i.exec(authorization)?.[1];
  if (!token) return {};
  const caller = await tokenCaller(token);
  if (!caller) return {};
  return {
    actorTag: diagnosticTag(caller.user),
    ...(caller.clientId ? { clientTag: diagnosticTag(caller.clientId) } : {}),
  };
}

async function handleWorkspace(input: WorkspaceInvocation) {
  const started = performance.now();
  const route = normalizeRoute(`/api/${input.path}`);
  const actorTag = diagnosticTag(input.user);
  return requestLogContext.run(
    {
      requestId: crypto.randomUUID(),
      surface: "workspace_invoke",
      service_name: ACCOUNTS_SERVICE,
    },
    async () => {
      try {
        const result = await api.handleWorkspaceInvocation(input);
        reportAccess({
          surface: "workspace_invoke",
          method: input.method,
          route,
          status: result.status,
          durationMs: performance.now() - started,
          authMode: "iam",
          actorTag,
        });
        return result;
      } catch (error) {
        const errorId = reportFailure("workspace_invocation", error, {
          method: input.method,
          route,
          actorTag,
        });
        reportAccess({
          surface: "workspace_invoke",
          method: input.method,
          route,
          status: 500,
          durationMs: performance.now() - started,
          authMode: "iam",
          actorTag,
          errorId,
        });
        throw error;
      }
    }
  );
}

async function dispatchHttp(event: AlbEvent, body: string, authorization: string) {
  const publicReply = await publicDelivery(event, body);
  if (publicReply) return publicReply;
  if (!event.path.startsWith("/api/")) return response(404, { error: "Not found" });
  const user = tokenSubject(authorization);
  if (!user) return response(401, { error: "Sign in again." });
  if (delivery && matchesDelivery(event.path)) return deliveryAccount(delivery, user, event, body);
  const { status, body: result } = await api.handle(user, event.httpMethod, event.path, body);
  return response(status, result);
}

export async function handler(input: AlbInput | WorkspaceInvocation) {
  if ("arconisWorkspace" in input) return handleWorkspace(input);
  const started = performance.now();
  const event: AlbEvent = { headers: {}, body: "", isBase64Encoded: false, ...input };
  const body = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString() : event.body;
  const surface = accountsSurface(event.path);
  const route = normalizeRoute(event.path);
  const authorization = headerValue(event.headers, "authorization");
  const authMode = authModeOf(event.headers);
  const rpc = surface === "delivery_mcp" && event.httpMethod === "POST" ? mcpRpcSummary(body) : {};
  const tags = await callerTags(authorization);
  return requestLogContext.run(
    { requestId: crypto.randomUUID(), surface, service_name: ACCOUNTS_SERVICE },
    async () => {
      try {
        const reply = await dispatchHttp(event, body, authorization);
        reportAccess({
          surface,
          method: event.httpMethod,
          route,
          status: reply.statusCode,
          durationMs: performance.now() - started,
          authMode,
          ...tags,
          ...rpc,
        });
        return reply;
      } catch (error) {
        const errorId = reportFailure(surface, error, { method: event.httpMethod, route, ...tags });
        reportAccess({
          surface,
          method: event.httpMethod,
          route,
          status: 500,
          durationMs: performance.now() - started,
          authMode,
          ...tags,
          ...rpc,
          errorId,
        });
        return response(500, { error: "The account request failed.", errorId });
      }
    }
  );
}
function matchesDelivery(path: string) {
  return path === deliveryApiPath || path.startsWith(deliveryApiPath + "/");
}
async function deliveryAccount(
  service: DeliveryService,
  user: string,
  event: AlbEvent,
  body: string
) {
  if (await table.isDeleting(user))
    return response(409, { error: "This account is being deleted." });
  try {
    const result = await deliveryRequest(service, user, event.httpMethod, event.path, body);
    return response(200, result);
  } catch (error) {
    const failure = deliveryFailure(error);
    return response(failure.status, failure.body);
  }
}
async function publicDelivery(event: AlbEvent, body: string) {
  if (handleDeliveryMcp && [deliveryMcpPath, deliveryDiscoveryPath].includes(event.path)) {
    const reply = await handleDeliveryMcp(
      new Request(new URL(event.path, deliveryResource), {
        method: event.httpMethod,
        headers: event.headers,
        ...(body ? { body } : {}),
      })
    );
    return {
      statusCode: reply.status,
      isBase64Encoded: false,
      headers: Object.fromEntries(reply.headers),
      body: await reply.text(),
    };
  }
  if (delivery && event.path === "/delivery/cli" && event.httpMethod === "GET") {
    return response(200, {
      issuer: deliveryIssuer,
      clientId: process.env.CLI_CLIENT_ID,
      resource: deliveryResource,
      redirectUri: process.env.CLI_REDIRECT_URI,
    });
  }
  return null;
}
