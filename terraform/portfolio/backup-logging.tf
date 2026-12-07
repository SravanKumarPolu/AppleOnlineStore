data "aws_caller_identity" "backup_logging" {}

# Dedicated destination for backup bucket access logs.
# Do not enable recursive logging on this destination.
resource "aws_s3_bucket" "backup_access_logs" {
  bucket        = "novacart-backup-access-logs-${data.aws_caller_identity.backup_logging.account_id}"
  force_destroy = false
}

resource "aws_s3_bucket_public_access_block" "backup_access_logs" {
  bucket = aws_s3_bucket.backup_access_logs.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "backup_access_logs" {
  bucket = aws_s3_bucket.backup_access_logs.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backup_access_logs" {
  bucket = aws_s3_bucket.backup_access_logs.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backup_access_logs" {
  bucket = aws_s3_bucket.backup_access_logs.id

  rule {
    id     = "expire-backup-access-logs"
    status = "Enabled"

    filter {
      prefix = "backup-access/"
    }

    expiration {
      days = 30
    }
  }
}

resource "aws_s3_bucket_policy" "backup_access_logs" {
  bucket = aws_s3_bucket.backup_access_logs.id

  policy = jsonencode({
    Version = "2012-10-17"

    Statement = [
      {
        Sid    = "AllowBackupBucketLogDelivery"
        Effect = "Allow"

        Principal = {
          Service = "logging.s3.amazonaws.com"
        }

        Action   = "s3:PutObject"
        Resource = "${aws_s3_bucket.backup_access_logs.arn}/backup-access/*"

        Condition = {
          ArnLike = {
            "aws:SourceArn" = aws_s3_bucket.backups.arn
          }

          StringEquals = {
            "aws:SourceAccount" = data.aws_caller_identity.backup_logging.account_id
          }
        }
      },
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"

        Resource = [
          aws_s3_bucket.backup_access_logs.arn,
          "${aws_s3_bucket.backup_access_logs.arn}/*"
        ]

        Condition = {
          Bool = {
            "aws:SecureTransport"       = "false"
            "aws:PrincipalIsAWSService" = "false"
          }
        }
      }
    ]
  })

  depends_on = [
    aws_s3_bucket_public_access_block.backup_access_logs,
    aws_s3_bucket_ownership_controls.backup_access_logs
  ]
}

resource "aws_s3_bucket_logging" "backups" {
  bucket        = aws_s3_bucket.backups.id
  target_bucket = aws_s3_bucket.backup_access_logs.id
  target_prefix = "backup-access/"

  depends_on = [
    aws_s3_bucket_policy.backup_access_logs,
    aws_s3_bucket_server_side_encryption_configuration.backup_access_logs
  ]
}
