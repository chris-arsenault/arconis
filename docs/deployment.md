# Deployment

Pushing to `main` runs `.github/workflows/ci.yml`, which calls the shared Ahara CI workflow.
It gates deployment on browser tests, lint, types and unit tests, then applies Terraform through
the shared OIDC route.

## Infrastructure

Ahara admission lives in `ahara-infra/infrastructure/terraform/control/project-arconis.tf`.
`infrastructure/terraform/` owns:

- The relay: an Auto Scaling group behind the shared ALB at `relay.arconis.ahara.io`, its
  S3 bucket of relay code, its CloudWatch log group (`/aws/arconis/relay`, 30-day retention), and
  its security group and role.
- The control Lambda behind `/control/*`, `/mcp` and protected-resource discovery on the same host,
  and its SSM parameters. MCP requests forward through the ALB to `/mcp/relay`. WebSocket traffic
  goes directly to the relay.
- Arconis on the shared Ahara Cognito pool (`cognito.tf`): the public PKCE client the site and the
  Delivery CLI share, its `/ahara/auth-trigger/clients/arconis` parameter, and the JWT claims every
  token-carrying ALB rule on the relay host requires. The `arconis` registry entry and resource
  servers belong to ahara-auth. The pool and its domain belong to ahara-infra.
- Accounts: a DynamoDB table, a private bucket of saved workspaces, and the API behind `/api/*` on the
  relay's host, whose ALB rule validates pool tokens for the relay host.
- Agents: the website's runtime configuration names `/mcp` for the account panel. The control
  Lambda advertises public CIMD and sends clients to Cognito for sign-in and token exchange. ALB
  rules 397–399 check the pool issuer and the connector audience, `/mcp` for relay tools and
  `/delivery/mcp` for Delivery tools. Requests without a token receive the sign-in challenge.
- The website, through Ahara's `website` module: private S3 with S3-managed encryption, behind
  CloudFront and ACM TLS, at `arconis.ahara.io`.
- Runtime configuration, delivered to browsers as `config.js`.
- Feedback: a separate private, S3-encrypted bucket, `arconis-feedback-<account-id>`, with public
  access blocked. The existing control Lambda accepts guest reports through `/control/feedback`
  and issues checksum-bound screenshot PUTs through `/control/feedback/upload`; it never provides
  read or listing URLs. Feedback remains available while the relay is stopped.

State uses the shared bucket at `projects/arconis.tfstate`.

Run infrastructure deployment through the shared CI/CD workflow. Local validation builds and
test fixtures exercise application behavior without deploying or calling real AWS services.
The [development guide](development.md) lists those checks.

A new Cognito client signs in only after ahara-infra's next apply, which folds its parameter into
the trigger's client map and gives it managed login branding.

Each feedback submission occupies `submissions/<feedback-id>/report.json` in the feedback bucket,
plus `canvas.png` when the person opted in. The JSON includes client diagnostics and the server's
receipt timestamp. S3 tags identify the project, report kind, app revision, room type and whether
a screenshot is attached; report object metadata includes the feedback id and receipt time. Screenshots
use the normal PNG export, including its editable canvas copy. Private storage is readable through
authorized AWS access; no public feedback browser is exposed. The `feedback_bucket` Terraform
output identifies the bucket. Report and screenshot content are excluded from application logs.

Instances are disposable, and replacing one loses nothing: usage comes from CloudWatch by group name,
alerts and limits are in SSM, pictures are in S3, and documents are in browsers. Agent sessions end
with the instance, and agents reconnect. A deployment that
changes the relay's code or boot script rolls the group, launching the replacement and waiting for it to
pass the ALB's health check before terminating the old instance. When the relay is off there is nothing
to roll, and the next start uses the new version.

## Operating the relay and logs

API and MCP access and error logs go to CloudWatch across all three backend runtimes:

- `/aws/lambda/arconis-accounts` (`service_name="arconis-accounts"`, shared Lambda module default
  retention): Accounts API (`/api/*`), Delivery API (`/api/delivery/*`, `/delivery/cli`), Delivery
  MCP (`/delivery/mcp`), and direct relay `WorkspaceInvocation` calls.
- `/aws/lambda/arconis-control` (`service_name="arconis-control"`, shared Lambda module default
  retention): Control API (`/control/start`, `/control/status`), Feedback API
  (`/control/feedback*`), and the Canvas MCP proxy (`/mcp` on `relay.arconis.ahara.io` and
  `mcp.arconis.ahara.io`).
- `/aws/arconis/relay` (`service_name="arconis-relay"`, 30-day retention; deployer grant via
  `cloudwatch-logs` in `ahara-infra/infrastructure/terraform/control/project-arconis.tf`): Canvas
  MCP execution (`/mcp/relay`), non-health HTTP requests, and WebSocket upgrade refusals/errors.
  The relay ships the same JSON records to CloudWatch via a bounded non-blocking batcher alongside
  the existing Alloy journal pipeline to Loki.

Every API and MCP request emits a single-line JSON record (`http_access` on Lambdas and non-MCP
relay HTTP; `mcp_http_finished` on relay MCP) with `timestamp`, `level` (`info` for 2xx/3xx,
`warn` for 4xx, `error` for 5xx), `service_name`, `requestId`, `surface`, `method`, normalized
`route`, `status`, `durationMs`, `authMode`, hashed `actorTag`/`clientTag`, and safe MCP
`rpcMethod`/`tool` names. Unexpected faults log `event="request_failed"` with an `errorId` that
correlates with the 500/503 response. Raw bearer tokens, API keys, room codes, workspace/library
IDs, project slugs, canvas content, feedback bodies, signed URLs, and tool arguments are excluded.

Example CloudWatch Logs Insights queries (selecting one or all three log groups):

```sql
-- Access summary by surface, route, and status
filter event in ["http_access", "mcp_http_finished"]
| stats count() as requests, avg(durationMs) as avgMs, pct(durationMs, 95) as p95Ms by service_name, surface, route, status
| sort requests desc

-- Errors and 4xx/5xx access failures
filter level in ["warn", "error"]
| fields @timestamp, service_name, level, event, surface, method, route, status, rpcMethod, tool, operation, errorId, error, message
| sort @timestamp desc
| limit 100
```

The public MCP endpoint returns availability explanations while the relay is stopped, starting,
stopping or at its monthly spending limit. An authenticated MCP request starts a stopped relay
within that limit. Discovery and sign-in remain available while the relay is stopped. Forwarding
failures appear in `/aws/lambda/arconis-control` with their error reference; relay execution
failures appear in `/aws/arconis/relay` and Loki as described below. Neither path retries writes
after a response is lost.

MCP tool and HTTP failures return an error reference. Search Grafana's Loki datasource with
`{service_name="arconis-relay"} |= "<error reference>"` to find the corresponding operation, exception
and stack. Expected language refusals are tool errors with recovery guidance; they are not server
faults. Relay log forwarding uses Alloy and the existing private Ahara gateway, whose address is
discovered by its `Name=ahara-reverse-proxy` tag. The gateway owns downstream ingest authentication.

MCP diagnostics include successful and refused tool calls, request status and duration, aborted
requests, and session creation/closure with its reason. Each JSON record includes a timestamp,
severity, service and process id. `requestId` follows asynchronous work through the HTTP request;
`callId` pairs a tool's start and outcome; `session` identifies its in-memory agent state. Creation
records map that diagnostic id to a hashed MCP `sessionTag` and hashed account/client tags. Raw session
headers, tokens, room codes, canvas text and tool arguments are excluded. A tool's `roomOpen` flag
shows whether the session retained an open room, including on a refusal. Expected refusals and HTTP
4xx responses are warnings; server failures are errors. Logging sink failures do not alter tool results.

In Loki, filter `{service_name="arconis-relay"} | json | session="<diagnostic id>"` to follow one
session, or `| requestId="<request id>"` for a request. Creation records with the same `actorTag` and
`clientTag` identify separate sessions belonging to the same caller. Filter `event="mcp_http_finished"`
for request statuses/durations and `event="tool_finished"` for domain outcomes, since a tool refusal
can return HTTP 200. Correlation values stay in the JSON, not Loki labels. These choices follow
[OpenTelemetry's log data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/),
[OWASP's logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html),
and [Loki's label guidance](https://grafana.com/docs/loki/latest/get-started/labels/bp-labels/).

On a running relay instance, `journalctl -u arconis-relay.service --no-pager` reads the local fallback,
and `journalctl -u alloy --no-pager` diagnoses shipping failures. Read these through SSM when needed;
in this environment, run secret-backed CLI commands through `with-cred --`. Other installations use
their ordinary AWS credential environment. The local journal ends with the instance; check Loki for
older shipped errors. A deployment is needed before changes to reporting or Alloy reach a running relay.

For an authorized operational limit change, set the month-scoped override. Replace `YYYY-MM`
and `USD` below with the intended calendar month and amount:

```sh
aws ssm put-parameter --name /ahara/arconis/relay-budget-override --type String \
  --overwrite --value 'YYYY-MM=USD'
```

The value lapses when the month ends. Spend figures are cached for a few minutes in the Lambda.

## Costs

The instance and its disk bill only while running, and data transfer bills as used. Using existing hosting
and S3-managed encryption avoids adding a dedicated KMS key.
