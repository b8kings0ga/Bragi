job "bragi-core" {
  datacenters = ["dc1"]
  type        = "service"

  group "workers" {
    count = 3

    constraint {
      attribute = "${node.unique.id}"
      value     = "f3db6900-a1e3-e2ff-ba5a-2b2e4a7dc3d3"
    }

    network {
      port "http" {
        to = 8080
      }
    }

    service {
      provider = "nomad"
      name     = "bragi-core"
      port     = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.bragi-core.rule=Host(`core.divehubs.com`)",
        "traefik.http.routers.bragi-core.entrypoints=web",
        "traefik.http.routers.bragi-core-secure.rule=Host(`core.divehubs.com`)",
        "traefik.http.routers.bragi-core-secure.entrypoints=websecure",
        "traefik.http.routers.bragi-core-secure.tls=true",
        "traefik.http.routers.bragi-core-secure.tls.certresolver=letsencrypt",
        "traefik.http.services.bragi-core.loadbalancer.healthcheck.path=/health",
        "traefik.http.services.bragi-core.loadbalancer.healthcheck.interval=2s",
        "traefik.http.services.bragi-core.loadbalancer.healthcheck.timeout=1s",
      ]

      check {
        name     = "bragi-health"
        type     = "http"
        path     = "/health"
        interval = "5s"
        timeout  = "2s"
      }
    }

    task "bragi" {
      driver = "docker"

      config {
        image = "b8kings0ga/bragi-core:compact-profile-counts-20260607202833-amd64"
        args  = ["serve", "-data", "/local/data", "-addr", "0.0.0.0:8080"]
        ports = ["http"]
      }

      env {
        BRAGI_BASE_URL = "http://[${NOMAD_IP_http}]:${NOMAD_PORT_http}"
      }

      template {
        destination = "local/peers.env"
        env         = true
        change_mode = "restart"
        data        = <<EOH
BRAGI_PEERS="{{ range nomadService "bragi-core" }}http://[{{ .Address }}]:{{ .Port }},{{ end }}"
EOH
      }

      resources {
        cpu    = 150
        memory = 192
      }
    }
  }
}
