output "public_url" {
  value = local.public_base_url
}

output "alb_url" {
  description = "Solo accesible desde CloudFront; útil para comparar latencias en la v3."
  value       = "http://${aws_lb.main.dns_name}"
}

output "deploy_role_arn" {
  description = "Variable AWS_DEPLOY_ROLE_ARN del repositorio en GitHub."
  value       = aws_iam_role.deploy.arn
}

output "ecr_repository_url" {
  value = aws_ecr_repository.app.repository_url
}

output "admin_api_key_parameter" {
  description = "Leer la clave con: aws ssm get-parameter --with-decryption --name <esto>"
  value       = aws_ssm_parameter.admin_api_key.name
}
