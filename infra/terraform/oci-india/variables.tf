variable "compartment_ocid" {
  description = "OCI Compartment OCID where the India VPN node will be created."
  type        = string
}

variable "region" {
  description = "OCI India region (ap-mumbai-1 or ap-hyderabad-1)."
  type        = string
  default     = "ap-mumbai-1"
}

variable "ssh_public_key" {
  description = "SSH public key for ubuntu login."
  type        = string
}

variable "ssh_allowed_cidr" {
  description = "CIDR permitted to SSH into the node (recommend your IP/32)."
  type        = string
  default     = "0.0.0.0/0"
}

variable "instance_shape" {
  description = "OCI Always Free ARM shape."
  type        = string
  default     = "VM.Standard.A1.Flex"
}

variable "ocpus" {
  description = "Number of OCPUs (up to 4 total Always Free)."
  type        = number
  default     = 1
}

variable "memory_gb" {
  description = "Memory in GB (up to 24 total Always Free)."
  type        = number
  default     = 6
}

variable "wireguard_port" {
  description = "WireGuard UDP listen port."
  type        = number
  default     = 51820
}

variable "tunnel_subnet" {
  description = "WireGuard client subnet CIDR."
  type        = string
  default     = "10.91.0.0/24"
}

variable "server_ip_cidr" {
  description = "WireGuard server interface address/prefix."
  type        = string
  default     = "10.91.0.1/24"
}
