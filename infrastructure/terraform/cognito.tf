# Arconis on the shared Ahara Cognito pool (ahara/INTEGRATION.md, Step 6).
#
# One audience covers the relay host: the accounts API, the relay MCP and Delivery's MCP. The
# ahara-auth app registry entry `arconis` registers it as a resource server, so tokens requested
# with `resource = auth_resource` carry it as aud. Every ALB rule that forwards an Authorization
# header requires that aud, `arconis` in ahara_apps, and an access token (local.auth_claims).
#
# Chat agents (claude.ai, ChatGPT) sign in through the pool's shared CIMD client with only the
# MCP address; nothing here is per-agent.

locals {
  auth_resource     = "https://${local.relay_hostname}"
  auth_issuer       = module.ctx.cognito.issuer
  cli_redirect_uri  = "http://localhost:8976/callback"
  cognito_app_key   = "arconis"
  site_sign_out_url = "https://${module.ctx.cognito.domain}/logout?client_id=${module.cognito_app.client_id}&logout_uri=${urlencode("${local.site_origin}/")}"

  auth_claims = [
    { name = "aud", format = "single-string", values = [local.auth_resource] },
    { name = "ahara_apps", format = "string-array", values = [local.cognito_app_key] },
    { name = "token_use", format = "single-string", values = ["access"] },
  ]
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
