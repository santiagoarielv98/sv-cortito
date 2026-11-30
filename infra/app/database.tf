resource "aws_db_subnet_group" "main" {
  name       = var.name
  subnet_ids = aws_subnet.private[*].id
}

resource "random_password" "db" {
  length = 32
  # Sin símbolos: la contraseña va dentro de una URL de conexión.
  special = false
}

resource "aws_db_instance" "main" {
  identifier     = var.name
  engine         = "postgres"
  engine_version = var.db_engine_version
  instance_class = var.db_instance_class

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  db_name  = "cortito"
  username = "cortito"
  password = random_password.db.result

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  publicly_accessible    = false

  backup_retention_period    = 7
  auto_minor_version_upgrade = true
  deletion_protection        = true
  skip_final_snapshot        = false
  final_snapshot_identifier  = "${var.name}-final"
}

resource "aws_ssm_parameter" "database_url" {
  name = "/${var.name}/database-url"
  type = "SecureString"
  # no-verify: TLS cifrado sin comprobar el certificado de RDS (ADR 0004).
  value = "postgres://${aws_db_instance.main.username}:${random_password.db.result}@${aws_db_instance.main.address}:${aws_db_instance.main.port}/${aws_db_instance.main.db_name}?sslmode=no-verify"
}

resource "random_password" "admin_api_key" {
  length  = 48
  special = false
}

resource "aws_ssm_parameter" "admin_api_key" {
  name  = "/${var.name}/admin-api-key"
  type  = "SecureString"
  value = random_password.admin_api_key.result
}
