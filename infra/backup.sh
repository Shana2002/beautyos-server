#!/usr/bin/env bash
set -euo pipefail
cd /srv/beautyos
source .env
: "${RESTIC_REPOSITORY:?off-site repository}" "${RESTIC_PASSWORD_FILE:?independent password file}"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE
exec 9>.local/deploy.lock
flock -w 600 9
if (( $(df -P . | awk 'END {gsub(/%/,"",$5);print $5}') >= 80 )); then echo "Disk threshold exceeded" >&2;exit 1;fi
export BOS_IMAGE=$(cat .local/current)
docker compose --env-file .env -f infra/compose.yaml run --rm maintenance node tools/backup.mjs backup
volume=$(docker volume inspect -f '{{.Mountpoint}}' "${COMPOSE_PROJECT_NAME}_backups")
restic backup "$volume" --tag "$BOS_ENV"
restic check --read-data-subset=5%
restic forget --tag "$BOS_ENV" --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --prune
