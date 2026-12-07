resource "aws_cloudwatch_log_group" "backend" {
  name              = "/novacart/portfolio/backend"
  retention_in_days = 365
}

resource "aws_iam_role_policy" "cloudwatch_logs" {
  name = "novacart-portfolio-cloudwatch-logs"
  role = aws_iam_role.portfolio.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "WriteBackendLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream",
          "logs:PutLogEvents"
        ]
        Resource = "${trimsuffix(aws_cloudwatch_log_group.backend.arn, ":*")}:log-stream:*"
      }
    ]
  })
}
