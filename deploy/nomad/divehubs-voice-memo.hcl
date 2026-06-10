job "divehubs-voice-memo" {
  datacenters = ["dc1"]
  type        = "service"

  group "api" {
    count = 1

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
      name     = "divehubs-voice-memo"
      port     = "http"
      tags = [
        "traefik.enable=true",
        "traefik.http.routers.divehubs-voice.rule=Host(`voice.divehubs.com`)",
        "traefik.http.routers.divehubs-voice.entrypoints=web",
        "traefik.http.routers.divehubs-voice-secure.rule=Host(`voice.divehubs.com`)",
        "traefik.http.routers.divehubs-voice-secure.entrypoints=websecure",
        "traefik.http.routers.divehubs-voice-secure.tls=true",
        "traefik.http.routers.divehubs-voice-secure.tls.certresolver=letsencrypt",
        "traefik.http.services.divehubs-voice.loadbalancer.healthcheck.path=/health",
        "traefik.http.services.divehubs-voice.loadbalancer.healthcheck.interval=5s",
        "traefik.http.services.divehubs-voice.loadbalancer.healthcheck.timeout=2s",
      ]

      check {
        name     = "voice-health"
        type     = "http"
        path     = "/health"
        interval = "10s"
        timeout  = "2s"
      }
    }

    task "voice-memo" {
      driver = "docker"

      config {
        image = "b8kings0ga/divehubs-voice-memo:voice-participants-notes-20260609133125-amd64"
        args  = ["-addr", "0.0.0.0:8080"]
        ports = ["http"]
      }

      template {
        destination = "secrets/groq.env"
        env         = true
        change_mode = "restart"
        data        = <<EOH
{{ with nomadVar "nomad/jobs/divehubs-voice-memo" }}
GROQ_API_KEY="{{ .GROQ_API_KEY }}"
{{ end }}
EOH
      }

      resources {
        cpu    = 250
        memory = 128
      }
    }
  }
}
