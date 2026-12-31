output "public_ip" {
  description = "Static Elastic IP of your AWS Mumbai WireGuard node."
  value       = aws_eip.pravasi_eip.public_ip
}

output "wireguard_endpoint" {
  description = "WireGuard Endpoint value."
  value       = "${aws_eip.pravasi_eip.public_ip}:${var.wireguard_port}"
}
