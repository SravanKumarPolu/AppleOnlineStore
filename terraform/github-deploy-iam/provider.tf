provider "aws" {
  region              = var.aws_region
  allowed_account_ids = [var.expected_aws_account_id]

  default_tags {
    tags = {
      Project     = "NovaCart"
      Environment = "dev"
      ManagedBy   = "Terraform"
    }
  }
}
