#!/usr/bin/env bash
set -euo pipefail
printf 'staging %040d sha256:%064d owner/beautyos-server/actions/runs/1 1 preview\n' 1 1 | BOS_HOME="$PWD" BOS_REHEARSAL=offline bash infra/deploy.sh
if [[ ${GITHUB_ACTIONS:-} != true && ${BOS_DISPOSABLE:-} != yes ]]; then exit 0; fi
project="bosfixture$RANDOM$RANDOM"
export BOS_IMAGE="beautyos-server:$project" RELEASE_SHA=fixture COMPOSE_PROJECT_NAME="$project" BOS_ENV=staging BOS_DOMAIN=stage.beautyos.example.com
dc(){ docker compose -f infra/compose.yaml "$@"; }
trap 'dc down -v --remove-orphans' EXIT
node tools/keys.mjs
chmod 444 .local/keys/{runtime-1,smtp,postgres,backup}
docker build -f infra/Dockerfile --build-arg BOS_ENV=staging -t "$BOS_IMAGE" .
dc up -d --wait postgres
dc run --rm --user 0:0 maintenance chown 1000:1000 /data/vault /data/objects /data/branding /data/backups /data/restore
dc run --rm maintenance node tools/manage.mjs bootstrap
dc up -d --wait blue worker
dc exec -T blue node tools/health.mjs
dc up -d --wait green
if dc exec -T -e RELEASE_SHA=invalid green node tools/health.mjs; then exit 1; fi
dc stop green
dc exec -T blue node tools/health.mjs
