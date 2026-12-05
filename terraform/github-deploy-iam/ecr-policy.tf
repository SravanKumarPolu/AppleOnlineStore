data "aws_iam_policy_document" "github_ecr_push" {
  statement {
    sid     = "ECRAuthentication"
    effect  = "Allow"
    actions = ["ecr:GetAuthorizationToken"]

    resources = ["*"]
  }

  statement {
    sid    = "PushNovaCartBackend"
    effect = "Allow"

    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload",
      "ecr:BatchGetImage",
      "ecr:PutImage"
    ]

    resources = [
      "arn:aws:ecr:${var.aws_region}:${var.expected_aws_account_id}:repository/novacart/backend"
    ]
  }
}

resource "aws_iam_role_policy" "github_ecr_push" {
  name   = "novacart-backend-ecr-push"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_ecr_push.json
}
