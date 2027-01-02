# Deploy BeautyLedger step by step

Start with **one staging VPS** and fictional customers. Repeat the host setup on a separate production VPS after the staging tests pass. If both hosts are already configured, jump to [routine changes](#routine-changes).

| Milestone | Steps | Evidence to keep |
|---|---|---|
| Test the project | [1. Windows](#1-check-the-new-project-on-windows) · [2. GitHub](#2-prepare-the-new-github-repository) | Passing checks on the new repository |
| Start staging | [3. VPS](#3-prepare-the-staging-server) · [4. Configuration](#4-configure-the-host-and-check-the-files) · [5. First boot](#5-start-the-first-installation-once) | HTTPS health response and active slot |
| Verify isolation and recovery | [6. Salons](#6-enroll-two-staging-salons) · [7. Backups](#7-set-up-backups-before-automatic-changes) | Distinct database names and a successful restore |
| Automate releases | [8. Access](#8-connect-github-actions-to-staging) · [9. Staging push](#9-prove-one-staging-push) | Push run URL, commit and applied versions |
| Launch | [10. Production and mobile](#10-enable-production-and-mobile-separately) | Verified production SHA and separate device results |

| Where | What runs there | What stays there |
|---|---|---|
| Developer PC | Local checks and pull requests | Working copy of `beautyos-server` |
| New GitHub repository | Actions checks, staging and production jobs | Reviewed history, environment rules and scoped deployment credentials |
| GitHub Container Registry (GHCR) | Release images | A digest for each environment and revision |
| Staging VPS | Caddy, web/API, worker, maintenance and PostgreSQL | Synthetic salons, test mail, separate test keys and volumes |
| Production VPS | Same service layout, separate installation | Live salons, private objects, credentials and encrypted backup sets |
| Off-site storage | Restic repository | Encrypted recovery copies with independent access controls |

```mermaid
flowchart TD
  A[Reviewed push to main] --> B[Checks and disposable database tests]
  B --> C[Build staging image and publish digest]
  C --> D[Staging receiver verifies GitHub identity]
  D --> E[Preflight active shops, migrate canary, then remaining shops]
  E --> F[Start candidate and worker, check health, switch Caddy]
  F --> G{Staging verified and production enabled?}
  G -->|No| H[Stop before production]
  G -->|Yes| I[Production protections and same commit on separate VPS]
  I --> J[Repeat checks, migration, switch and smoke tests]
  J --> K[Optional mobile delivery]
```

Each VPS has one active web/API slot, blue or green. The candidate runs alongside it during a release. The worker provisions salons, checks bindings and sends invitations. A maintenance container runs on demand. The API connects to the registry and the selected salon using restricted credentials.

```text
/srv/beautyos/
├── .env                        Host settings and independent release switch
├── .local/
│   ├── keys/                   postgres, runtime-1, backup and smtp
│   ├── certs/                  fullchain.pem and privkey.pem
│   ├── edge/active.caddy       Selected blue or green slot
│   ├── current                 Running image after bootstrap or verified release
│   └── verified                Last verified Git SHA and image digest after a push
├── infra/                      Compose, Caddy and host scripts
├── tools/                      Preflight, management and recovery commands
└── db/                         Separate control and salon migration histories

Docker volumes per environment
├── pgdata                      bos_control and one bos_s_<installation> database per salon
├── vault                       Encrypted runtime credentials
├── objects and branding        Private receipts and approved logos
├── backups and restore         Encrypted backup sets and isolated restore files
└── caddydata                   Proxy state
```

## 1. Check the new project on Windows

Run in PowerShell. This step only needs the new project. A new checkout also needs Node 24, pnpm 10.34.9, PostgreSQL 18 with btree_gist and a frozen install. See [local setup](../README.md#start-locally).

```powershell
Set-Location 'C:\Users\shana\Desktop\projects\beautyos-server'
git status --short --branch
git remote -v
pnpm.cmd test
pnpm.cmd test:release
docker compose --env-file .env.example -f infra/compose.yaml config --quiet
```

**Pass when** tests finish successfully and the Compose configuration validates. The release test uses disposable databases. It cannot verify GitHub or a live server.

## 2. Prepare the new GitHub repository

1. Create an empty private repository for this server project. Confirm the account supports [protected deployment environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) with the controls you need.
2. In **Settings → Secrets and variables → Actions → Variables**, set `BEAUTYOS_REPOSITORY` to the exact new `OWNER/REPO`, `BEAUTYOS_RELEASE_BRANCH` to `main` and `BEAUTYOS_AUTO_DEPLOY`, `BEAUTYOS_ANDROID` and `BEAUTYOS_MOBILE` to `off`.
3. After approving the new destination, publish only this repository. In a fresh copy without a remote, the PowerShell commands below use your new repository name. If a remote exists, check its URL before proceeding.

```powershell
$Repo = 'OWNER/REPO'
git remote add origin "git@github.com:$Repo.git"
git remote -v
git push -u origin main
gh api "repos/$Repo" --jq .id
```

4. Save the numeric repository ID. The `gh api` command uses an authenticated GitHub CLI. Protect `main` against force pushes, require review and the `checks` job, and restrict changes to workflows, infrastructure and migrations. Review any failed checks in **Actions → BeautyLedger checks and rollout**. Keep deployment off while fixing them.

**Pass when** the new repository runs checks successfully, including a clean install, browser tests and the disposable Docker rehearsal. Staging and production jobs should be skipped.

## 3. Prepare the staging server

Use a new x86-64 Ubuntu 24.04 LTS VPS. The suggested initial profile is 2 vCPUs, 4 GB RAM and a monitored SSD. Confirm capacity with your own workload. Follow the [Ubuntu Docker installation instructions](https://docs.docker.com/engine/install/ubuntu/). Install Git, Node 24, pnpm 10.34.9, Docker Compose with Buildx, OpenSSH, OpenSSL, curl, flock and restic.

Use an administrator session for the remaining server commands. Keep the checkout and its parent administrator-owned. The deployment account must have no write access to the checkout or Docker socket. Use a read-only checkout credential for this new private repository.

```bash
git clone --branch main --single-branch git@github.com:OWNER/REPO.git /srv/beautyos
cd /srv/beautyos
git rev-parse HEAD
node --version
pnpm --version
docker info --format '{{.ServerVersion}}'
docker compose version
docker buildx version
pnpm install --prod --frozen-lockfile --ignore-scripts --filter beautyos-server
```

- Permit inbound TCP 80 and 443 to Caddy. Restrict the configured SSH port to the authorized management and deployment paths. Confirm the hosted runner can reach that port through both the host and upstream firewalls. Check [Docker's firewall guidance](https://docs.docker.com/engine/network/packet-filtering-firewalls/). Keep PostgreSQL, the Docker socket and API port 4810 private.
- Create wildcard DNS for the new base domain. For example, `*.stage.beautyos.example.com` points to the staging VPS. Only publish IPv6 when routing works. The wildcard covers `admin`, `api` and new salon slugs. Use a separate SSH hostname with a verified host key.
- Obtain a wildcard TLS certificate via [DNS-01](https://letsencrypt.org/docs/challenge-types/). Configure renewal to refresh the two files in step 4 and reload Caddy. Leave existing hostnames unchanged.

**Pass when** the checkout SHA matches the reviewed revision and the admin, API and a sample shop name all resolve to the intended host.

## 4. Configure the host and check the files

Use a fresh server directory. If you see an existing `.env`, `.local/current` or existing data volumes, establish whether this is an existing installation before running first setup.

```bash
cd /srv/beautyos
umask 077
cp -n .env.example .env
chmod 600 .env
node tools/keys.mjs
chmod 700 .local/keys .local/certs
```

Edit `.env` using the table. Replace every example value with your own. Both Compose and Bash read this file. Use plain unquoted assignments, one per line. The check rejects duplicate names, whitespace in values and shell expressions.

| Setting | Staging | Production in step 10 |
|---|---|---|
| `BOS_ENV` | `staging` | `production` |
| `BOS_DOMAIN` | `stage.beautyos.example.com` | A separate approved base domain |
| `COMPOSE_PROJECT_NAME` | `beautyos_stage` | `beautyos_prod` |
| `BOS_REPOSITORY`, `BOS_REPOSITORY_ID` | Exact name and numeric ID from step 2 | Same new repository |
| `BOS_IMAGE`, `RELEASE_SHA` | `beautyos-server:local` and `local` for bootstrap | Same starting values on the separate host |
| `BEAUTYOS_RELEASE_BRANCH`, `BEAUTYOS_AUTO_DEPLOY` | `main` and `off` | `main` and `off` |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_FROM` | Test mail sink supporting implicit TLS on port 465 | Approved live sender on port 465 |
| `CANARY_SHOP_ID`, `MIGRATION_BATCH_SIZE` | Initially blank and `1` | Pick an active production ID after enrollment, keep batch size at `1` |
| `POSTGRES_IMAGE`, `CADDY_IMAGE` | Test reviewed PostgreSQL 18 and Caddy 2 images | Pin the tested images by digest |
| `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE` | Separate off-site test repository and secret file | Separate production backup destination and secret file |

Place the SMTP password alone in `.local/keys/smtp`. Put the full TLS chain and its matching private key in `.local/certs/fullchain.pem` and `.local/certs/privkey.pem`. Keep key directories private. Never paste secrets into Git, chat, command arguments or CI logs. Preserve the generated server keys and encrypted vault in separate recovery storage.

```bash
pnpm deploy:check staging bootstrap
docker compose --env-file .env -f infra/compose.yaml config --quiet
```

**Pass when** the file check prints `PASS` and Compose validates. This read-only check inspects files, certificate dates, wildcard coverage, key matching and deployment state. It cannot verify DNS, certificate trust, SMTP delivery, Docker health or GitHub credentials.

## 5. Start the first installation once

On staging, run the following inside a private administrator terminal. On production substitute `production` for `staging` in the build argument. The web build embeds the environment.

```bash
cd /srv/beautyos
docker build -f infra/Dockerfile --build-arg BOS_ENV=staging -t beautyos-server:local .
bash infra/start.sh
```

Save the printed one-use operator token privately. It expires in ten minutes. Define this Bash helper again in each new session to use the current image for maintenance.

```bash
cd /srv/beautyos
dc() {
  local image
  image=$(cat .local/current) || return 1
  BOS_IMAGE="$image" docker compose --env-file .env -f infra/compose.yaml "$@"
}
dc ps
BASE=$(sed -n 's/^BOS_DOMAIN=//p' .env)
curl -fsS "https://api.$BASE/api/ready"
curl -fsS -o /dev/null "https://admin.$BASE/"
curl -sS -o /dev/null -w '%{http_code}\n' "https://unknown-shop-probe.$BASE/api/shop-config"
```

**Pass when** PostgreSQL, worker and blue are healthy, Caddy is running, the admin page loads, readiness returns `ok: true` with matching nonempty `sha` and `worker`, and the unregistered hostname returns 404. Green is idle until a release. If the token expires, issue another with `dc run --rm --no-deps maintenance node tools/manage.mjs operator`. Avoid repeating bootstrap.

## 6. Enroll two staging salons

1. Open `https://admin.<BOS_DOMAIN>`. Select **Use operator token**, enter the server-issued token and sign in. In **Shops → Set up operator login**, enter and confirm the new credentials, then choose **Create login**. Sign in again with the operator email and password. For recovery, issue a fresh token and select **Reset operator login**. Saving replaces the server’s one operator login and ends existing sessions.
2. Choose **Shops → Add shop → Create new on this server**. Use Flash Studio, slug `flash`, and a test inbox. Choose **Review setup → Confirm and queue**.
3. Refresh **Setup queue** until the request completes. Open **View shop**, check the QR and verify that the test inbox received one welcome link. Set a password, sign in and enroll the owner authenticator.
4. Repeat for Neshe Beauty with slug `neshe`. Use only synthetic records. Before a sample sale, confirm that one shop's session cannot open the other's files or calendar.
5. Run the following on the staging VPS using the helper from step 5.

```bash
dc run --rm --no-deps maintenance node tools/manage.mjs status
```

**Pass when** both hosts are active and their `dbname` values differ. Copy the first shop's immutable `id` into `CANARY_SHOP_ID` in the staging server's `.env`. Use the shop ID beginning with `shop_`. The installation ID and activation code serve different purposes.

## 7. Set up backups before automatic changes

Use a separate, access-controlled off-site Restic repository per environment. The provided backup script applies retention and pruning, so choose a dedicated destination. Initialize a new empty destination once following the [Restic setup instructions](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html). Keep the repository password and storage credentials outside the checkout.

1. Set both `RESTIC_*` values from step 4 and configure credentials for the administrator or scheduled service.
2. Run `bash infra/backup.sh` from `/srv/beautyos`. Verify the new off-site snapshot. Preserve the environment keys and runtime vault independently.
3. Follow the [quarantined restore drill](operations.md#restore-and-disaster-recovery) on an isolated host. Verify invoice numbers, totals, receipt bytes, session invalidation and a second unaffected salon.
4. Schedule the [backup job and alerts](operations.md#backups). Check that the job runs under the intended user and receives its credentials.

**Pass when** an actual restore has been verified and the failure notification has been tested. The local `pnpm test:restore` exercise uses synthetic databases and cannot verify off-site access.

## 8. Connect GitHub Actions to staging

In **Settings → Environments**, create `staging` and `production`. Limit deployments to protected `main`. Use separate keys per server. Configure production protections before enabling its gate. See the [full variables and secrets table](deployment.md#new-github-repository).

| Variable | Staging | Production |
|---|---|---|
| `DEPLOY_HOST` | `ssh-stage.beautyos.bytelooptechnologies.com` | Configured production hostname |
| `DEPLOY_PORT` | `22022` | Configurable, defaults to `22` |

Enter only the hostname in `DEPLOY_HOST`. Set `DEPLOY_PORT` to the reachable SSH port as a decimal integer from 1 to 65535. An unset or empty value selects port 22. Each job reads its own GitHub environment. The VPS `pnpm deploy:check` command only checks local server files.

Set two **environment secrets** per server. Use a dedicated noninteractive private key for `DEPLOY_KEY`. For `DEPLOY_HOST_KEYS`, obtain the server's public host key from the trusted server console and verify it independently. Use the [OpenSSH known_hosts format](https://man.openbsd.org/sshd.8#SSH_KNOWN_HOSTS_FILE_FORMAT). Replace `PUBLIC_HOST_KEY` with the verified public key data and use the actual host key algorithm.

Staging on port 22022 uses a bracketed hostname followed by the port.

```text
[ssh-stage.beautyos.bytelooptechnologies.com]:22022 ssh-ed25519 PUBLIC_HOST_KEY
```

For port 22 use the bare hostname, replacing the example with the production hostname.

```text
ssh-prod.example.com ssh-ed25519 PUBLIC_HOST_KEY
```

When changing a port, update the corresponding host entry in the same environment. Keep strict host verification enabled. Never trust an unverified network scan.

On each host, the sender expects the SSH account `beautyos-release`. A server administrator must install a forced command for its public key. The following is one setup for a root-owned checkout. Use your administrator session, keep it open while testing and use the full absolute paths shown.

1. Create a dedicated account with key-only access. Leave it out of the Docker and administrator groups. Install the reviewed receiver with `sudo install -o root -g root -m 0755 /srv/beautyos/infra/deploy.sh /usr/local/sbin/beautyos-receive`. Keep `/srv/beautyos`, its dependencies, `.env` and host scripts writable only by administrators.
2. With `sudo visudo -f /etc/sudoers.d/beautyos-release`, allow only this [argument-free command](https://manpages.ubuntu.com/manpages/noble/man5/sudoers.5.html). Validate with `sudo visudo -c`.

```text
beautyos-release ALL=(root) NOPASSWD: /usr/local/sbin/beautyos-receive ""
```

3. Install this [restricted entry](https://man.openbsd.org/sshd.8) in the account's administrator-managed authorized keys file, replacing the example public key. Ensure it is the only authorized key for this identity.

```text
restrict,command="/usr/bin/sudo -n /usr/local/sbin/beautyos-receive" ssh-ed25519 REPLACE_WITH_PUBLIC_KEY
```

4. Give the receiver's execution user read access to the [private GHCR package](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry). Use a read-only credential via `docker login ghcr.io --username USER --password-stdin` with input from the host's secret manager. Verify Node 24 and Docker are available in the receiver's PATH. Keep the clock synchronized for [GitHub identity verification](https://docs.github.com/en/actions/reference/security/oidc).
5. Verify that PostgreSQL credentials, SMTP secrets and recovery keys exist only on the server or in recovery storage. Repository automation needs no per-salon credentials.

## 9. Prove one staging push

Change `BEAUTYOS_AUTO_DEPLOY` in this order. Changing a switch alone does not deploy a commit.

| Phase | Staging VPS | Production VPS | GitHub repository |
|---|---|---|---|
| Initial setup | `off` | `off` or absent | `off` |
| Staging only | `staging` | `off` or absent | `staging` |
| Both environments | `enabled` | `enabled` | `enabled` |

1. Set the staging server switch to `staging`, then run `pnpm deploy:check staging release`. After it passes, set the repository switch to `staging`.
2. Run **Actions → BeautyLedger checks and rollout → Run workflow → main → preview**. This builds an image and records a report. The salon databases remain unchanged. Check active shops, pending migrations, canary and any blocked targets.
3. Record the two current versions. Merge a reviewed, compatible change into the new `main`. For migration acceptance use a real additive change or an isolated test repository. Keep invented test migrations out of production history.
4. Open the **push** run, record its URL and commit, then check **Database migrations** and **Releases**. Compare `cat .local/verified` with the push SHA and image digest. Repeat the readiness and status commands from steps 5 and 6.
5. Add Orchid Salon through the operator panel after the first successful release. Verify it starts at the current version. Check the next additive migration reaches all three active databases without changing the workflow.

For direct verification, take each active database name from the maintenance status command. The following read-only query runs in the PostgreSQL container on the server.

```bash
dc exec -T postgres psql -X -U postgres -d 'REPLACE_WITH_DBNAME' -v ON_ERROR_STOP=1 \
  -c 'SELECT current_database(), version, commit_sha, applied_at FROM public.migration_history ORDER BY version DESC LIMIT 3'
```

**Pass when** the canary ran first, every active shop reached the target once, skipped shops have a reason, and the API and worker report the verified SHA. Confirm sign-in and the browser flow. A manual preview alone does not prove automatic deployment.

## 10. Enable production and mobile separately

On the **separate production VPS**, repeat steps 3–4 with fresh secrets, the production domain, independent volumes and live SMTP. Replace the staging checks and build in steps 4–5 with the commands below. Continue with the health checks in step 5, then steps 7 and 8. Keep test salons and test payments out of production.

```bash
cd /srv/beautyos
pnpm deploy:check production bootstrap
docker compose --env-file .env -f infra/compose.yaml config --quiet
docker build -f infra/Dockerfile --build-arg BOS_ENV=production -t beautyos-server:local .
bash infra/start.sh
```

- Complete the [cutover checklist](operations.md#cutover-and-rollback) for any existing salon. Drain pending mobile work and reconcile balances before switching traffic. Add approved new salons through the same operator flow.
- Set both VPS switches to `enabled`. Check `pnpm deploy:check staging release` on staging and `pnpm deploy:check production release` on production. Set the repository switch to `enabled` last. Run a preview. On the next trusted push, staging must pass before the production job can proceed. Compare the Git SHA on both hosts. Environment-specific image digests may differ.
- Keep `BEAUTYOS_MOBILE` and `BEAUTYOS_ANDROID` off until the new Expo project, channels, signing identities and device tests pass. The [mobile instructions](deployment.md#mobile) separate compatible updates, native builds and Android development tags. A queued build does not confirm installation.

## Routine changes

**Application or schema change** — Open a PR in the new repository, pass checks and merge to `main`. Observe staging, then production if enabled. Use the [migration rules](deployment.md#release-control) for new SQL. Review host-side changes to the receiver, Compose, proxy and tools separately. The workflow deploys images and leaves the VPS checkout under administrator control.

**New salon** — Use **Shops → Add shop** and verify invitation delivery and the new database in step 6. The release coordinator discovers it automatically.

**After a failure** — Pause subsequent pushes by setting the repository switch to `off`. This does not cancel an in-flight operation. Check the run log and inspect the affected host using the step 5 helper.

```bash
dc ps
cat .local/edge/active.caddy
cat .local/current
dc logs --tail 60 worker
dc run --rm --no-deps maintenance node tools/manage.mjs status
```

| Failure | Next action |
|---|---|
| SSH connection refused during image preparation or deployment | Confirm the environment's `DEPLOY_HOST` and `DEPLOY_PORT` match the SSH listener and allowed firewall port. On pushes, image preparation asks the server for its last verified release. |
| Missing host entry or host key verification failed | Stop and verify the host key through the server console. Check the hostname and port format in `DEPLOY_HOST_KEYS` before retrying. |
| Wrong host, TLS error or 404 | Verify wildcard DNS, certificate chain and shop status. Confirm the host belongs to this environment. |
| Invitation pending | Check the worker, TLS welcome page, SMTP configuration and test inbox. Retry the existing job after correcting the cause. |
| Migration stopped | Compare actual database history with the report. Correct credentials, binding or reviewed SQL. Leave applied history intact. |
| Expected one running worker or empty container ID | Follow [worker recovery](#worker-recovery) before retrying the release. |
| Candidate health check failed | Check whether the previous slot and worker recovered. Verify the live SHA and read-only routes. Stop if the report says rollback required. |
| Interrupted release | Restore only the intended gates, preview again and use **retry** or **resume** for the same desired SHA. If main has advanced, review the successor before releasing. |

Do not rerun `infra/start.sh` to repair a release, delete volumes or force a database rollback. An application rollback can leave compatible schema additions in place. See [operations and recovery](operations.md) and [outstanding validation](implementation-status.md).

### Worker recovery

On the affected VPS, pause automatic deployments, wait for any running release to finish, and use the administrator terminal in `/srv/beautyos`. Check the Compose project, active slot and last verified revision. Inspect stopped containers too.

```bash
dc(){ docker compose --env-file .env -f infra/compose.yaml "$@"; }
dc ps -a worker blue green
cat .local/edge/active.caddy .local/current .local/verified
```

If the stopped worker and active API both use the verified image, run `dc start worker`. Wait for its health check and run `dc exec -T worker node tools/health.mjs worker`. If the worker is absent, confirm the project and active image, then recreate only the worker with `BOS_IMAGE` set to the verified image from `.local/current` and `RELEASE_SHA` set to the first field of `.local/verified`. Stop if the records disagree. Confirm the API and worker SHAs match at `/api/ready`.

Review the [salon](deployment.md#shop-settings-and-sms) and [control](deployment.md#website-api) upgrades against the intended maintenance image, with a recent backup and a verified restore. Preview lists the salon upgrades. Check the control database history independently. Start with the canary and verify each installation before continuing.

Install the reviewed [receiver](#8-connect-github-actions-to-staging) on the host before the next release. It restores the previous worker if the deployment exits during a stop, migration, slot change or smoke test. A failure before switching leaves the existing proxy route alone. If the log says `Previous application recovery required`, inspect both the active slot and worker before retrying. A host crash or forced kill can still require manual recovery.
