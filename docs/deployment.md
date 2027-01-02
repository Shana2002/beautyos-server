# Ubuntu deployment and releases

Follow the [step-by-step deployment guide](deployment-steps.md) for the first installation and the first automatic release. This reference covers the settings, server permissions and rollout rules.

## First installation

Use separate Ubuntu 24.04 LTS VPS instances for staging and production. Start with x86-64, 2 vCPU, 4 GB RAM and a monitored SSD. This is a starting profile only. Load test projected concurrent checkouts, reports and backup I/O before launch. PostgreSQL and application storage on one host share a failure domain.

1. Install Docker Engine with Compose, Git, Node 24, pnpm 10.34.9, restic, OpenSSH and curl. Use a dedicated OS administrator. Allow HTTPS and HTTP to Caddy. Allow SSH only from the approved management path. Keep the Docker socket, database, mail credentials and maintenance containers private. Docker publishes ports independently of some firewall front ends. Check both host and upstream filtering.
2. Put the **new** reviewed checkout under /srv/beautyos. Do not use a working copy with deployment write access from CI. Run `cp .env.example .env` and `node tools/keys.mjs`. Set BOS_DOMAIN to a new delegated test domain such as stage.beautyos.example.com, BOS_ENV to staging and COMPOSE_PROJECT_NAME to beautyos_stage. Supply BOS_REPOSITORY=owner/new-repository and the numeric BOS_REPOSITORY_ID from the new repository settings or gh api repos/owner/new-repository --jq .id. Use simple shell-safe values because the receiver also sources .env. Set its permissions to 0600. The keys directory must remain mode 0700. The bootstrap script grants container read access to mounted files inside this private directory. Back up the keys and encrypted vault separately, outside the server.
3. Create wildcard A/AAAA records only for new approved staging hosts. Obtain a wildcard certificate via DNS-01 using the DNS provider's restricted certificate automation. Mount fullchain.pem and privkey.pem in .local/certs. Configure renewal and a Caddy reload hook. Check admin, api and a synthetic salon before sending invitations. Unknown shop hosts are rejected by the API. Do not point an existing production domain at this installation.
4. Set SMTP_HOST, SMTP_USER and SMTP_FROM. Place the implicit TLS port 465 SMTP password in .local/keys/smtp. Staging must use a test-only mail sink. Production SMTP has not been exercised. Delivery uses a durable outbox, deterministic Message-ID and retries. A lost SMTP acknowledgement can still deliver a duplicate.
5. Build and start the reviewed application on the server. Set POSTGRES_IMAGE and CADDY_IMAGE to reviewed digest references for live use. The example tags serve local validation. Use the environment-specific GHCR image digest after first publication.

```sh
cd /srv/beautyos
pnpm install --prod --frozen-lockfile --ignore-scripts --filter beautyos-server
pnpm deploy:check staging bootstrap
docker compose --env-file .env -f infra/compose.yaml config --quiet
docker build -f infra/Dockerfile --build-arg BOS_ENV=staging -t beautyos-server:local .
bash infra/start.sh
docker compose --env-file .env -f infra/compose.yaml ps
```

Store the one-time operator token privately. To issue another, run `docker compose --env-file .env -f infra/compose.yaml run --rm maintenance node tools/manage.mjs operator`. Administrator and operator access are separate. Bootstrap the new instance once. On subsequent restarts preserve the active blue or green selection and image digest. Avoid Compose down with volume removal.

Choose **Use operator token** on the admin host, sign in and open **Shops → Set up operator login**. The email and password work across this server’s operator panel. A fresh token also authorizes **Reset operator login**, so keep maintenance access restricted. Existing deployments receive two nullable control database columns through the normal migration step. Salon databases are unchanged.

## New GitHub repository

Create an empty private repository. Check the new local repository has no remote before adding the newly approved remote. Protect main with reviews, required checks, disallowed force pushes and CODEOWNERS for workflows, database files, Dockerfile and maintenance code. Restrict deployment environments and Android tag creation. Authorize only trusted maintainers to set environment secrets. GitHub-hosted runners perform the checks. Pull requests receive no deployment credentials.

| Scope | Name | Value |
|---|---|---|
| Repository variable | BEAUTYOS_REPOSITORY | Exact owner/repository for the new application |
| Repository variable | BEAUTYOS_RELEASE_BRANCH | main, the only trusted branch accepted by the receiver |
| Repository variable | BEAUTYOS_AUTO_DEPLOY | off, staging or enabled |
| Repository variables | BEAUTYOS_MOBILE, BEAUTYOS_ANDROID | Keep off until the corresponding new project and signing material are ready. Set enabled separately |
| Environments staging and production | DEPLOY_HOST variable | SSH hostname only, without a port or username |
| Environments staging and production | DEPLOY_PORT variable | Decimal SSH port from 1 to 65535. Unset or empty defaults to 22 |
| Each server environment secret | DEPLOY_HOST_KEYS | Complete verified OpenSSH known_hosts entry, obtained independently |
| Each server environment secret | DEPLOY_KEY | Dedicated private SSH key for that environment only |
| Each protected release job | GITHUB_TOKEN | Ephemeral contents read, packages write and id-token write. Grant the VPS separate read-only access to the private package |
| mobile-production secrets | EXPO_TOKEN | Scoped account for the new Expo project |
| mobile-production variables | EAS_PROJECT_ID, IOS_BUNDLE_ID, API_ORIGIN, MOBILE_VERIFIED_SHA | New EAS project, distinct iOS ID, HTTPS API and last accepted mobile commit |
| android-development secrets | KEYSTORE_B64, KS_PASS, KEY_PASS, KEY_ALIAS | New Android signing store and credentials |
| android-development variables | API_ORIGIN, ANDROID_SIGNER_SHA256 | Staging HTTPS API and new certificate digest in lowercase hex |
| Server .env only | BOS_REPOSITORY, BOS_REPOSITORY_ID, BEAUTYOS_AUTO_DEPLOY, CANARY_SHOP_ID | Exact repository, independent allow switch, immutable active salon ID. Without a canary the earliest active shop goes first |
| Server .env only | MIGRATION_BATCH_SIZE | Keep at 1. The coordinator currently runs serially |
| Server backup unit | RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE | Off-site repository and separately stored restic secret |

Set the two variables in each GitHub environment. Keep them out of the server `.env` and avoid repository-wide overrides.

| Variable | Staging | Production |
|---|---|---|
| `DEPLOY_HOST` | `ssh-stage.beautyos.bytelooptechnologies.com` | Configured production hostname |
| `DEPLOY_PORT` | `22022` | Configurable, defaults to `22` |

Use a verified `[hostname]:port` entry in `DEPLOY_HOST_KEYS` for a custom port and a bare hostname for port 22. See [step 8](deployment-steps.md#8-connect-github-actions-to-staging) for complete examples. The sender checks the port and looks up the entry locally with [ssh-keygen -F](https://man.openbsd.org/ssh-keygen.1#F) before requesting a GitHub identity token. OpenSSH verifies the server key on connection. The same settings cover the base lookup during image preparation, preview, apply, retry, resume and status. Mobile status reporting uses the production environment.

Install an administrator-owned copy of infra/deploy.sh as the forced command. Give the SSH key no shell, forwarding, PTY, agent or arbitrary sudo. Configure a root-owned service wrapper if Docker privileges are required. Treat Docker access as administrative. An example authorized_keys prefix is `restrict,command="/usr/local/sbin/beautyos-receive"`. Keep the receiver, infra/switch.sh and tools/proof.mjs at compatible versions. The receiver reads a short-lived GitHub OIDC token and a validated request on stdin. Keep the host clock synchronized. The host needs outbound HTTPS to the GitHub signing keys and GHCR. The server verifies the token with the local jose package. Keep the reviewed host scripts, .env and Compose files outside the deployment identity's write permissions. Prepare read-only GHCR authentication on each host. Update host infrastructure separately after reviewing changes.

## Release control

Set the repository and staging server to staging to allow staging only. Keep production off. With both server gates and the repository set to enabled, a successful main push stages the same commit first and then proceeds through the production environment. Configure required reviewers on production when desired. A manual run defaults to preview. Preview records the report without executing migration files against salons. Retry and resume require the matching desired SHA. No per-shop secret or target file is involved.

The sender pins the SSH host key. The receiver uses [GitHub OIDC claims](https://docs.github.com/en/actions/reference/security/oidc) to check issuer, repository name and numeric ID, main, workflow file and SHA, environment, runner, event, run number and ID, commit and an audience containing the action and image digest. It checks the OCI metadata after pulling by digest. Docker also publishes build provenance. Independent verification of the build attestation is open.

On pushes the receiver reports the previous verified SHA and image digest. infra/image.sh compares the complete current server and web inputs with that SHA. When unchanged, the database image reuses the target's verified runtime, replaces only the SQL tree and stamps the new revision. Missing history falls back to a full build. The common slot still restarts so new shops use the current schema. A test-only repair push compares against the last successful deployment. The receiver records a new base only after external smoke checks. The worker stops before schema changes. A database fault stops application rollout. A failed health gate attempts to restore the previous worker and web/API slot. Migrations remain forward-applied. A multi-database rollout has no global rollback.

For new SQL files use db/salon/migrations/YYYYMMDDHHMMSS_description.sql or the separate control directory. Keep old files immutable. Avoid client-selected SQL, transaction management, long locks and rewrites. Use nullable additions first and preserve support for older clients. The unattended subset accepts a single simple column or table addition. For pending compatible changes, the coordinator builds a temporary bos_verify database from the full manifest with isolated non-login roles before the canary. It checks existing fingerprints on every target. Never grant the public API those privileges. A server crash may leave a temporary database. Verify its owner and release history before cleaning it up. Destructive, nontransactional and other unrecognized operations stop for offline review. No UI bypass exists. Record the checksum, affected installation IDs, tested client versions, backup manifest and verified restore in the change review. A reviewed execution mechanism for higher-risk DDL remains open. Never rewrite a checksum to accept drift.

### Bill corrections

New salons install `20261230000001_bill_corrections.sql` during setup. This migration adds a private request table, extends the receipt response and adds two operations. Older clients can ignore the extra receipt field. New clients hide the request form when the field is missing.

Existing installations require offline review because the migration changes functions and grants. Use the privileged maintenance environment for the intended revision. Check the environment, release SHA, recent backup and restore rehearsal, then run `pnpm db:migrations:preview`. Match the review checksum against the reviewed SQL with LF line endings. Confirm each installation ID against the registry. It is the suffix of the physical database name after `bos_s_`.

After approval, start with the canary. Run the following once per reviewed installation, substituting the installation ID and SHA-256 checksum.

```sh
node tools/manage.mjs apply-bill-corrections <installation-id> <reviewed-checksum>
```

This command accepts only the billing migration on the business baseline, verifies the installation and schema, tests a clean install, records the reviewed checksum and checks the result. Repeating it on the same version is safe. Review suspended salons before reactivation. Run preview again, confirm the migration is current and continue the normal release. The API and owner portal must support the new operations before staff use the new app.

### Shop settings and SMS

New salons install `20261231000001_shop_settings_sms.sql` automatically. Existing installations must first have bill corrections. Follow the same backup, restore rehearsal, preview and checksum review above. Run the following command in the maintenance environment for each reviewed installation.

```sh
node tools/manage.mjs apply-shop-settings <installation-id> <reviewed-checksum>
```

Run preview again to verify the version. The normal release applies the additive control database migration for the pending SMS filter. Publish the matching API, worker, admin web build and staff app update. Older staff clients can continue to count cash. Staff deposit controls require the updated client.

Before updating Compose on an existing host, run `node tools/keys.mjs` to create any missing secret files, including the empty `.local/keys/sms`. Preserve the existing keys. Keep the keys directory restricted to its owner and use `chmod 444 .local/keys/sms` so the worker can read its mounted secret. Leave `SMS_GATEWAY_URL` empty until a compatible provider is configured. Follow the [SMS operator guide](operations.md#sms-sender-review-and-delivery) and run the host checks before enabling delivery.

### Website API

New control databases and local development install `20270102000001_website.sql` and `20270102000002_affiliates.sql` from `db/control/migrations` during bootstrap. For an existing hosted control database, review each pending file, verify a recent backup and use the maintenance image for the target revision **before switching the API and worker**, even if public signup will stay off. Only the control database changes. Run the commands for pending migrations in order with the SHA-256 of each approved file with LF line endings. Skip the website command if that version is already installed.

```sh
node tools/manage.mjs apply-website <website-checksum>
node tools/manage.mjs apply-affiliates <affiliates-checksum>
```

The command verifies the filename, checksum and migration history. It can be repeated at the same version. Normal releases stop if the migration is still pending.

1. Keep `BOS_WEBSITE_HOST` empty while the website is offline. To enable it, choose the actual hostname, for example `beautyledger.app` in production. Use a different hostname for staging. Within the salon wildcard only `www` is reserved for this purpose.
2. Set `BOS_CONTACT_EMAIL` and `BOS_AFFILIATE_EMAIL` to the team inboxes and verify the existing SMTP configuration. The worker stores enquiries before notifying the team and retries delivery failures. Missing inboxes leave notifications queued. Run the environment's deployment check.
3. Provision TLS on the public website host. The existing subdomain wildcard does not serve the apex. Configure the website reverse proxy to forward only the [eleven website routes](beautyledger-website.md#public-api-contract) to the active Fastify service on its private network. Preserve Host, Origin, cookies and Set-Cookie. Keep the public site and salon portals on separate origins. Do not proxy the rest of `/api` or expose port 4810 directly.
4. Limit traffic at the edge by client IP. The existing API limit of 15 POST requests per minute per peer and path may be shared behind a proxy. A single owner email may register three salons per hour. `BOS_SIGNUP_DAILY_LIMIT` caps new website registrations across the server in a rolling 24-hour period. The default is 20. Set it to 0 to pause new registrations while retaining status and enquiry routes. Each accepted signup queues an isolated database. Monitor disk space and setup queue depth.
5. Test staging with fictional contacts, the demo terms version and approved test mailboxes. Confirm the pricing response, an isolated status session, one invitation, the operator's subscription record and a verified owner login. Verify a request to `/api/operator` on the public site cannot reach the operator portal. Provide `/contact` for expired subscriptions and `/affiliate/dashboard` for single-use email links. Test the affiliate approval, attribution and payout steps in the build brief. Keep the website host identical on the API and worker.

### Operator payment and affiliate controls

These actions use the existing authenticated operator host. Keep them off the marketing site. No command transfers money. Review the reference, recipient and amount before confirming an entry. Refunds, reversals and automatic billing require a separate workflow.

| Private request | Result |
| --- | --- |
| `GET /api/operator` | Read `affiliates.program`, `affiliates.applications` and `affiliates.commissions`. Each shop subscription includes the referral code when present, confirmed payment count and paid-through timestamp. |
| `POST /api/operator` with `{"affiliateReview":{"application":"<application UUID>","decision":"approved"}}` | In **Affiliates**, choose approved or declined. Approval assigns a referral code and queues the first sign-in email. Only one approval per email is allowed. |
| `POST /api/operator` with `{"subscriptionPayment":{"shopId":"<shop>","reference":"receipt-001","cycle":1,"amountCents":400000}}` | In **Shops > Subscription**, confirm a full external receipt after owner verification. The next cycle equals the current payment count plus one. Match the subscription's stored price and exclude SMS. Identical retries return the original result. A conflicting reference or cycle returns 409. |
| `POST /api/operator` with `{"affiliatePayout":{"paymentId":"<payment UUID>","reference":"transfer-001"}}` | In **Affiliates > Commission history**, record an already completed external payout once per commission. A batch transfer can cover multiple commissions. |

The paid period starts at the latest of confirmation time, trial end or the previous paid period's end. It extends access by one calendar month or year in Sri Lanka time. A confirmed payment immediately earns commission on a referred subscription. Existing registrations retain their agreed prices. The 7-day trial and demo checkout remain available for new registrations.

### First hosted acceptance

Use two designated synthetic staging shops. Record the current versions and financial totals. Review a small additive migration on a new staging-only branch of the test environment, merge to protected main and capture the **push** run URL and SHA. Observe canary order and check the actual public.migration_history of both databases, API readiness, roster access, calendar notifications and private-file isolation. Review every other active database read-only. Add Orchid through the operator and confirm it starts current. Repeat with another additive change and confirm all three advance once. Keep test DDL out of the production branch. Only the disposable test harness may post synthetic invoices automatically. No hosted run URL or hosted before/after results exist yet.

### Mobile

Build preview and production with apps/staff/eas.json and a newly authorized Expo project. The new package IDs and channels are separate. After a successful production rollout a protected job reports the Android and iOS outcome back to the same release. Queued builds have no publication claim. A successful Expo update advances the mobile cursor. The workflow still uses the operator-accepted MOBILE_VERIFIED_SHA as the compatibility base. Installation stays unknown. Production environment reviewers may also see the reporting job. The tag workflow alone enables the Android development installer on staging. Its APK and manifest must be reachable by devices without embedded credentials. A private repository needs a separately authorized distribution arrangement before using this feature. The store build blocks the sideload permission. Expo runtime fingerprint compatibility protects delivery. Update MOBILE_VERIFIED_SHA only after accepting a build or publication. An Android development tag requires both version fields to increase, matching release notes and a protected v* tag. The device verifies size and hash before asking Android to install. Publication is distinct from device installation. iOS distribution and store submission require authorized signing and release. An in-place upgrade of the legacy application requires separate written approval, its original signing chain and an offline queue migration rehearsal. The default flow installs alongside it.

### Rehearsal

`bash infra/rehearse.sh` checks a synthetic receiver request. Set BOS_DISPOSABLE=yes only in a clean isolated checkout to additionally build the Compose stack, check the blue slot, switch Caddy to green, fail an incorrect-SHA readiness probe, return to blue and check its HTTPS revision through a temporary loopback-only port. Use a current Compose installation supporting the !override tag and install OpenSSL for the temporary test certificate. It creates a temporary Compose project and removes only those disposable volumes. It does not exercise public TLS, a real GitHub push or the full live proxy rollback. Never run this script from a VPS serving customers.
