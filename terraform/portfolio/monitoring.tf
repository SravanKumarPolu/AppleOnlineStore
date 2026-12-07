resource "aws_iam_role_policy" "cloudwatch_metrics" {
  name = "novacart-portfolio-cloudwatch-metrics"
  role = aws_iam_role.portfolio.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "cloudwatch:PutMetricData"
        Resource = "*"
        Condition = {
          StringEquals = {
            "cloudwatch:namespace" = "NovaCart/Portfolio"
          }
        }
      },
      {
        Effect   = "Allow"
        Action   = "ec2:DescribeTags"
        Resource = "*"
      }
    ]
  })
}
