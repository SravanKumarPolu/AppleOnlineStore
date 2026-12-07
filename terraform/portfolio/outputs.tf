output "instance_id" {
  value = aws_instance.portfolio.id
}

output "instance_type" {
  value = aws_instance.portfolio.instance_type
}

output "public_ip" {
  value = aws_instance.portfolio.public_ip
}

output "private_ip" {
  value = aws_instance.portfolio.private_ip
}

output "backend_repository_url" {
  value = data.aws_ecr_repository.backend.repository_url
}
