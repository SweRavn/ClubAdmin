# Caddy for production (S.3, docs/ncsc.md): the only container the internet
# reaches. Caddy's own release, built from source with the current Go and fixed
# libraries (go.mod, go.sum), in the official image with the distribution's
# security fixes: the official image is not built again when a flaw in Go's web
# server or in Alpine is fixed.
#   scripts/install.sh and deploy.sh build it on the machine (a minute or two;
#   again when these files or the week, OS_UPDATES, are new). image-scan.yml
#   scans its packages daily, security.yml the libraries of go.mod.
#   To update: the versions here and in go.mod (go get …, go mod tidy), the tag
#   in compose.prod.yml, and development's image in compose.yml.
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /caddy .

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
ARG OS_UPDATES=
RUN echo "Security updates: ${OS_UPDATES:-when built}" && apk upgrade --no-cache
COPY --from=build /caddy /usr/bin/caddy
