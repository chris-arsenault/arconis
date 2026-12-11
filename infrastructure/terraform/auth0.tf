# Arconis has left the shared Ahara Auth0 tenant for the shared Cognito pool (cognito.tf). These
# blocks drop its former Auth0 applications and APIs from state without deleting them; the tenant
# and everything in it is deleted when Ahara retires Auth0. The provider stays configured until
# then because state still records these resource types on the first apply after the move.

data "aws_ssm_parameter" "auth0_domain" {
  name = "/ahara/auth0/domain"
}

data "aws_ssm_parameter" "auth0_client_id" {
  name = "/ahara/auth0/client-id"
}

data "aws_ssm_parameter" "auth0_client_secret" {
  name = "/ahara/auth0/client-secret"
}

provider "auth0" {
  domain        = nonsensitive(data.aws_ssm_parameter.auth0_domain.value)
  client_id     = nonsensitive(data.aws_ssm_parameter.auth0_client_id.value)
  client_secret = data.aws_ssm_parameter.auth0_client_secret.value
}

removed {
  from = auth0_client.web
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_client_credentials.web
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_resource_server.accounts
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_client_grant.web_accounts
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_resource_server.mcp
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_resource_server_scopes.mcp
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_client_grant.mcp_third_party
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_resource_server.delivery
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_resource_server_scopes.delivery
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_client_grant.delivery_third_party
  lifecycle {
    destroy = false
  }
}

removed {
  from = auth0_connection_client.web
  lifecycle {
    destroy = false
  }
}
