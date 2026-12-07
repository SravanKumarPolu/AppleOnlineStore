resource "aws_instance" "portfolio" {
  ami                         = "ami-0447ae07d2969fb2e"
  instance_type               = "t3.micro"
  subnet_id                   = data.aws_subnet.public.id
  associate_public_ip_address = true

  vpc_security_group_ids = [
    aws_security_group.portfolio.id
  ]

  iam_instance_profile = aws_iam_instance_profile.portfolio.name

  monitoring = false

  credit_specification {
    cpu_credits = "standard"
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = 20
    encrypted             = true
    delete_on_termination = true
  }

  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }

  user_data = <<-SCRIPT
    #!/bin/bash
    set -eux
    dnf install -y docker
    systemctl enable --now docker
    systemctl enable --now amazon-ssm-agent
  SCRIPT

  tags = {
    Name = "novacart-portfolio"
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [
    aws_iam_role_policy_attachment.ssm,
    aws_iam_role_policy.ecr_read,
    aws_vpc_security_group_egress_rule.outbound
  ]
}
