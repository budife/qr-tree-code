# Deployment

Live: https://qr.budd.my.id/ (root path, no `/qr` prefix).

## Topology

- NPM proxy host for `qr.budd.my.id` (`/data/nginx/proxy_host/<id>.conf` inside the `npm` container) owns the subdomain and its certificate. It proxies `/` to `172.19.0.17:80` (the `qr` container) with gzip and per-file cache headers:
  - `location /assets/` → `Cache-Control: public, max-age=31536000, immutable`
  - `location /` → `Cache-Control: no-cache` for the HTML
- Container `qr` (`nginx:alpine`, network `proxy`, static IP `172.19.0.17`) bind-mounts this repo's `dist/` (`/srv/projects/qr-tree-code/dist`) to `/usr/share/nginx/html`. It runs nginx's default static config; compression and caching are handled by NPM.
- `budd.my.id` no longer serves the app under `/qr` — those locations were removed. Root still serves the main site (`main-page` on port 3000).
- SSL and DNS are already configured. Do not issue a new certificate for this subdomain.

## Build

```bash
npm ci
npm test
npm run lint
npm run build
```

The build writes `dist/`. Asset filenames are content-hashed; `index.html` is intentionally `no-cache` so a new build is picked up immediately.

## Deploy

```bash
bash deployment/scripts/deploy.sh
```

The script backs up the current `dist`, rebuilds it in place, and verifies the container sees the new `index.html`. NPM reload is **not** needed for asset changes. If `4.conf` changes, validate and reload explicitly:

```bash
docker exec npm nginx -t && docker exec npm nginx -s reload
```

## Rollback

Copy the newest `/srv/backups/qr-dist-<timestamp>` back over `/srv/projects/qr-tree-code/dist`, then verify:

```bash
curl -s https://qr.budd.my.id/ | grep -i '<title>'
```

## Verification checklist

- `https://qr.budd.my.id/` → 200 with title `QR Tree Code — 3D QR Tree Generator`
- `/qr` and `/qr/` on `budd.my.id` → 404 (removed)
- JS/CSS chunk URLs from the served HTML → 200, `content-encoding: gzip`
- `https://budd.my.id/` still returns the main site
