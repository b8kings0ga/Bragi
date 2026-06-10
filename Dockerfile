FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/bragi ./cmd/bragi

FROM alpine:3.22
RUN adduser -D -H -u 10001 bragi
COPY --from=build /out/bragi /usr/local/bin/bragi
USER bragi
ENTRYPOINT ["/usr/local/bin/bragi"]
