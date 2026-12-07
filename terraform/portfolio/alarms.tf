variable "monitoring_email" {
  type        = string
  description = "Email address for NovaCart monitoring alerts"
}

resource "aws_sns_topic" "monitoring" {
  name              = "novacart-portfolio-alerts"
  kms_master_key_id = aws_kms_key.monitoring.arn

  depends_on = [
    aws_iam_role_policy.backup_notification_encryption
  ]
}

resource "aws_sns_topic_subscription" "monitoring_email" {
  topic_arn = aws_sns_topic.monitoring.arn
  protocol  = "email"
  endpoint  = var.monitoring_email
}

resource "aws_sns_topic_policy" "monitoring" {
  arn = aws_sns_topic.monitoring.arn

  policy = jsonencode({
    Version = "2012-10-17"
    Id      = "NovaCartMonitoringPolicy"
    Statement = [
      {
        Sid    = "AllowAccountManagement"
        Effect = "Allow"
        Principal = {
          AWS = "arn:aws:iam::286969501541:root"
        }
        Action = [
          "SNS:GetTopicAttributes",
          "SNS:SetTopicAttributes",
          "SNS:AddPermission",
          "SNS:RemovePermission",
          "SNS:DeleteTopic",
          "SNS:Subscribe",
          "SNS:ListSubscriptionsByTopic",
          "SNS:Publish"
        ]
        Resource = aws_sns_topic.monitoring.arn
      },
      {
        Sid    = "AllowCloudWatchPublish"
        Effect = "Allow"
        Principal = {
          Service = "cloudwatch.amazonaws.com"
        }
        Action   = "SNS:Publish"
        Resource = aws_sns_topic.monitoring.arn
        Condition = {
          StringEquals = {
            "aws:SourceAccount" = "286969501541"
          }
          ArnLike = {
            "aws:SourceArn" = "arn:aws:cloudwatch:ap-southeast-2:286969501541:alarm:novacart-portfolio-*"
          }
        }
      }
    ]
  })
}

locals {
  portfolio_alarms = {
    cpu = {
      namespace   = "AWS/EC2"
      metric      = "CPUUtilization"
      threshold   = 80
      comparison  = "GreaterThanThreshold"
      statistic   = "Average"
      period      = 300
      evaluations = 3
      datapoints  = 3
      dimensions = {
        InstanceId = aws_instance.portfolio.id
      }
    }

    memory = {
      namespace   = "NovaCart/Portfolio"
      metric      = "mem_used_percent"
      threshold   = 80
      comparison  = "GreaterThanThreshold"
      statistic   = "Average"
      period      = 300
      evaluations = 3
      datapoints  = 3
      dimensions = {
        InstanceId = aws_instance.portfolio.id
      }
    }

    disk = {
      namespace   = "NovaCart/Portfolio"
      metric      = "disk_used_percent"
      threshold   = 80
      comparison  = "GreaterThanThreshold"
      statistic   = "Average"
      period      = 300
      evaluations = 3
      datapoints  = 3
      dimensions = {
        InstanceId = aws_instance.portfolio.id
        path       = "/"
        fstype     = "xfs"
      }
    }

    status-check = {
      namespace   = "AWS/EC2"
      metric      = "StatusCheckFailed"
      threshold   = 1
      comparison  = "GreaterThanOrEqualToThreshold"
      statistic   = "Maximum"
      period      = 60
      evaluations = 2
      datapoints  = 1
      dimensions = {
        InstanceId = aws_instance.portfolio.id
      }
    }

    cpu-credits = {
      namespace   = "AWS/EC2"
      metric      = "CPUCreditBalance"
      threshold   = 10
      comparison  = "LessThanThreshold"
      statistic   = "Average"
      period      = 300
      evaluations = 3
      datapoints  = 3
      dimensions = {
        InstanceId = aws_instance.portfolio.id
      }
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "portfolio" {
  for_each = local.portfolio_alarms

  alarm_name          = "novacart-portfolio-${each.key}"
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  comparison_operator = each.value.comparison
  threshold           = each.value.threshold
  statistic           = each.value.statistic
  period              = each.value.period
  evaluation_periods  = each.value.evaluations
  datapoints_to_alarm = each.value.datapoints
  dimensions          = each.value.dimensions
  treat_missing_data  = "missing"

  alarm_actions = [aws_sns_topic.monitoring.arn]
  ok_actions    = [aws_sns_topic.monitoring.arn]

  depends_on = [aws_sns_topic_policy.monitoring]
}
