# syntax=docker/dockerfile:1

FROM golang:1.27-alpine AS build

WORKDIR /src
ENV CGO_ENABLED=0

# Сертификаты нужны бэкенду для HTTPS-запросов к S3.
RUN apk add --no-cache ca-certificates

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./
RUN go build -trimpath -ldflags="-s -w" -o /out/portal-server ./cmd/server

FROM scratch

COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /out/portal-server /portal-server

EXPOSE 8080
USER 65532:65532

ENTRYPOINT ["/portal-server"]
