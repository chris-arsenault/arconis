import { expect, it } from "vitest";
import { tokenCaller } from "./accessTokens";

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (claims: object) => `${encode({ alg: "RS256" })}.${encode(claims)}.signature`;

it("reads the person who signed in and the client they used", async () => {
  await expect(
    tokenCaller(token({ sub: "5f1c-ada", client_id: "https://claude.ai/metadata" }))
  ).resolves.toEqual({ user: "5f1c-ada", clientId: "https://claude.ai/metadata" });
});

it("names an API key token's client by its key", async () => {
  await expect(
    tokenCaller(token({ sub: "5f1c-ada", key_id: "abcdefghijklmnop", token_use: "access" }))
  ).resolves.toEqual({ user: "5f1c-ada", clientId: "key:abcdefghijklmnop" });
});

it("refuses a token without a subject or that is not a JWT", async () => {
  await expect(tokenCaller(token({ client_id: "web" }))).resolves.toBeNull();
  await expect(tokenCaller("malformed")).resolves.toBeNull();
  await expect(tokenCaller("a.%%%.c")).resolves.toBeNull();
});
