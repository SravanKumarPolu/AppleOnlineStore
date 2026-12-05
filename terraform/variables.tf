variable "aws_region" {
  description = "AWS region for NovaCart"
  type        = string
  default     = "ap-southeast-2"
}

variable "environment" {
  description = "NovaCart deployment environment"
  type        = string
  default     = "dev"
}

variable "expected_aws_account_id" {
  description = "AWS account permitted for deployment"
  type        = string
}
