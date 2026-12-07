resource "aws_iam_role_policy" "github_portfolio_deploy" {
  name = "novacart-portfolio-ssm-deploy"
  role = "novacart-github-deploy"

  policy = jsonencode({
    Version = "2012-10-17"

    Statement = [
      {
        Sid    = "DeployOnlyToNovaCartPortfolio"
        Effect = "Allow"
        Action = ["ssm:SendCommand"]

        Resource = [
          aws_ssm_document.deploy_backend.arn,
          aws_instance.portfolio.arn
        ]
      },
      {
        Sid      = "ReadDeploymentResult"
        Effect   = "Allow"
        Action   = ["ssm:GetCommandInvocation"]
        Resource = "*"

        Condition = {
          StringEquals = {
            "aws:RequestedRegion" = "ap-southeast-2"
          }
        }
      }
    ]
  })
}
