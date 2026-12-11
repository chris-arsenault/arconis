import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { stderr } from "node:process";
import { z } from "zod";

/** What the accounts API publishes at /delivery/cli: the Ahara pool and Arconis's site client. */
const metadata = z.object({
  issuer: z.url(),
  clientId: z.string().min(1),
  resource: z.url(),
  redirectUri: z.url(),
});
const endpoints = z.object({ authorization_endpoint: z.url(), token_endpoint: z.url() });
const access = z.object({ access_token: z.string().min(1) });
const SIGN_IN_MS = 5 * 60_000;

const base64url = (bytes: Buffer) => bytes.toString("base64url");

/** Waits for the browser to return to the registered loopback address with a code. */
function awaitCode(redirect: URL, state: string) {
  return new Promise<string>((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", redirect);
      if (url.pathname !== redirect.pathname) {
        response.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get("code");
      const accepted = Boolean(code) && url.searchParams.get("state") === state;
      response
        .writeHead(accepted ? 200 : 400, { "content-type": "text/plain; charset=utf-8" })
        .end(
          accepted
            ? "Signed in to Arconis Delivery. You can close this tab."
            : "Arconis Delivery sign-in failed. Return to the terminal."
        );
      if (accepted && code) finish(null, code);
      else
        finish(
          new Error(
            `Arconis Delivery sign-in ended: ${url.searchParams.get("error") ?? "state mismatch"}.`
          )
        );
    });
    const timer = setTimeout(
      () => finish(new Error("Arconis Delivery sign-in expired. Run sync again.")),
      SIGN_IN_MS
    );
    function finish(error: Error | null, code = "") {
      clearTimeout(timer);
      server.close();
      if (error) reject(error);
      else resolve(code);
    }
    server.once("error", (error) => finish(error));
    server.listen(Number(redirect.port), redirect.hostname);
  });
}

async function signIn(config: z.infer<typeof metadata>) {
  const discovery = await fetch(
    `${config.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`
  );
  if (!discovery.ok) throw new Error("Could not reach the Ahara sign-in service.");
  const service = endpoints.parse((await discovery.json()) as unknown);
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(16));
  const authorize = new URL(service.authorization_endpoint);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: "openid email profile",
    resource: config.resource,
    state,
    code_challenge: base64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
  }).toString();
  const code = awaitCode(new URL(config.redirectUri), state);
  stderr.write(
    `Open this address in your browser to sign in to Arconis Delivery:\n${authorize.href}\n`
  );
  const reply = await fetch(service.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: config.clientId,
      code: await code,
      redirect_uri: config.redirectUri,
      code_verifier: verifier,
      resource: config.resource,
    }),
  });
  if (!reply.ok) throw new Error(`Arconis Delivery sign-in failed (${reply.status}).`);
  return access.parse((await reply.json()) as unknown).access_token;
}

export async function cliToken(origin: string) {
  if (process.env.ARCONIS_DELIVERY_TOKEN) return process.env.ARCONIS_DELIVERY_TOKEN;
  const discovery = await fetch(new URL("/delivery/cli", origin));
  if (!discovery.ok) throw new Error("Could not discover Arconis Delivery sign-in.");
  return signIn(metadata.parse((await discovery.json()) as unknown));
}
