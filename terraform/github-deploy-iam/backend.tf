terraform {
  backend "s3" {
    bucket              = "novacart-terraform-state-286969501541"
    key                 = "novacart/dev/github-deploy-iam/terraform.tfstate"
    region              = "ap-southeast-2"
    encrypt             = true
    use_lockfile        = true
    allowed_account_ids = ["286969501541"]
  }
}
