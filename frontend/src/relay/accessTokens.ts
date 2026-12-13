import type { Caller } from "../protocol/mcp";

function clientOf(claims: Record<string, unknown>): string {
  if (typeof claims.client_id === "string") return claims.client_id;
  if (typeof claims.key_id === "string") return `key:${claims.key_id}`;
  return "";
}

/**
 * Reads the caller from an access token the ALB has already validated. Every listener rule that
 * forwards a request carrying an Authorization header to Arconis first runs jwt-validation, against
 * the Ahara pool (issuer, audience, app and token use) or, for Ahara API keys the edge swapped on
 * mcp.arconis.ahara.io, against the ahara-auth key issuer. A token that reaches this code is
 * genuine. Requests without one reach Arconis only to receive the sign-in challenge. A key token
 * has no client_id; its key_id names the client, so each key keeps its own agent sessions.
 */
export function tokenCaller(token: string): Promise<Caller | null> {
  const payload = token.split(".")[1];
  if (!payload) return Promise.resolve(null);
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
      string,
      unknown
    >;
    if (typeof claims.sub !== "string" || !claims.sub) return Promise.resolve(null);
    const clientId = clientOf(claims);
    return Promise.resolve({ user: claims.sub, clientId });
  } catch {
    return Promise.resolve(null);
  }
}
