# Operators and recovery

## Shops

Select Shops → Add shop → Create new on this server. Check the generated hostname, placement and email before confirming. The worker persists the reservation and records role, database, schema, storage, welcome and invitation outcomes. An onboarding request ID is stable across retries. Inspect Setup queue after interruption. Cancel only untouched requests. Reconcile existing resources before retrying. An unexpected owner or nonempty target requires investigation. Do not drop an unknown database.

Use the operator's active-shop QR only to select the salon. Rotate the code when a device is lost. Revoke sessions if credentials may be exposed. Suspension stops new authorized requests and invalidates sessions, including refresh credentials. Reactivation checks the schema before opening the shop. Users should keep drafts and offline queue entries for reconciliation.

### Customize a salon

1. In **Shops**, check the salon name and address, then choose **Edit branding**.
2. Select **Upload logo** or **Replace logo**. Choose a PNG, JPEG or WebP up to 5 MB. Use artwork approved for public display. The browser scales the longest side to at most 512 pixels and keeps the proportions and transparency.
3. Check the logo against the white preview, review the name, accent color and receipt footer, then choose **Save branding**. **Cancel** discards the draft. Choose **Use default** and save to restore BeautyLedger.
4. Reload the salon website or reconnect the staff app. The logo appears at sign-in, in web navigation, on staff profiles and tablets, and on bill and receipt screens. The installed app icon stays the same.

**Use a server file** accepts an approved PNG, JPEG (`.jpg`) or WebP from the salon’s installation directory in the branding volume. Use letters, digits, hyphens and underscores in the basename. Reserve names of the form `logo-<64 hex digits>.png` for uploads. Strip metadata before placing files there. Manually installed files are public while the shop is active.

For an existing deployment, apply the updated Compose configuration so both API services can write to `/data/branding`. Check that the container user (UID 1000) can write to any existing salon directory. Replacing or resetting a logo stops serving the old upload. The file stays in the branding volume and encrypted backups.

### SMS sender review and delivery

1. In **Shops**, refresh the directory and filter by **Pending SMS applications**. The worker updates this flag on its next pass. Select a salon and choose **Review SMS sender**. Review the details and download the supplied BR certificate and any supporting document. Treat attachments as untrusted, private documents. Submit them through the approved provider's registration process. The 2–3 day estimate does not grant approval.
2. Choose **Request changes** with a reason if details are missing. After receiving provider approval, enter the actual sender ID, confirm the provider approved it and choose **Approve sender ID**. A decision or withdrawal removes the encrypted application from the live database. Encrypted backups and any downloaded copies follow their own retention schedules. Keep runtime keys available for pending applications.
3. The shop administrator must separately switch on SMS. The operator cannot turn it on for the shop. Turning it off cancels queued jobs. Messages already in flight can finish.

Local mode saves each simulated submission under `.local/dev/sms/<installation>/<message-id>.json` and makes no SMS network requests. Use synthetic data. For staging, connect only a test gateway. Configure the deployment's `SMS_GATEWAY_URL` with an HTTPS endpoint without credentials, query or fragment. Store its bearer token only in the worker secret `.local/keys/sms`. Restart the API and worker with the updated Compose configuration. Do not enter provider credentials in the browser.

The worker sends one JSON POST per recipient with `id` (UUID), `to` (international mobile number), `sender`, `kind` and `text`. It sets `Authorization: Bearer <token>` and `Idempotency-Key: <id>`. The gateway must return HTTP 2xx and `{"accepted":true}` for acceptance. Adapt `apps/worker/sms.mjs` or use a compatible gateway if the provider uses a different contract. Acceptance does not confirm handset delivery. Explicit rejection is recorded as failed. Ambiguous responses, timeouts and abandoned attempts become unknown. Reconcile those with the provider before taking any further action. No automatic retry occurs.

Paid receipts contain the original bill number and payment amount. Each paid invoice can be queued once. Marketing uses the saved message and current opt-in audience, once per identical template per Colombo date. Record opt-outs in **Customers**. At dispatch the worker checks the phone still matches, the number is unique and promotional consent still applies. Birthday jobs run once per day between 9 am and 6 pm Colombo time and skip late greetings. Unsent jobs expire after 24 hours. Quarantine restores disable SMS and cancel pending jobs.

### Maintenance commands

The following commands run inside the maintenance service using `docker compose --env-file .env -f infra/compose.yaml run --rm maintenance` as the prefix. Use the running image digest. No URLs, usernames or passwords go into the web form.

- `node tools/manage.mjs status` lists physical databases. `node tools/manage.mjs preview` records readiness. For local development run pnpm shops:status or pnpm db:migrations:preview while pnpm dev is running.
- `node tools/placement.mjs fresh HANDLE SLUG OWNER_EMAIL` stages a newly allocated empty database. For an already installed, detached BeautyLedger target use `node tools/placement.mjs adopt HANDLE SLUG OWNER_EMAIL INSTALLATION`. Adoption requires the correct runtime vault entry, existing owner, installation and roles in this cluster. Use existing or Connect manually with the handle. Review the exact job, then run `node tools/placement.mjs approve HANDLE JOB_UUID` within one day and Retry setup. Never adopt a legacy provider project directly.
- Suspend a salon, then run `node tools/rotate.mjs SHOP_ID` to change the database login, revoke existing connections and verify the new vault reference. The maintenance service normally writes as the same container user as the worker. Verify vault access before reactivating. When running as root use `chown -R 1000:1000 /data/vault` inside maintenance after offline provisioning or rotation. Archive obsolete references securely. Preserve runtime-1 until all vault, authenticator and pending-mail records have been re-encrypted and recovered successfully. Automatic master-key rewrapping is pending.

## Backups

Schedule infra/backup.sh as an administrator with an isolated encrypted restic destination. Check the bootstrap image reference in .local/current before the first automated deployment. Initialize the restic repository once. Keep the restic password, runtime keys, backup key, SMTP recovery data and encrypted runtime vault in independently protected escrow. The server job encrypts individual dumps, role definitions without login hashes and private and branding objects, then exports them off site. Recovery needs the runtime vault for login credentials. Preserve manifest digests separately. Rotate keys on suspected compromise.

Example root cron, with a monitored failure path and an independent alert on missing backups

```cron
15 1 * * * /bin/bash /srv/beautyos/infra/backup.sh >> /var/log/beautyos-backup.log 2>&1 || /usr/local/sbin/notify-backup-failure
```

Configure notify-backup-failure, logrotate and monitoring before enabling this job. Alert at 80 percent disk use and after 26 hours without a verified off-site snapshot. The example restic policy keeps 14 daily, 8 weekly and 12 monthly snapshots. Restrict deletion credentials independently. Local encrypted files need monitored cleanup after off-site integrity and restore checks. The dumps are per-database snapshots and are not a global instant. Freeze writes for a consistent final cutover.

## Restore and disaster recovery

1. Recover the encrypted directory into /data/backups and the required keys via separate channels. Keep worker, SMTP and public access disabled. Verify the manifest against the escrow copy. Preserve the live installation. Restore the roles on an isolated recovery cluster when the original cluster is unavailable.
2. Run `node tools/backup.mjs restore /data/backups/SET INSTALLATION --quarantine`. The tool decrypts into a fresh database with public access revoked, invalidates sessions and pending side effects, verifies attachment digests and leaves the result unregistered. Reconnect only with explicit administrative approval.
3. Verify installation, schema history, sequence positions, receipt numbers, employee mapping, balances, unpaid transfers, credits, deposits, reports, file hashes and an unaffected second shop. Use pnpm test:restore for the synthetic drill. The production restore path must be rehearsed with your own off-site storage. Recheck grants and rotate credentials before returning to service.
4. Quarterly rehearse full recovery on an isolated network, including registry, roles, vault, approved logos, private objects, TLS and DNS. Restore identities before opening any routes. Time the operation and record recovery-point and recovery-time results. A single VPS outage can affect every shop.

## Cutover and rollback

Drain every staff device, inspect pending and attention lists with the owner, save evidence of reconciliations and freeze old writes. Never delete an unresolved local entry to meet a deadline. Take a final snapshot and delta. Import offline in quarantine, compare invoice and receipt numbers, stock, customer counts, cash and bank totals, credits and outstanding payments independently. Obtain owner approval before changing a hostname. Keep the old system read-only. Invite users to new credentials and new MFA. Before the first new write, rollback can restore the prior routing and unfreeze the old system. After new writes, freeze both systems and reconcile every post-cutover operation before choosing the authoritative system. Never run both as writable. For a cluster move, perform the same drain and recovery procedure with reviewed ownership, grant and binding checks on the destination.
