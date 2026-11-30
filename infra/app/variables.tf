variable "region" {
  type    = string
  default = "us-east-1"
}

variable "name" {
  description = "Prefijo de los recursos."
  type        = string
  default     = "sv-cortito"
}

variable "github_repository" {
  description = "Repositorio que puede desplegar por OIDC (propietario/nombre)."
  type        = string
  default     = "santiagoarielv98/sv-cortito"
}

variable "alert_email" {
  description = "Email que recibe la alarma de salud y los avisos de presupuesto."
  type        = string
}

variable "monthly_budget_usd" {
  description = "Presupuesto mensual: avisa al 80 % real y al 100 % previsto."
  type        = number
  default     = 60
}

variable "db_engine_version" {
  type    = string
  default = "18"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "task_cpu" {
  type    = number
  default = 256
}

variable "task_memory" {
  type    = number
  default = 512
}
