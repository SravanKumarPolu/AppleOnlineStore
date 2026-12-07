data "aws_subnet" "public" {
  id = "subnet-0c27a2550c3283e22"
}

data "aws_ecr_repository" "backend" {
  name = "novacart/backend"
}

resource "aws_security_group" "portfolio" {
  name        = "novacart-portfolio-sg"
  description = "NovaCart portfolio without inbound access"
  vpc_id      = data.aws_subnet.public.vpc_id
}

resource "aws_vpc_security_group_egress_rule" "outbound" {
  security_group_id = aws_security_group.portfolio.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

resource "aws_iam_role" "portfolio" {
  name = "NovaCart-Portfolio-EC2Role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "ec2.amazonaws.com"
      }
      Action = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.portfolio.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "ecr_read" {
  name = "novacart-portfolio-ecr-read"
  role = aws_iam_role.portfolio.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken"]
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = [
          "ecr:BatchCheckLayerAvailability",
          "ecr:GetDownloadUrlForLayer",
          "ecr:BatchGetImage"
        ]
        Resource = data.aws_ecr_repository.backend.arn
      }
    ]
  })
}

resource "aws_iam_instance_profile" "portfolio" {
  name = "NovaCart-Portfolio-InstanceProfile"
  role = aws_iam_role.portfolio.name
}
