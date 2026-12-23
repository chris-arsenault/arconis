# Security testing

This directory holds the output of security reviews and penetration tests of Arconis: one report
per engagement, with its supporting evidence.

The [architecture diagram](../diagrams/architecture.arconis) shows the entry points, token checks and
stores, and what the hosted MCP endpoint returns to a model. Room and account protections are
described in [Architecture](../architecture.md#collaboration).

## Add a report

Name the report `YYYY-MM-DD-<scope>.md`, for example `2027-01-15-mcp-endpoint.md`. Put scanner
output, request captures and screenshots in a directory of the same name beside it. Add a row to
[Reports](#reports).

Remove tokens, API keys, room links and personal data from everything before committing. A room link
is enough to open an ordinary room.

Each report contains:

- **Scope:** the commit tested, the environment, the entry points covered and what was left out.
- **Method:** the tools with their versions, and the manual checks.
- **Findings:** for each, an id, severity, affected component, steps to reproduce, impact,
  recommended fix and status (open, fixed in a named commit, or accepted with a reason).
- **Checks that passed:** what was tried without finding a problem.

Automated tests, including security regressions, run against the local server and relay
([ADR-0006](../adr/0006-automated-tests-use-local-fixtures.md)).

## Reports

| Date | Scope | Report | Open findings |
| ---- | ----- | ------ | ------------- |
