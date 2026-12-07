resource "aws_iam_role_policy" "backup_notifications" {
  name = "novacart-portfolio-backup-notifications"
  role = aws_iam_role.portfolio.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "PublishBackupAlerts"
        Effect   = "Allow"
        Action   = "sns:Publish"
        Resource = aws_sns_topic.monitoring.arn
      }
    ]
  })
}
