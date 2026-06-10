job "divehubs-app" {
  datacenters = ["dc1"]
  type        = "service"

  group "web" {
    count = 1

    constraint {
      attribute = "${node.unique.id}"
      value     = "f3db6900-a1e3-e2ff-ba5a-2b2e4a7dc3d3"
    }

    network {
      port "http" {
        static = 19180
      }
    }

    service {
      provider = "nomad"
      name     = "divehubs-app"
      port     = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.divehubs-app.rule=Host(`app.divehubs.com`)",
        "traefik.http.routers.divehubs-app.entrypoints=web",
        "traefik.http.routers.divehubs-app-secure.rule=Host(`app.divehubs.com`)",
        "traefik.http.routers.divehubs-app-secure.entrypoints=websecure",
        "traefik.http.routers.divehubs-app-secure.tls=true",
        "traefik.http.routers.divehubs-app-secure.tls.certresolver=letsencrypt",
      ]
    }

    task "app" {
      driver = "docker"
      config {
        image        = "b8kings0ga/divehubs-app:app-discipline-labels-20260609132738-amd64"
        network_mode = "host"
        ports        = ["http"]
      }

      resources {
        cpu    = 100
        memory = 96
      }
    }
  }
}
