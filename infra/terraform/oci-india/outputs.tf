output "public_ip" {
  description = "Public IPv4 address of your India WireGuard node — paste this into PravasiVPN."
  value       = oci_core_instance.pravasi_node.public_ip
}

output "ssh_command" {
  description = "SSH command to inspect the node or apply PravasiVPN's live sync script."
  value       = "ssh ubuntu@${oci_core_instance.pravasi_node.public_ip}"
}

output "wireguard_endpoint" {
  description = "WireGuard Endpoint value."
  value       = "${oci_core_instance.pravasi_node.public_ip}:${var.wireguard_port}"
}
