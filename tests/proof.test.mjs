import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, SignJWT } from 'jose'
import { audience, verifyRelease } from '../tools/proof.mjs'

test('Release authorization binds the digest to one trusted push, environment and workflow', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const request = {
    stage: 'staging',
    sha: 'a'.repeat(40),
    digest: 'sha256:' + 'b'.repeat(64),
    action: 'apply',
    repo: 'owner/new',
    repositoryId: '123',
    run: 'owner/new/actions/runs/41',
    sequence: '9',
  }
  const claims = {
    repository: request.repo,
    repository_id: '123',
    ref: 'refs/heads/main',
    environment: request.stage,
    sha: request.sha,
    workflow_sha: request.sha,
    workflow_ref: 'owner/new/.github/workflows/release.yaml@refs/heads/main',
    runner_environment: 'github-hosted',
    event_name: 'push',
    run_id: '41',
    run_number: '9',
  }
  const sign = (overrides = {}) =>
    new SignJWT({ ...claims, ...overrides })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://token.actions.githubusercontent.com')
      .setAudience(audience(request.stage, request.digest, request.action))
      .setNotBefore('0s')
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(privateKey)
  const proof = await sign()
  await verifyRelease(proof, request, publicKey)
  for (const patch of [
    { stage: 'production' },
    { digest: 'sha256:' + 'c'.repeat(64) },
    { sha: 'c'.repeat(40) },
    { action: 'resume' },
    { repositoryId: '322' },
    { sequence: '7' },
    { run: 'owner/new/actions/runs/40' },
  ])
    await assert.rejects(verifyRelease(proof, { ...request, ...patch }, publicKey))
  for (const override of [
    { event_name: 'pull_request' },
    { ref: 'refs/heads/other' },
    { workflow_ref: 'owner/new/.github/workflows/other.yaml@refs/heads/main' },
    { runner_environment: 'self-hosted' },
  ])
    await assert.rejects(verifyRelease(await sign(override), request, publicKey))
})
