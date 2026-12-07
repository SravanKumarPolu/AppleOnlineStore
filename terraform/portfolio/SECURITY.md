# NovaCart Infrastructure Security

## Security Review

Review date: December 7, 2026.
Related infrastructure pull request: #27.

## ADR-001: Intentional Public IPv4 Assignment

Status: Proposed risk acceptance.

The EC2 instance uses a public subnet and public IPv4
address to provide required outbound connectivity
without a permanent NAT Gateway.

Verified compensating controls:

- Attached security group has zero inbound rules.
- Backend is bound to 127.0.0.1:3001.
- Cloudflare Tunnel service is active.
- Administrative access uses AWS Systems Manager.
- IMDSv2 authentication is required.
- Local and public readiness checks passed.

Residual risks:

- Outbound network access is unrestricted.
- SSH daemon remains active on the host, although
  inbound access is blocked by the security group.
- Future security group changes could introduce exposure.

Review this decision if network access, workload
sensitivity or availability requirements change.

## ADR-002: S3 Backup Access Logging

Status: Implemented.

The database backup bucket delivers server access logs
to a dedicated private S3 bucket.

Controls:

- SSE-S3 encryption.
- All four public access block settings enabled.
- BucketOwnerEnforced object ownership.
- Restricted S3 logging service permissions.
- Insecure client transport denied.
- Access logs expire after 30 days.

The destination does not log requests to itself,
avoiding recursive log delivery.

Access logging configuration has been verified.
Actual log object delivery remains pending.

S3 server access logging is best effort and is not
a complete security audit trail.

## ADR-003: CloudWatch Log Retention

Status: Implemented and verified.

Backend log retention increased from seven days
to 365 days.

Measured log ingestion was approximately 26 KB
during the initial observation window.

Monitor actual usage and storage costs as traffic grows.

## ADR-004: Encrypted SNS Notifications

Status: Implemented.

SNS uses a dedicated customer-managed KMS key.

- Automatic rotation enabled.
- Rotation interval of 365 days.
- Key destruction protected by Terraform lifecycle.
- CloudWatch publishing verified.
- EC2 IAM role publishing verified.
- Memory alarm returned to its normal OK state.

End-to-end email receipt confirmation remains pending.

## Terraform Verification

December 7, 2026:

- Security apply: 10 added, 2 changed, 0 destroyed.
- Portfolio reconciliation: zero changes.
- Shared infrastructure reconciliation: zero changes.
- Backend readiness: passed.
- Storefront HTTP status: 200.
- Pre-change and post-change state backups secured.

## Cost and Security Review

Review AWS usage, budget notifications, log storage
and KMS charges periodically.

Do not remove security controls or suppress findings
solely to reduce costs or pass a static analysis gate.

SonarCloud findings require individual review and
documented resolution.
