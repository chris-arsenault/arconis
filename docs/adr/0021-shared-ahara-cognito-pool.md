# 0021 — Accounts and agents sign in through the shared Ahara Cognito pool

- Status: Accepted
- Date: 2026-12-11
- Supersedes: ADR-0015, ADR-0019

## Context

Ahara replaced its Auth0 tenant with one shared Cognito pool, managed by `ahara-auth` (triggers,
app registry, per-account MFA) and `ahara-infra` (the pool and its domain). Chat agents connect
to MCP servers on that pool by client ID metadata document (CIMD): the person enters only the MCP
address, and nothing is registered per agent. The platform's load balancer rules are the only
token checkers; products read the caller from tokens they already passed.

## Decision

Arconis is the registry app `arconis`, open to every account. The site and the Delivery CLI
share one public PKCE client and use `https://relay.arconis.ahara.io` as the account API audience.
The CLI signs in through a loopback redirect at `http://localhost:8976/callback`. Each MCP
connector uses its full URL as its audience, including `/mcp` or `/delivery/mcp`. Cognito
registers all three resources.

Every ALB rule that forwards a request with an Authorization header runs jwt-validation first:
pool issuer, `aud` equal to the resource, `arconis` in `ahara_apps`, `token_use` access. MCP
requests without a token reach Arconis only to receive the sign-in challenge, so the relay keeps
its own `WWW-Authenticate` response without a CloudFront edge in front of its WebSockets.
Protected resource metadata names `ahara-auth`'s shared OAuth discovery issuer
(`/ahara-auth/agent-issuer`). That metadata advertises the public-client method `none` for CIMD,
which Claude requires and Cognito's OIDC discovery omits, and points clients directly to Cognito
for authorization and token exchange. The registry decides app access.

Accounts keep their data keyed by the token subject. Data held under former Auth0 subjects moves
once, by an operator copy to the Cognito account the owner identifies.

## Consequences

- People sign in with their Ahara account and the pool's pages; Auth0 accounts do not carry over.
- Arconis's former Auth0 applications and APIs left Terraform state without deletion and were
  deleted with the tenant when Ahara retired Auth0.
- A token for another Ahara product, or from an account the registry refuses, never reaches
  Arconis.
