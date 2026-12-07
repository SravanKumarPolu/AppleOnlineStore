# NovaCart Permanent Portfolio Infrastructure

## Purpose

This Terraform root manages the permanent, cost-conscious
NovaCart backend infrastructure in AWS Sydney (ap-southeast-2).

The portfolio infrastructure is independent of the temporary
EKS demonstration environment.

## Architecture

- One EC2 t3.micro instance.
- 20 GB encrypted gp3 root volume.
- Docker-based backend deployment.
- Cloudflare Tunnel for public API connectivity.
- Backend bound to 127.0.0.1:3001.
- No inbound security group rules.
- AWS Systems Manager for remote administration.
- Existing MongoDB Atlas database.
- Amazon ECR for backend container images.
- Netlify-hosted storefront.

## Monitoring and Recovery

- CloudWatch backend logs retained for 365 days.
- Five CloudWatch infrastructure alarms.
- SNS email notifications encrypted using a dedicated KMS key.
- Automatic KMS rotation every 365 days.
- MongoDB backups stored in a private encrypted S3 bucket.
- Database backup retention of seven days.
- Dedicated S3 access-log bucket with 30-day retention.

## Terraform State

The portfolio uses independent S3-backed Terraform state
with encryption and state locking.

Never commit Terraform state, saved plans, real tfvars,
credentials or environment secrets.

## Prerequisites

- Authorized AWS credentials.
- Correct AWS account and Sydney region.
- Terraform and the locked AWS provider.
- Existing shared networking and ECR infrastructure.
- Monitoring email supplied securely through
  TF_VAR_monitoring_email.

## Read-only Validation

From the repository root:

```bash
terraform -chdir=terraform/portfolio fmt -check
terraform -chdir=terraform/portfolio validate
terraform -chdir=terraform/portfolio plan -input=false -lock-timeout=60s
```

Review all proposed actions before applying changes.

## Application Health

```bash
curl -fsS https://api.novakart.xyz/health/ready
curl -fsS -o /dev/null -w "%{http_code}\n" https://novakart.xyz/
```

## Operational Limitations

This is a single-instance portfolio architecture,
not a highly available production cluster.

Terraform manages the infrastructure but does not
independently reconstruct every runtime configuration,
application secret or operational script.

Automatic GitHub-to-EC2 deployment remains subject
to separate integration verification.
