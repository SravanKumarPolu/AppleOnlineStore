variable "aws_region" {
  description = "AWS deployment region"
  type        = string
  default     = "ap-southeast-2"
}

variable "expected_aws_account_id" {
  description = "AWS account permitted for deployment"
  type        = string
}
