resource "aws_kms_key" "monitoring" {
  description             = "NovaCart portfolio SNS notification encryption"
  enable_key_rotation     = true
  deletion_window_in_days = 30

  policy = jsonencode({
    Version = "2012-10-17"

    Statement = [
      {
        Sid    = "EnableAccountIAMPermissions"
        Effect = "Allow"

        Principal = {
          AWS = "arn:aws:iam::${data.aws_caller_identity.backup_logging.account_id}:root"
        }

        Action   = "kms:*"
        Resource = "*"
      },
      {
        Sid    = "AllowCloudWatchNotificationEncryption"
        Effect = "Allow"

        Principal = {
          Service = "cloudwatch.amazonaws.com"
        }

        Action = [
          "kms:GenerateDataKey*",
          "kms:Decrypt"
        ]

        Resource = "*"
      }
    ]
  })

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_alias" "monitoring" {
  name          = "alias/novacart-portfolio-sns"
  target_key_id = aws_kms_key.monitoring.key_id
}

resource "aws_iam_role_policy" "backup_notification_encryption" {
  name = "novacart-portfolio-backup-notification-encryption"
  role = aws_iam_role.portfolio.name

  policy = jsonencode({
    Version = "2012-10-17"

    Statement = [
      {
        Sid    = "EncryptBackupNotifications"
        Effect = "Allow"

        Action = [
          "kms:GenerateDataKey*",
          "kms:Decrypt"
        ]

        Resource = aws_kms_key.monitoring.arn
      }
    ]
  })
}
