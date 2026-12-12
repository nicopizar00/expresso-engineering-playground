# Static container for the visualizer-3d module.
#
# Deliberate non-goals:
#   - No Node build step. The browser loads Three.js via importmap (ESM).
#   - No bundler. The public/ directory is the deployable artifact.
#   - No application server. nginx:alpine serves static files and proxies
#     same-origin /api/bff to the BFF.
#
# BFF_INTERNAL_URL (scheme://host:port, reachable from this container) is
# rendered into the nginx config at container start, so the same image can
# target the compose service, a Kubernetes Service, or a BFF on the host
# without a rebuild.

FROM nginx:1.27-alpine

ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 \
    BFF_INTERNAL_URL=http://bff:3001

WORKDIR /usr/share/nginx/html

COPY public/ ./
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template

EXPOSE 80
