# Staged EKS Demonstration Configuration

## Status

Inactive historical and demonstration configuration.

These Terraform files were moved outside the active
shared Terraform root to preserve the Kubernetes
implementation without continuously running EKS.

## Important

This directory is not a standalone deployable
Terraform root.

Do not execute terraform apply in this directory.

Before provisioning an EKS demonstration:

1. Review the configuration and dependencies.
2. Verify AWS account and region.
3. Establish explicit Terraform state ownership.
4. Verify supported Kubernetes and add-on versions.
5. Review IAM, networking and worker capacity.
6. Estimate control-plane and worker-node costs.
7. Review the Terraform execution plan.
8. Obtain explicit approval before provisioning.

After a demonstration, review the cleanup plan
and destroy only resources owned by that environment.

Never destroy shared networking, ECR repositories
or permanent portfolio infrastructure as part
of demonstration cleanup.
