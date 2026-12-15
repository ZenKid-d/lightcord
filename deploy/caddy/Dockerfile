FROM caddy:2

# Static SPA is copied by the build context produced on the dev machine / CI:
#   frontend: npm ci && npm run build  ->  frontend/dist/
# This image only serves static files + reverse proxy (plan 4.7). No Node runtime here.
COPY frontend/dist/ /srv/
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
