# Arconis on the shared Ahara Cognito pool (ahara/INTEGRATION.md, Step 6).
#
# ahara-auth registers the account API audience and the full MCP URLs as Cognito resources, and
# serves the shared OAuth discovery document (/ahara-auth/agent-issuer) that advertises public
# CIMD ("none") while pointing authorization and token exchange straight at Cognito. The ALB
# checks the Cognito pool issuer and the route's audience.

data "aws_ssm_parameter" "agent_issuer" {
  name = "/ahara-auth/agent-issuer"
}

locals {
  auth_resource     = "https://${local.relay_hostname}"
  auth_issuer       = module.ctx.cognito.issuer
  cli_redirect_uri  = "http://localhost:8976/callback"
  cognito_app_key   = "arconis"
  site_sign_out_url = "https://${module.ctx.cognito.domain}/logout?client_id=${module.cognito_app.client_id}&logout_uri=${urlencode("${local.site_origin}/")}"
  mcp_oauth_issuer  = nonsensitive(data.aws_ssm_parameter.agent_issuer.value)
  delivery_mcp_url  = "${local.auth_resource}/delivery/mcp"

  app_claims = [
    { name = "ahara_apps", format = "string-array", values = [local.cognito_app_key] },
    { name = "token_use", format = "single-string", values = ["access"] },
  ]
  auth_claims = concat([
    { name = "aud", format = "single-string", values = [local.auth_resource] },
  ], local.app_claims)
  mcp_auth_claims = concat([
    { name = "aud", format = "single-string", values = [local.mcp_url] },
  ], local.app_claims)
  delivery_mcp_auth_claims = concat([
    { name = "aud", format = "single-string", values = [local.delivery_mcp_url] },
  ], local.app_claims)
}

# The site and the Delivery CLI (loopback redirect) share one public PKCE client.
module "cognito_app" {
  source              = "git::https://github.com/chris-arsenault/ahara-tf-patterns.git//modules/cognito-app?ref=34287b1925e1b5681281c1fb3ee9199211202ec9"
  name                = "arconis-app"
  cognito             = module.ctx.cognito
  public_oauth_client = true
  callback_urls       = ["${local.site_origin}/", local.cli_redirect_uri]
  logout_urls         = ["${local.site_origin}/"]
}

# The pool trigger maps this client to the `arconis` registry entry. ahara-infra folds every
# /ahara/auth-trigger/clients/* parameter into the client map and gives each hosted-login client
# its managed login branding on its next apply.
resource "aws_ssm_parameter" "cognito_client" {
  name  = "/ahara/auth-trigger/clients/${local.cognito_app_key}"
  type  = "String"
  value = module.cognito_app.client_id
}
