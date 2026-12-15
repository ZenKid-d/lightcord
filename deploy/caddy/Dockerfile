# LightCord frontend/Caddy image. Node exists ONLY in the build stage;
# the runtime stage is plain caddy:2 with the built dist/ copied in.
FROM node:22-alpine AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM caddy:2
COPY --from=build /app/dist/ /srv/
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
