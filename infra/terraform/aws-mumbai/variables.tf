variable "region" {
  description = "AWS India region (ap-south-1 Mumbai or ap-south-2 Hyderabad)."
  type        = string
  default     = "ap-south-1"
}

variable "instance_type" {
  description = "ARM Graviton instance type."
  type        = string
  default     = "t4g.nano"
}

variable "key_name" {
  description = "Existing EC2 SSH key pair name in the target region."
  type        = string
}

variable "ssh_allowed_cidr" {
  description = "CIDR allowed for SSH (recommend your IP/32)."
  type        = string
  default     = "0.0.0.0/0"
}

variable "wireguard_port" {
  description = "WireGuard UDP listen port."
  type        = number
  default     = 51820
}
