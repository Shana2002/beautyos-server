# BeautyLedger

Self-hosted BeautyLedger for a salon operator, salon owners and staff. The web portal is a single React build. The Expo client serves Android and iOS. Fastify handles access to an isolated PostgreSQL database for each installation. Local development needs no paid service or account.

**Read [implementation status](docs/implementation-status.md) before release.** Hosted deployment, clean registry installation, browser parity and device acceptance are open. The external release switch defaults to off.

**[Deploy BeautyLedger step by step](docs/deployment-steps.md)** walks through the first staging installation, the three-salon check, backups, production and rollback. For an existing deployment, go to [routine changes](docs/deployment-steps.md#routine-changes).

## Website API and subscriptions

The separate marketing website uses [eleven same-origin API endpoints](docs/beautyledger-website.md#public-api-contract). With `pnpm dev`, open [local plans](http://www.localhost:5173/api/plans). Hosted sites require the [website migration and routing configuration](docs/deployment.md#website-api).

In the operator portal, open **Shops**, select a salon and review **Subscription**. The status filter includes plan and trial states. Search accepts the owner's email. Use **Refresh directory** to load new registrations and changes. Operator-created salons keep their current access.

Registration uses demo checkout. New plans cost LKR 4,000 a month or LKR 36,000 a year, excluding SMS. A website trial starts when the first owner signs in and verifies the authenticator code. After 168 hours, business requests return HTTP 402 unless a confirmed payment covers the subscription. The portal still supports sign-in, account recovery and contacting support. Use **Shops > Subscription** to record an externally verified full payment.

Use **Affiliates** to approve applications, invite partners and record external payouts. Each confirmed payment on a referred subscription earns 12.5%, including renewals. That gives LKR 500 monthly or LKR 4,500 annually. See the [affiliate dashboard plan](docs/beautyledger-website.md#affiliate-program-and-dashboard). The server does not collect money or transfer payouts.

## Deployment SSH settings

In GitHub **Settings → Environments**, set these variables separately for `staging` and `production`. Use the hostname alone in `DEPLOY_HOST`.

| Variable | Staging | Production |
|---|---|---|
| `DEPLOY_HOST` | `ssh-stage.beautyos.bytelooptechnologies.com` | Configured production hostname |
| `DEPLOY_PORT` | `22022` | Configurable, defaults to `22` |

An unset or empty port defaults to `22`. For other ports, use `[hostname]:port` in the verified `DEPLOY_HOST_KEYS` secret. See [SSH host key examples](docs/deployment-steps.md#8-connect-github-actions-to-staging) before enabling releases.

## Start locally

Use Node 24, pnpm 10.34.9, Git and PostgreSQL 18 including btree_gist, pg_dump, pg_restore and psql. Use a non-root account. On this prepared Windows workspace, start directly with `pnpm.cmd dev` using the available local dependencies. A fresh installation needs registry access. Set PG_BIN to the binaries directory when they are outside PATH. The Windows fallback is C:/Program Files/PostgreSQL/18/bin. In this workspace the separate local copy under .local/pg18/bin also works.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

1. Open [Operator sign in](http://admin.localhost:5173). Follow [Operator login](#operator-login) to create the server’s email and password login. Before setup, **Open local demo** manages the local fixtures without access to login settings.
2. Open the owner invitation from `.local/dev/inbox` in an email reader. Check the salon name and choose **Set up my account**. You can also copy the full welcome URL, including the fragment after `#`, from the plain-text part. Each invitation works once and expires one hour after issue. Set a unique password of at least 8 characters with at least 6 distinct characters, sign in and enroll a TOTP authenticator. The two initial shops are [Flash Studio](http://flash.localhost:5173) and [Neshe Beauty](http://neshe.localhost:5173). Both reserve owner@example.test independently. Never forward an invitation.
3. In Shops choose Add shop. Enter Orchid Salon and an owner email. Check the slug and select Create new on this server. Review, Confirm and queue, then refresh Setup queue. View shop shows the code and QR. Each new database starts with an owner reservation and reference settings only. Check physical names with `pnpm shops:status` and compare the installation suffixes.
4. In Employees create a staff profile. Follow the new invitation from the local inbox. In Catalog add services and products, set opening stock and activate items. Set an opening float from Cash. The staff account can now post a bill. Transfers record manual events only.
5. For Android USB development use `adb reverse tcp:5173 tcp:5173` and `adb reverse tcp:8081 tcp:8081`, then `pnpm staff --localhost`. The development app resolves http://127.0.0.1:5173. Use a compatible Expo development build or the matching Expo SDK. For an iPhone use the [staging preview](#iphone-staging-preview). Keep the public demo off all LAN interfaces.
6. Stop development with Ctrl+C. The local databases, vault, objects and captured mail persist in .local/dev. Avoid reusing a development profile for production. The Git repository contains no database passwords.

### Operator login

1. With development running, use the token printed at startup or run `node tools/manage.mjs operator` in the project folder. Keep this single-use token private. It expires after ten minutes.
2. On [Operator sign in](http://admin.localhost:5173), choose **Use operator token**, paste the token and select **Sign in**. Under **Shops**, choose **Set up operator login**.
3. Enter the operator email and a password of 8–256 characters with at least six different characters. Confirm the password and choose **Create login**. Sign in again with the new credentials.

Each server has one operator login, separate from salon accounts. Choose the key icon (**Operator login**) to change the email or password. Enter your current password to confirm. If you forgot it, use a fresh server token and choose **Reset operator login** under **Shops**. Saving ends all operator sessions, invalidates unused tokens and disables local demo access. Operator sessions last 20 minutes.

### Account emails

Local development captures each message as an `.eml` file in `.local/dev/inbox`. No external email is sent. The HTML and plain-text versions lead to the same salon.

| Trigger | Email action |
| --- | --- |
| Operator creates a salon | The owner chooses **Set up my account**. |
| Administrator invites an employee | The team member chooses **Accept invitation**. |
| User chooses **Forgot password?** | The account holder chooses **Reset password**. |
| Administrator requests a staff reset in **Employees** | The message identifies the administrator request and offers **Reset password**. |
| Password saved during setup or recovery | An account-ready or password-change confirmation links to **Sign in**. It contains no access token. |

The worker skips expired or used links. If a team invitation expires, reopen the unlinked employee in **Employees** and send a fresh invitation. For an existing account, use **Forgot password?** on the correct salon’s sign-in page.

## Product identity

BeautyLedger uses the supplied “The Beauty Ledger” artwork. See the [web](apps/admin/DESIGN.md) and [mobile](apps/staff/DESIGN.md) design guides. The product name comes from [the shared brand settings](packages/shared/src/brand.ts). The web metadata and Expo config also declare it for launchers.

Keep the existing `@beautyos` workspace scope, app IDs, saved data keys, API headers and deployment names stable across upgrades. Existing authenticator entries keep their original label and work as before.

## Salon branding

In the operator portal, open **Shops → Edit branding** to [upload a salon logo](docs/operations.md#customize-a-salon), preview the accent color and set the receipt footer. Save the changes, then reload the salon website or reconnect the staff app.

## First sign-in and setup

After an administrator enrolls an authenticator and verifies the first sign-in, **Setup & tour** opens for that salon. Returning administrators can open it from the sidebar or the mobile **Menu**.

1. Review your name, job and shift. Use **Edit profile** to change them.
2. Add a service with a duration and price in LKR. Select **Active at checkout** to make it available for bookings and bills.
3. Invite an employee, choose **No login** for scheduling only, or finish on your own. Sending an invitation requires an explicit action.

**Finish later** remembers the current step in this browser for this administrator and salon. Reopen **Setup & tour** and select **Resume setup**. Only saved changes are kept. You can skip setup or review the settings again.

**Take a tour** highlights the live catalog, booking calendar and reports. **Show me** moves focus to the relevant control. Try **View report**, **Monthly** and **Sales** to trace a total to the bills behind it. Use **Back**, **Next** or Escape at any time. The tour creates no sample records.

## Payment plan and Android setup

Sign in to the salon as an administrator and open **Settings**. Under **Payment plan**, website registrations show the monthly or annual price in LKR and the trial end or paid-through date in Sri Lanka time. The plan is read-only. Contact BeautyLedger to activate or renew it. Operator-created salons have no website subscription.

Under **Android staff app**, choose **Copy shop code** or **Download QR**. In the BeautyLedger staff app, tap **Scan QR code** or enter the code and tap **Find shop**. Check the salon name, tap **Confirm shop** and sign in with your own staff account. The code identifies the salon and grants no account access.

## Staff access on the web

1. In **Employees**, an administrator invites an active employee with **Staff** access. The employee sets a password from the invitation. Existing staff can use their current credentials.
2. Open the salon’s web address or bookmark `/staff` there, for example [Flash Studio staff](http://flash.localhost:5173/staff) in local development. Operators can copy the **Staff web sign-in** link under **Shops → Access**. Check the salon name and sign in with your own email and password. The shop QR code is only for connecting the mobile app.
3. Use **Today** to book a visit, check in the customer and complete the service. **Create bill** brings the customer, services and performers into checkout. For a walk-in, use **New bill**. Open the drawer in **Cash** before taking payment.
4. Review items and employees, select **Take payment**, enter cash or transfer details and choose **Review payment**. Confirm once. If confirmation is interrupted, keep the tab open and use **Check and retry**. After a reload or sign-out, check **My bills & payments** or **My expenses** before repeating a transaction.
5. Staff can see their own transactions posted today in Colombo time. On a paid bill, select **Report billing mistake** to request owner review. Use **Cash** to submit a closing count. An administrator verifies transfers, decides corrections and closes the drawer.

Web checkout requires a connection. Bill and expense drafts stay in memory while you move between staff pages. Reloading, signing out or ending the session clears them. Use the mobile app when you need offline sync. On a shared computer, sign out before handing it to another employee.

## Checking and correcting bills

In the staff app, follow these steps.

1. In **New bill**, adding the same item again asks for confirmation. **Undo** restores the previous draft, including the customer and any price changes. It covers the most recent edit in the current session and expires when the payment is saved, including offline.
2. Choose **Take payment**, enter cash or bank details and select **Review bill**. Check the customer, employees, repeated items, prices and change before confirming. Bank transfers still need verification.
3. To flag one of your own paid bills today, sync first. Open **My profile → My bills & payments**, select the receipt and choose **Report billing mistake**. Explain the error. For an overcharge, select **Request an item credit** and enter the extra units. A report without a credit only records the resolution. Refresh the receipt to see the decision.
4. In the owner portal, open **Bills & payments → Pending corrections**. Check the original receipt and proposed credit. Enter a decision note and approve or reject. Only put sellable products back into stock. Approval preserves the original receipt and records any selected credit at the billed price. Use **Record payout** once money has actually been returned. Customer, price and payment method changes require separate action.

New installations include corrections. Existing salons need the [reviewed upgrade](docs/deployment.md#bill-corrections) before the reporting option appears.

## Staff deposits and SMS

Both features start off for each salon. Existing shops need the [reviewed settings upgrade](docs/deployment.md#shop-settings-and-sms).

- In **Settings → Cash permissions**, enable **Allow staff to record deposits**. Before starting the closing count, staff open **Cash → Record deposit** on the web or mobile app. Enter the amount and slip reference when cash leaves the drawer. **Mark cash in transit** reduces expected drawer cash immediately. An administrator confirms the matching bank credit under **Cash & bank**. Only count cash still in the drawer.
- In **SMS**, switch on setup and submit the business registration details, BR certificate and requested sender ID. Check back in 2–3 days. The operator must record the provider's approval. If changes are requested, correct the application and resubmit it.
- After approval, select and edit templates, save changes and enable SMS. **Bill receipts** supports automatic receipts after payment and manual sending by bill number. **Marketing** requires a recipient review and confirmation for each campaign. **Birthdays** runs daily starting at 9 am Sri Lanka time. Enter birthdays and marketing consent in **Customers**. Marketing and birthday SMS go only to opted-in customers. All SMS skip shared numbers.
- Refresh **SMS** for recent activity. Local mode only writes previews. See [SMS operations](docs/operations.md#sms-sender-review-and-delivery) for the gateway and registration workflow.

## iPhone staging preview

1. Connect the iPhone and computer to the same trusted Wi-Fi. Install [Expo Go](https://expo.dev/go) for SDK 58 on the iPhone.
2. Run `pnpm staff:staging` from the repository root. Only Metro runs on the LAN. The app uses `https://api.stage.beautyos.bytelooptechnologies.com` and does not need the local API or database.
3. Scan the terminal QR with the iPhone Camera, open Expo Go and allow local network access. In BeautyLedger, enter the test shop code or scan the shop's separate QR. Confirm the shop name and sign in with a staging staff account.
4. Check Today, open the account panel and verify sync status before signing out. Press Ctrl+C in the terminal to stop Metro.

Use synthetic data only. Synced changes reach the staging server. The Expo Go preview keeps the shop, session and SQLite work in memory. Closing or reloading the app clears them. Signing out also discards drafts and unsynced changes. For encrypted offline storage and restart tests, use a signed staging build with a separate iOS identifier.

## Commands

| Command | Effect |
|---|---|
| pnpm dev | Build and serve the web app with the API, worker, local mail catcher, PostgreSQL and fixtures |
| pnpm admin | Web-only hot reload on 5173, proxying an independently started API on 4810 |
| pnpm staff | Expo development server |
| pnpm build · pnpm build:mobile | Admin production build and Android/iOS Expo export |
| pnpm lint · pnpm typecheck · pnpm test · pnpm scan | Formatting, type checks, unit tests and local source checks |
| pnpm test:db | Disposable cluster, multi-shop HTTP checks and PostgreSQL business races |
| pnpm test:release | Temporary Git history and multi-database coordinator rehearsal |
| bash tests/deploy-ssh.sh | Offline port, host key and release request checks with Bash and OpenSSH |
| pnpm test:restore | Encrypted backups, fresh restores, normalized import and repeatability |
| pnpm deploy:check staging bootstrap | Read-only VPS configuration, key and TLS checks. Select staging or production and bootstrap or release |
| pnpm test:e2e | Build first and install Playwright Chromium. Uses temporary shops and writes screenshots to .local/visual |
| pnpm shops:status · pnpm db:migrations:preview | Read the registry or run a preview. Preview records its report in the control DB |
| pnpm backup | Encrypted local backup. Off-site transfer uses infra/backup.sh |
| pnpm api:spec · pnpm db:types | Rebuild the API reference and verify public SQL signatures |

All integration tests launch their own loopback cluster with random credentials. They do not accept a production connection string. Tests use isolated .local/test-* directories. Keep this directory private and remove completed test clusters when no process uses them.

## Guides

- [සිංහලෙන් ආරම්භ කිරීම](docs/setup-si.md)
- [System boundaries, API and security](docs/architecture.md) · [OpenAPI](docs/openapi.json) · [RPC map](docs/rpc-map.md)
- [Parity and evidence](docs/feature-parity.md) · [Screen index](docs/screen-map.json) · [Feature checklist](docs/feature-checklist.json)
- [Ubuntu, GitHub and releases](docs/deployment.md)
- [Shop operations, recovery and cutover](docs/operations.md)
- [Offline import format](legacy/README.md)
