# MCP for Ahara API keys on its own host. relay.arconis.ahara.io carries the browser's WebSockets and
# stays off CloudFront, so API keys cannot be swapped there. mcp.arconis.ahara.io sits behind the
# ahara-auth edge, which swaps a key for a short-lived JWT from the key issuer (aud
# https://mcp.arconis.ahara.io, registered as an Arconis key resource in ahara-auth) and adds
# X-Ahara-Auth: key. The ALB checks that token here and again on the relay host when the control
# Lambda forwards to /mcp/relay. Chat agents keep signing in on relay.arconis.ahara.io/mcp.

data "aws_ssm_parameter" "key_issuer" {
  name = "/ahara-auth/key-issuer"
}

data "aws_ssm_parameter" "key_jwks" {
  name = "/ahara-auth/key-jwks"
}

locals {
  mcp_hostname = "mcp.arconis.ahara.io"
  key_issuer   = nonsensitive(data.aws_ssm_parameter.key_issuer.value)
  key_jwks     = nonsensitive(data.aws_ssm_parameter.key_jwks.value)

  # Claimed in the shared listener-priority table in ahara/INTEGRATION.md.
  key_rules = {
    mcp = {
      priority = 392
      host     = local.mcp_hostname
      path     = "/mcp"
      audience = "https://${local.mcp_hostname}"
      target   = aws_lb_target_group.control.arn
    }
    relay = {
      priority = 394
      host     = local.relay_hostname
      path     = "/mcp/relay"
      audience = "https://${local.mcp_hostname}"
      target   = aws_lb_target_group.relay.arn
    }
  }
  mcp_refused_priority = 393
}

resource "aws_acm_certificate" "mcp" {
  domain_name       = local.mcp_hostname
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_route53_record" "mcp_cert_validation" {
  for_each = {
    for dvo in aws_acm_certificate.mcp.domain_validation_options :
    dvo.domain_name => {
      name  = dvo.resource_record_name
      type  = dvo.resource_record_type
      value = dvo.resource_record_value
    }
  }

  zone_id         = module.ctx.route53_zone_id
  name            = each.value.name
  type            = each.value.type
  ttl             = 60
  records         = [each.value.value]
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "mcp" {
  certificate_arn         = aws_acm_certificate.mcp.arn
  validation_record_fqdns = [for record in aws_route53_record.mcp_cert_validation : record.fqdn]
}

resource "aws_lb_listener_certificate" "mcp" {
  listener_arn    = module.ctx.alb.listener_arn
  certificate_arn = aws_acm_certificate_validation.mcp.certificate_arn
}

# The edge owns the hostname's DNS records (A and AAAA to CloudFront).
module "mcp_edge" {
  source = "git::https://github.com/chris-arsenault/ahara-tf-patterns.git//modules/edge?ref=6902f2ca55e94e9f16c9086c6ee4666e1b4accd5"

  hostname        = local.mcp_hostname
  certificate_arn = aws_acm_certificate_validation.mcp.certificate_arn
  alb             = module.ctx.alb
}

# A swapped key token: checked against the key issuer before the control Lambda (MCP host) or the
# relay (the control Lambda's forward) sees it.
resource "aws_lb_listener_rule" "mcp_key" {
  for_each = local.key_rules

  listener_arn = module.ctx.alb.listener_arn
  priority     = each.value.priority

  condition {
    host_header {
      values = [each.value.host]
    }
  }
  condition {
    path_pattern {
      values = [each.value.path]
    }
  }
  condition {
    http_header {
      http_header_name = "X-Ahara-Auth"
      values           = ["key"]
    }
  }

  action {
    type = "jwt-validation"

    jwt_validation {
      issuer        = local.key_issuer
      jwks_endpoint = local.key_jwks

      additional_claim {
        name   = "aud"
        format = "single-string"
        values = [each.value.audience]
      }
      additional_claim {
        name   = "token_use"
        format = "single-string"
        values = ["access"]
      }
    }
  }

  action {
    type             = "forward"
    target_group_arn = each.value.target
  }
}

# Everything else on the MCP host carries no API key: refuse it at the ALB, so nothing reaches
# Arconis unchecked.
resource "aws_lb_listener_rule" "mcp_refused" {
  listener_arn = module.ctx.alb.listener_arn
  priority     = local.mcp_refused_priority

  condition {
    host_header {
      values = [local.mcp_hostname]
    }
  }

  action {
    type = "fixed-response"

    fixed_response {
      content_type = "application/json"
      status_code  = "401"
      message_body = jsonencode({
        error             = "invalid_token"
        error_description = "Send an Ahara API key for Arconis as Authorization: Bearer ahara_... Chat agents sign in at https://${local.relay_hostname}/mcp."
      })
    }
  }
}
