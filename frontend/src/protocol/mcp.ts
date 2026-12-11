/** MCP discovery and authentication contracts shared by the relay and its control proxy. */
export interface McpConfig {
  /** The access token audience: the relay host's origin, registered with the Ahara pool. */
  resource: string;
  /** The Ahara Cognito pool's issuer URL. */
  issuer: string;
}

export interface Caller {
  user: string;
  clientId: string;
}
export type TokenVerifier = (token: string) => Promise<Caller | null>;

export const MCP_PATH = "/mcp";
/** The control Lambda forwards here through the ALB's relay rule. */
export const MCP_RELAY_PATH = "/mcp/relay";
/** Agents sign in with the pool's standard scopes; the ALB decides access by audience and app. */
export const SCOPES = ["openid", "profile", "email"];

/** Discovery remains available from the control Lambda while the relay is stopped. */
export function resourceMetadata(config: McpConfig) {
  return {
    resource: config.resource,
    authorization_servers: [config.issuer],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Arconis",
  };
}
