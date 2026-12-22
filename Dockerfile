FROM node:24-bookworm-slim AS ui
WORKDIR /ui
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build
FROM golang:1.27.5 AS build
WORKDIR /src
COPY go.* ./
RUN go mod download
COPY cmd cmd
COPY internal internal
COPY pkg pkg
RUN CGO_ENABLED=0 go build -o /out/ ./cmd/...
FROM alpine:3.23
COPY --from=build /out/ /usr/local/bin/
WORKDIR /app
COPY --from=ui /ui/out web/out
USER 65532
CMD ["coordinator"]
