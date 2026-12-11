import type { Caller } from "../protocol/mcp";

/**
 * Reads the caller from an access token the ALB has already validated. Every listener rule that
 * forwards a request carrying an Authorization header to Arconis first runs jwt-validation against
 * the Ahara pool (issuer, audience, app and token use), so a token that reaches this code is
 * genuine. Requests without one reach Arconis only to receive the sign-in challenge.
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
    const clientId = typeof claims.client_id === "string" ? claims.client_id : "";
    return Promise.resolve({ user: claims.sub, clientId });
  } catch {
    return Promise.resolve(null);
  }
}
