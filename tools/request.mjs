import assert from 'node:assert/strict'
export function deploymentRequest(env) {
  const { STAGE, GITHUB_SHA, DIGEST, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_NUMBER, ACTION } =
    env
  assert.equal(env.GITHUB_REF, 'refs/heads/main')
  assert.match(STAGE, /^(staging|production)$/)
  assert.match(GITHUB_SHA, /^[a-f0-9]{40}$/)
  assert.match(DIGEST, /^sha256:[a-f0-9]{64}$/)
  assert.match(GITHUB_REPOSITORY, /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/)
  assert.match(GITHUB_RUN_ID, /^\d+$/)
  assert.match(GITHUB_RUN_NUMBER, /^\d+$/)
  assert.match(
    ACTION,
    /^(base|preview|apply|retry|resume|status|mobile-(disabled|skipped|failed|queued|published))$/,
  )
  return [
    STAGE,
    GITHUB_SHA,
    DIGEST,
    GITHUB_REPOSITORY + '/actions/runs/' + GITHUB_RUN_ID,
    GITHUB_RUN_NUMBER,
    ACTION,
  ].join(' ')
}
if (import.meta.main) console.log(deploymentRequest(process.env))
