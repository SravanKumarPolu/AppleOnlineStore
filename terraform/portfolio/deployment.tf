resource "aws_ssm_document" "deploy_backend" {
  name            = "NovaCart-DeployPortfolioBackend"
  document_type   = "Command"
  document_format = "JSON"

  content = jsonencode({
    schemaVersion = "2.2"
    description   = "Deploy the NovaCart portfolio backend from ECR"

    parameters = {
      CommitSha = {
        type              = "String"
        description       = "Full Git commit SHA"
        allowedPattern    = "^[a-f0-9]{40}$"
        interpolationType = "ENV_VAR"
      }
    }

    mainSteps = [
      {
        action = "aws:runShellScript"
        name   = "DeployBackend"

        precondition = {
          StringEquals = ["platformType", "Linux"]
        }

        inputs = {
          timeoutSeconds = "600"

          runCommand = [
            "set -eu",
            "test -n \"$SSM_CommitSha\"",
            "exec /opt/novacart/deploy-portfolio-backend.sh \"$SSM_CommitSha\""
          ]
        }
      }
    ]
  })
}
