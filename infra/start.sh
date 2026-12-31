#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dc(){ docker compose --env-file .env -f infra/compose.yaml "$@"; }
chmod 444 .local/keys/{runtime-1,smtp,sms,postgres,backup}
dc up -d --wait postgres
dc run --rm --user 0:0 maintenance chown 1000:1000 /data/vault /data/objects /data/branding /data/backups /data/restore
dc run --rm maintenance node tools/manage.mjs bootstrap
dc up -d --wait blue worker caddy
docker inspect -f '{{.Config.Image}}' "$(dc ps -q worker)" > .local/current
dc run --rm maintenance node tools/manage.mjs operator
