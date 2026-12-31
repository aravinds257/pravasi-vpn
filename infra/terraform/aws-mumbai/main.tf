terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
  }
}

provider "aws" {
  region = var.region
}

data "aws_ami" "ubuntu_arm" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-arm64-server-*"]
  }
}

resource "aws_security_group" "pravasi_sg" {
  name        = "pravasi-vpn-sg"
  description = "Allow WireGuard UDP and SSH for PravasiVPN India node"

  ingress {
    description = "WireGuard UDP"
    from_port   = var.wireguard_port
    to_port     = var.wireguard_port
    protocol    = "udp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "SSH access"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_allowed_cidr]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "pravasi_node" {
  ami                    = data.aws_ami.ubuntu_arm.id
  instance_type          = var.instance_type
  key_name               = var.key_name
  vpc_security_group_ids = [aws_security_group.pravasi_sg.id]

  user_data = <<-EOF
    #!/usr/bin/env bash
    set -euo pipefail
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y wireguard wireguard-tools iptables iproute2 curl
    cat <<SYSCTL >/etc/sysctl.d/99-pravasi-vpn.conf
    net.ipv4.ip_forward = 1
    net.core.default_qdisc = fq
    net.ipv4.tcp_congestion_control = bbr
    SYSCTL
    sysctl --system
    EGRESS="$(ip -4 route show default | awk '{print $5; exit}')"
    mkdir -p /etc/wireguard && chmod 700 /etc/wireguard
    umask 077
    wg genkey | tee /etc/wireguard/server_private.key | wg pubkey > /etc/wireguard/server_public.key
    PRIV="$(cat /etc/wireguard/server_private.key)"
    cat <<CONF >/etc/wireguard/wg0.conf
    [Interface]
    Address = 10.91.0.1/24
    ListenPort = ${var.wireguard_port}
    PrivateKey = $PRIV
    MTU = 1380
    SaveConfig = false
    PostUp = iptables -I FORWARD 1 -i %i -j ACCEPT; iptables -I FORWARD 1 -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT; iptables -t nat -A POSTROUTING -s 10.91.0.0/24 -o $EGRESS -j MASQUERADE; iptables -t mangle -A FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu; iptables -t mangle -A FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu
    PostDown = iptables -D FORWARD -i %i -j ACCEPT || true; iptables -D FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT || true; iptables -t nat -D POSTROUTING -s 10.91.0.0/24 -o $EGRESS -j MASQUERADE || true; iptables -t mangle -D FORWARD -i %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true; iptables -t mangle -D FORWARD -o %i -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu || true
    CONF
    chmod 600 /etc/wireguard/wg0.conf
    systemctl enable --now wg-quick@wg0
  EOF

  tags = {
    Name = "pravasi-vpn-${var.region}"
  }
}

resource "aws_eip" "pravasi_eip" {
  instance = aws_instance.pravasi_node.id
  domain   = "vpc"
}
