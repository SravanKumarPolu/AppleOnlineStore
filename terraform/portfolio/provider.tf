terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.0, < 7.0"
    }
  }
}

provider "aws" {
  region              = "ap-southeast-2"
  allowed_account_ids = ["286969501541"]

  default_tags {
    tags = {
      Project     = "NovaCart"
      Environment = "portfolio"
      ManagedBy   = "Terraform"
    }
  }
}
