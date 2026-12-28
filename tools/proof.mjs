import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const issuer = 'https://token.actions.githubusercontent.com'
export const audience = (stage, digest, action) =>
  'beautyos-server/' + stage + '/' + digest + '/' + action

export async function verifyRelease(token, expected, keys) {
  const { createRemoteJWKSet, jwtVerify } = await import('jose')
  const { repo, repositoryId, stage, sha, digest, run, sequence, action } = expected
  assert(/^[0-9]+$/.test(repositoryId))
  const { payload } = await jwtVerify(
    token,
    keys ?? createRemoteJWKSet(new URL(issuer + '/.well-known/jwks')),
    {
      issuer,
      audience: audience(stage, digest, action),
      algorithms: ['RS256'],
      maxTokenAge: '5m',
      requiredClaims: ['exp', 'iat', 'nbf'],
      clockTolerance: 5,
    },
  )
  assert.equal(payload.repository, repo)
  assert.equal(payload.repository_id, repositoryId)
  assert.equal(payload.ref, 'refs/heads/main')
  assert.equal(payload.environment, stage)
  assert.equal(payload.sha, sha)
  assert.equal(payload.workflow_sha, sha)
  assert.equal(payload.workflow_ref, repo + '/.github/workflows/release.yaml@refs/heads/main')
  assert.equal(payload.runner_environment, 'github-hosted')
  assert.equal(
    payload.event_name,
    ['apply', 'base'].includes(action) || action.startsWith('mobile-')
      ? 'push'
      : 'workflow_dispatch',
  )
  assert.equal(repo + '/actions/runs/' + payload.run_id, run)
  assert.equal(String(payload.run_number), String(sequence))
}
if (import.meta.main) {
  const [cmd, stage, digest, action, repo, repositoryId, sha, run, sequence] = process.argv.slice(2)
  try {
    if (cmd === 'issue') {
      const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL)
      assert.equal(url.protocol, 'https:')
      url.searchParams.set('audience', audience(stage, digest, action))
      const r = await fetch(url, {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
        signal: AbortSignal.timeout(15000),
      })
      assert(r.ok)
      const { value } = await r.json()
      assert(typeof value === 'string' && value.split('.').length === 3)
      process.stdout.write(value + '\n')
    } else {
      assert.equal(cmd, 'verify')
      await verifyRelease(readFileSync(0, 'utf8').trim(), {
        repo,
        repositoryId,
        stage,
        sha,
        digest,
        run,
        sequence,
        action,
      })
    }
  } catch {
    console.error('Release identity or artifact authorization failed')
    process.exitCode = 1
  }
}
