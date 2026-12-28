#!/usr/bin/env bash
set -euo pipefail
image="ghcr.io/${GITHUB_REPOSITORY,,}"
echo "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
args=(-f infra/Dockerfile --build-arg "BOS_ENV=$STAGE")
kind=application
if [[ $GITHUB_EVENT_NAME == push ]]; then
  state=$(ACTION=base DIGEST="sha256:$(printf '%064d' 0)" bash infra/send.sh)
  if [[ $state =~ ^([a-f0-9]{40})[[:space:]](sha256:[a-f0-9]{64})$ ]]; then
    base=${BASH_REMATCH[1]}
    digest=${BASH_REMATCH[2]}
    if git cat-file -e "$base^{commit}" && git diff --quiet "$base" "$GITHUB_SHA" -- apps/api apps/admin apps/worker apps/staff/package.json packages infra tools pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.json .dockerignore .github; then
      args=(-f infra/Dockerfile.database --build-arg "VERIFIED_IMAGE=$image@$digest")
      kind=database
    fi
  elif [[ $state != initial ]]; then
    echo "Unrecognized server state" >&2
    exit 1
  fi
fi
docker buildx build "${args[@]}" \
 --label "org.opencontainers.image.source=https://github.com/$GITHUB_REPOSITORY" \
 --label "org.opencontainers.image.revision=$GITHUB_SHA" --label "beautyos.environment=$STAGE" \
 --label "beautyos.release=$kind" --metadata-file "$RUNNER_TEMP/metadata.json" \
 --provenance=true --push -t "$image:$STAGE-$GITHUB_SHA" .
echo "digest=$(jq -er '.["containerimage.digest"]' "$RUNNER_TEMP/metadata.json")" >> "$GITHUB_OUTPUT"
