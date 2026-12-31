terraform {
  required_version = ">= 1.5.0"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = ">= 5.0.0"
    }
  }
}

provider "oci" {
  region = var.region
}

data "oci_identity_availability_domains" "ads" {
  compartment_id = var.compartment_ocid
}

data "oci_core_images" "ubuntu_arm" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = var.instance_shape
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

resource "oci_core_vcn" "pravasi_vcn" {
  compartment_id = var.compartment_ocid
  display_name   = "pravasi-vpn-vcn"
  cidr_blocks    = ["10.20.0.0/16"]
  dns_label      = "pravasivpn"
}

resource "oci_core_internet_gateway" "pravasi_igw" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.pravasi_vcn.id
  display_name   = "pravasi-vpn-igw"
  enabled        = true
}

resource "oci_core_route_table" "pravasi_rt" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.pravasi_vcn.id
  display_name   = "pravasi-vpn-rt"

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.pravasi_igw.id
  }
}

resource "oci_core_security_list" "pravasi_sl" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.pravasi_vcn.id
  display_name   = "pravasi-vpn-sl"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  # WireGuard UDP traffic
  ingress_security_rules {
    protocol = "17" # UDP
    source   = "0.0.0.0/0"
    udp_options {
      min = var.wireguard_port
      max = var.wireguard_port
    }
    description = "PravasiVPN WireGuard UDP"
  }

  # SSH administration (restrict ssh_allowed_cidr to your home IP if preferred)
  ingress_security_rules {
    protocol = "6" # TCP
    source   = var.ssh_allowed_cidr
    tcp_options {
      min = 22
      max = 22
    }
    description = "SSH access"
  }
}

resource "oci_core_subnet" "pravasi_subnet" {
  compartment_id    = var.compartment_ocid
  vcn_id            = oci_core_vcn.pravasi_vcn.id
  cidr_block        = "10.20.1.0/24"
  display_name      = "pravasi-vpn-public-subnet"
  route_table_id    = oci_core_route_table.pravasi_rt.id
  security_list_ids = [oci_core_security_list.pravasi_sl.id]
  dns_label         = "public"
}

resource "oci_core_instance" "pravasi_node" {
  availability_domain = data.oci_identity_availability_domains.ads.availability_domains[0].name
  compartment_id      = var.compartment_ocid
  display_name        = "pravasi-vpn-${var.region}"
  shape               = var.instance_shape

  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.memory_gb
  }

  source_details {
    source_type = "image"
    source_id   = data.oci_core_images.ubuntu_arm.images[0].id
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.pravasi_subnet.id
    assign_public_ip = true
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data = base64encode(templatefile("${path.module}/cloud-init.yaml", {
      wireguard_port = var.wireguard_port
      tunnel_subnet  = var.tunnel_subnet
      server_ip_cidr = var.server_ip_cidr
    }))
  }
}
