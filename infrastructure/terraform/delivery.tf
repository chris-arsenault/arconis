# Delivery's MCP and CLI discovery run in the accounts Lambda. A request carrying a token reaches
# it only through jwt-validation (397); one without reaches it only to receive the sign-in
# challenge, the protected resource metadata or the CLI's sign-in settings (408). The browser and
# CLI API uses the JWT-validated /api rule in accounts.tf.

resource "aws_lb_listener_rule" "delivery_mcp_signed_in" {
  listener_arn = module.ctx.alb.listener_arn
  priority     = 397

  condition {
    host_header {
      values = [local.relay_hostname]
    }
  }
  condition {
    path_pattern {
      values = ["/delivery/mcp"]
    }
  }
  condition {
    http_header {
      http_header_name = "Authorization"
      values           = ["*"]
    }
  }

  action {
    type = "jwt-validation"

    jwt_validation {
      issuer        = local.auth_issuer
      jwks_endpoint = module.ctx.cognito.jwks

      dynamic "additional_claim" {
        for_each = local.delivery_mcp_auth_claims
        content {
          name   = additional_claim.value.name
          format = additional_claim.value.format
          values = additional_claim.value.values
        }
      }
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.accounts.arn
  }
}

resource "aws_lb_listener_rule" "delivery_mcp" {
  listener_arn = module.ctx.alb.listener_arn
  priority     = 408

  condition {
    host_header {
      values = [local.relay_hostname]
    }
  }

  condition {
    path_pattern {
      values = ["/delivery/mcp", "/delivery/cli", "/.well-known/oauth-protected-resource/delivery/mcp"]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.accounts.arn
  }
}
