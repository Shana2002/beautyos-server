# BeautyLedger website build brief

Build **beautyledger.app** in a separate frontend project called `beautyledger-website`. **The website uses the existing BeautyLedger API and has no database of its own.** Deploy the public pages independently.

The eleven website API endpoints below are implemented in `beautyos-server`. They are available for local integration. Hosted access needs a configured website origin and reverse proxy. The marketing pages still need to be built. The bundled walkthrough and signup preview run offline.

## What the visitor should understand

**Headline**  
From the first booking to the last rupee in the drawer.

**Introduction**  
BeautyLedger helps salon owners and staff manage appointments, sell services and products, and check the day's takings. Follow a sale from the stylist's calendar to the receipt and see how it adds up in your daily report.

**Primary action** · Start my 7-day free trial  
**Secondary action** · Watch the app demo  
**Trial note** · You can start your trial without a card. Your seven days begin when you first sign in and verify your authenticator code. SMS charges are separate.

Show the product itself in the first screen. Use the BeautyLedger logo, a legible view of a salon's working day and real app screenshots with fictional data. Keep the main call to action visible on small screens. Use Sri Lankan rupees (LKR) and Sri Lanka time (`Asia/Colombo`).

## Website map

The logo returns home. Use **App demo**, **Features**, **Pricing**, **About**, **Contact**, **Downloads** and **Start free trial** in the desktop and mobile menus. Put Terms and Conditions and Privacy in the footer and beside the registration agreement.

| Address | What visitors can do |
| --- | --- |
| `https://beautyledger.app/` | Understand the product, preview the app, compare both prices and start a trial. |
| `/demo` | Follow a sample visit without an account. Step forward and back, inspect the screen, restart or continue to registration. |
| `/features` | Explore the owner portal, staff web access and mobile app through common salon tasks. |
| `/pricing` | Choose monthly or annual billing. Carry the choice into registration and let the owner change it. |
| `/about` | Introduce BeautyLedger as a product by ByteLoop Technologies and explain who uses it. |
| `/contact` | Send a name, reply email, topic and message. Show success only after the server accepts the enquiry. Preserve the draft on failure. |
| `/downloads` | Choose a staff app platform or find instructions for opening a salon's web address. |
| `/register` | Register the first owner of a new salon in three steps. |
| `/register/status` | Show the current request's progress, invitation help and a controlled resend action. |
| `/terms` and `/privacy` | Read the current dated documents before signing up. Make them available without an account. |

### Direct URL only

**`https://beautyledger.app/affiliate`** is a page for people applying to become affiliates. Omit it from menus, footers, homepage buttons, internal search and the public sitemap. Set `noindex`. Anyone with the URL can reach the form. Applicant records and review tools require private access.

Use **Apply to become a BeautyLedger affiliate**. Ask for full name, email, country, an optional business or social profile URL, and how the applicant would introduce BeautyLedger to salons. Link to the privacy notice. On submission, save one application for review, notify the configured team and confirm receipt. Include the commission table below and a sign-in option for existing affiliates. This form never creates a salon or starts a trial.

## Affiliate program and dashboard

The separate starter includes `affiliate/index.html` and `affiliate/dashboard/index.html`. Open them from disk to preview fictional data. Over HTTP or HTTPS they use the same-origin API. Serve the directories at `/affiliate/` and `/affiliate/dashboard/`, redirecting the versions without a final slash while preserving the sign-in fragment. Keep the shared `demo/style.css` and `demo/brand/` assets with the pages. Supply the privacy page and connect the registration flow before publishing. Keep both affiliate pages out of the public menu and sitemap.

**Earn 12.5% every time a salon you refer pays for its subscription.** Load the following examples from `GET /api/affiliate/program`. Show them on the direct affiliate page and inside the dashboard. These are the same two salon plans shown on Pricing. Affiliates do not purchase an additional plan.

| Salon plan | Confirmed payment | Affiliate commission |
| --- | ---: | ---: |
| Monthly | LKR 4,000 | LKR 500 per payment |
| Annual | LKR 36,000 | LKR 4,500 per payment |

For example, twelve confirmed monthly payments earn LKR 6,000. A single annual payment earns LKR 4,500 once, and the next paid annual renewal earns a further LKR 4,500. A trial, a demo payment, an unpaid invoice or an SMS charge earns nothing. Display the API's integer-cent amounts divided by 100. Divide `rateBps` by 100 to display the percentage.

### Sign-in and referrals

1. Keep `/affiliate` and `/affiliate/dashboard` unlisted and marked `noindex`. The dashboard requires an affiliate session. Provide **Email me a sign-in link** for returning partners. Show the same receipt message for all email addresses.
2. The operator reviews each application in **Affiliates**. Approval creates a unique code and sends a single-use sign-in link. Open `/affiliate/dashboard#token=...`, read the fragment into memory, immediately clear it with `history.replaceState`, and exchange it via `POST /api/affiliate/session`. Keep analytics and third-party scripts off this screen. Never put the token in a query string, logs or persistent browser storage. After a timeout, check the dashboard for an existing session before requesting another link.
3. On the dashboard, show the returned partner name, code and **Copy referral link** action. The URL looks like `https://beautyledger.app/register?ref=BL-0123456789AB`. Use the returned `referralUrl` so it matches the environment.
4. Keep the referral code through all registration steps and plan changes. Show it on review and submit it as `referralCode`. The server accepts approved codes only and rejects a match with the owner or billing email. Offer the owner a chance to correct or remove an invalid code. Registration stores the referral once for future renewals.

### Dashboard layout

- Lead with **Outstanding commission**. Show **Total earned** and **Paid out** alongside it. Use the server totals across all pages. A payout moves an amount from outstanding to paid out. Lifetime earnings stay the same.
- Show counts of all referrals, awaiting verification, in trial, paid and expired. Explain that the first verified owner sign-in starts the trial.
- Show **Commission history** with date in Sri Lanka time, anonymous referral ID, plan, payment cycle, subscription amount, rate, commission and payout status. A null `paidOutAt` means outstanding. Show a date when paid. Display the newest 25 entries first, use `?page=2` for the next page and `totals.payments` for the count. On narrow screens stack each payment under its date.
- For zero referrals show the share link and two plan examples. Never count the examples as earnings. Include refresh, error recovery and sign-out. Clear private data on sign-out or HTTP 401. Never cache the dashboard response. Do not display salon owner contacts, operator notes or bank references.
- The current operator workflow records verified external payments and payouts. Do not advertise automatic withdrawals, a payout date, refund rules or a minimum balance until the business confirms those terms.

## What to show in Features

| Salon task | Suggested copy |
| --- | --- |
| Appointments and customers | See who's booked, check availability and bring a completed visit into checkout. |
| Billing and receipts | Put services and retail items on one bill. Record cash, calculate change and flag transfers for verification. |
| Catalog and stock | Set service durations and prices, track products and see what's left to sell. |
| Team access | Invite staff to work on the web or in the staff app. Keep owner decisions in the web portal. |
| Cash and expenses | Record expenses, compare the closing count with expected cash and investigate differences. |
| Reports | Open a daily or monthly total, trace it to individual bills and export the figures. |
| Mobile work | Save supported transactions offline in the staff app and check sync when the connection returns. Web checkout needs a connection. |
| Optional SMS | Send receipts and consent-based messages after sender approval. SMS charges are separate. |

### App demo script

Use the fictional Flash Studio example. Label it **Sample salon**. Make this a guided walkthrough with readable captions, zoom and keyboard controls. Keep it isolated from live accounts and the operator's local demo.

1. **Find the booking.** At 10 am, Anika has a blow-dry with Anu. Show `staff-today.png`.
2. **Make one bill.** The blow-dry costs LKR 1,500. Add hair oil for LKR 1,800. Show `staff-checkout.png`.
3. **Check the change.** Anika hands over LKR 3,500. The bill is LKR 3,300 and change is LKR 200. Show `staff-review.png`.
4. **Find the receipt.** Show the items and payment on receipt #FS-1 in `staff-receipt.png`.
5. **Trace the sale.** Show #FS-1 in the owner's daily sales report in `owner-sales.png`. Offer **Start my 7-day free trial**.

The optional starter pack contains an offline walkthrough in `demo/index.html`. Its files use relative paths. In the public site, connect the finished tour to `/register`.

## Pricing and payment

| Plan | Price after the free trial | Registration link |
| --- | --- | --- |
| Monthly | **LKR 4,000 per month** | `/register?plan=monthly` |
| Annual | **LKR 36,000 per year** | `/register?plan=annual` |

Show **SMS charges are separate** beside both prices, on the registration review and in the terms. Annual billing works out to LKR 3,000 per month, billed yearly. It saves LKR 12,000 (25%) against twelve monthly payments of LKR 4,000.

Load the same prices from `GET /api/plans` on the homepage, pricing page and registration form. Submit only the selected plan ID for pricing. The API determines the price from its catalog. In the server's existing integer-cent format the amounts are `400000` and `3600000`. The amount due today is **LKR 0**.

**Demo payment only.** Show the selected plan, billing name, billing email, amount after trial and amount due today. Prefill from prior steps. State “This is a demo payment. We won't charge you or collect card details.” Never request card numbers, bank credentials, security codes or transfers. A simulated success permits signup only. It cannot mark a plan paid or authorize a future debit.

## First owner registration

Use one mobile-friendly form with **Owner → Company → Payment**. Show step numbers, persistent labels, inline errors, Back and Continue. Keep progress in memory while moving between steps. Do not place personal information in URLs or analytics.

1. **Owner details.** Full name, email address and mobile number. Make the email destination clear. Existing staff should use an invitation from their salon. Leave password creation and authenticator setup to the salon portal.
2. **Company details.** Salon name, city, optional address and proposed salon web address. Show the full address using the server's configured domain. Validate uniqueness and reserved names on the server. Offer an editable alternative if taken. Keep legal business name optional for a sole proprietor.
3. **Payment details.** Review both prices, the selected plan, billing contact, demo notice and SMS exclusion. Show an unchecked agreement to the current Terms and Conditions with a link to Privacy. Record the accepted version and time. Let the owner review and edit all details before **Send my invitation**.

On submit, show **We're setting up your salon**. Show **Check your email** only when the mail worker reports the invitation was sent. Mask the email address. Include the salon name and guidance to check spam or request a fresh link. Keep setup failures recoverable through support without requiring a second registration.

### Invitation and the seven-day clock

1. Use the server's existing **Set up your salon on BeautyLedger** email and **Set up my account** button. The one-use link opens the salon's own welcome page and expires in one hour. The marketing site never handles the link token.
2. The owner sets a password, signs in, connects an authenticator and verifies the code. The existing **Setup & tour** then helps them add services and staff.
3. **Start the trial once, on the first successful authenticated owner sign-in with authenticator verification.** Registration, demo payment, sending mail, clicking the link, setting a password and failed codes consume zero trial time. Finishing the optional product tour has no effect.
4. Store the server timestamp and an expiry exactly 168 hours later. Display the precise expiry in Sri Lanka time in the owner portal. For example, verification on 2 January at 10 am gives access until 9 January at 10 am. Resends, password resets, repeat sign-ins and staff logins cannot extend it.
5. **Expiry in demo mode.** The server blocks business requests at expiry and preserves salon records. The web portal shows a contact link. Sign-in and recovery remain available. Operators can record confirmed external payments to extend access. Confirm the data retention policy before launch.

## Website and server responsibilities

```text
Visitor → beautyledger.app → public API routes in beautyos-server
                                 ├─ Control database for registrations, trials and enquiries
                                 └─ Existing worker for salon setup and invitation email
```

| New project · `beautyledger-website` | Existing project · `beautyos-server` |
| --- | --- |
| Public content, demo, legal pages, downloads and pricing display | Plan catalog, signup validation, salon address reservations and trial records |
| Registration form, status screen, contact form, affiliate application and dashboard | Store submissions, provision isolated salons, send emails and enforce access |
| Deploy at `beautyledger.app` with `www` redirecting to it | Keep existing operator, API and salon hosts on the configured `BOS_DOMAIN` |

Use a static frontend such as Astro with TypeScript. Keep public copy and assets in the website repository. The frontend needs no database credentials, database migrations, separate login system or mail service. Keep unsent form values in memory only.

The API stores website registrations, billing contacts, trial dates, contact messages, affiliate applications, referral codes, commission entries and external payment references in the existing control database. It keeps each salon's accounts and business records in that salon's isolated database. Only the backend and its worker access those databases.

### Public API contract

Use relative URLs from the browser. Configure TLS for `beautyledger.app` and have its reverse proxy forward only the eleven method and path combinations below to the existing Fastify service. Preserve the original host and origin. Keep operator and salon routes off the public website host. This keeps requests on the same origin and avoids a second backend.

| BeautyLedger API endpoint | Behavior |
| --- | --- |
| `GET /api/plans` | Return monthly and annual prices, currency, 7-day duration, separate SMS billing, demo mode, salon domain and current terms version. |
| `POST /api/registrations` | Accept the three steps below and an `Idempotency-Key` UUID. Return HTTP 202, a pending state and a scoped status session. |
| `GET /api/registrations/current` | Use the scoped session to return only this request's status, masked recipient and permitted next action. |
| `POST /api/registrations/current/resend` | Rate-limit resends to the original recipient, invalidate the earlier link and reuse the same salon. Offer account recovery if setup already completed. |
| `POST /api/contact` | Save the enquiry and queue a notification for the contact inbox. |
| `POST /api/affiliate-applications` | Save the application for private review and notify the affiliate team. |
| `GET /api/affiliate/program` | Return `currency`, `rateBps`, `smsIncluded` and plan IDs with `amountCents` and `commissionCents`. |
| `POST /api/affiliate/login` | Send `{"email":"partner@example.test"}`. Return `received`. Approved accounts receive a single-use link valid for 15 minutes. Allow a minute between requests. |
| `POST /api/affiliate/session` | Exchange `{"token":"<fragment token>"}` once. Return `signed_in` and set a host-only HTTP-only cookie valid for 12 hours. |
| `GET /api/affiliate/dashboard` | Use the partner cookie to return `profile`, `referralUrl`, `program`, `referrals`, `totals`, `history`, `page` and `pageSize`. The cookie determines the affiliate. The optional page number starts at 1. |
| `POST /api/affiliate/logout` | Send `{}` with the cookie. Revoke the current session, clear the cookie and return `signed_out`. |

For local integration, run `pnpm dev` in the server repository. Check `http://www.localhost:5173/api/plans`. Serve the website on a different port of `www.localhost` and proxy the eleven paths to the local server while preserving the browser's Host and Origin, including the port. Owner links point to the salon portal on port 5173. Local affiliate links default to www.localhost:5173. When the frontend uses another port, open the same path and fragment on that port for testing. Use fictional details. Local mail goes to `.local/dev/inbox`.

All POST routes require a matching browser Origin, JSON, `X-BeautyOS: 1` and an `Idempotency-Key` generated with `crypto.randomUUID()`. Create one key per submission and reuse it with the same payload after a timeout. Use a new key for an edited form. Keep the draft in memory if the API is unavailable. Only display a success state after HTTP 202. Never substitute a simulated signup on the live website.

```js
async function submit(path, payload, requestKey) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-BeautyOS': '1',
      'Idempotency-Key': requestKey
    },
    body: JSON.stringify(payload)
  })
  return { httpStatus: response.status, data: await response.json() }
}
```

Use `plans[].id` and `plans[].amountCents` from `GET /api/plans`. Format amounts after dividing by 100. The response also supplies `currency`, `trialDays`, `smsIncluded`, `paymentMode`, `dueTodayCents`, `salonDomain` and `termsVersion`. Only submit the current terms version after the owner accepts that version.

Example registration body with fictional details

```json
{
  "owner": { "fullName": "Anu Silva", "email": "anu@example.test", "mobile": "+94700000000" },
  "company": { "name": "Orchid Studio", "slug": "orchid-studio", "city": "Colombo" },
  "billing": { "plan": "annual", "name": "Anu Silva", "email": "anu@example.test" },
  "acceptedTermsVersion": "demo-v1"
}
```

When a referral link is used, add the optional top-level field `referralCode` with the value from `?ref=`. Optional company fields are `address` and `legalName`. Omit empty optional fields. The server chooses the environment, region, host, action, payment mode, price and timestamps. Unknown fields are rejected.

### Responses and retry behavior

Registration returns `{"status":"pending"}` and sets a host-only, HTTP-only status cookie valid for 24 hours from registration. Keep the same browser session and poll `GET /api/registrations/current` every few seconds while setup or mail is pending. The response includes `salon`, masked `recipient`, `canResend` and `status`.

| Status | What to show |
| --- | --- |
| `setting_up` | The worker is preparing the salon. |
| `sending_invitation` | The invitation is queued. Wait for a delivery update. |
| `invitation_sent` | Check the masked inbox and spam folder. Refresh status before enabling resend. |
| `activated` | The owner has verified their first sign-in. |
| `needs_attention` | Offer contact support. Avoid submitting a second registration. |

For a resend, send `{}` with a fresh key to the resend route when `canResend` is true. Allow at least 60 seconds between requests. A new invitation invalidates its predecessor. A response of `use_account_recovery` means the owner already claimed the invitation and should use **Forgot password?** on the salon portal.

- Contact requires `name`, `email`, `topic` and `message`.
- Affiliate applications require `fullName`, `email`, `country` and `message`. Use optional `profileUrl` for a business or social profile.
- Both return `{"status":"received"}` after storage. The worker sends a separate team notification.
- Handle HTTP 400 for invalid fields, 401 for missing or expired status sessions, 403 for disallowed requests, 404 for an unavailable route or cancelled request, 409 for conflicting details or a taken address, 429 for throttling and 503 for temporary unavailability.

## Download URLs

Use permanent links you control so the app destination can change without reprinting QR codes.

| Proposed public URL | Destination |
| --- | --- |
| `https://beautyledger.app/downloads` | Staff app instructions and platform availability |
| `https://beautyledger.app/download/android` | Configured production Google Play listing or approved signed production APK |
| `https://beautyledger.app/download/ios` | Configured production Apple App Store listing |

Allow only configured HTTPS destinations. If a link is missing, show **Not available yet** and web access instructions. Never send a customer to a development build, Expo preview or staging APK. The current Android development workflow uses staging. Owners use their salon web address. Staff can use `https://<salon-host>/staff` or connect the staff app using the salon code or QR, then sign in with their own account.

## Assets, content and launch checks

- Use the supplied `BeautyLedger_Primary.svg`, `BeautyLedger_Ivory.svg`, `BeautyLedger_Wordmark.svg` and `favicon.svg` from `apps/admin/public`. Preserve the artwork. Match the portal's espresso `#211B19`, ivory `#FAF7F2`, gold `#C4A47C` and Inter typography. The local guide screenshots come from `BeautyLedger-Guide/screenshots` and may be absent from a fresh clone.
- Supply the verified contact and affiliate review inboxes, production app URLs, public company identity and approved documents before publishing the affected features. Tell visitors how applications, enquiries and signup details are used.
- **Terms and Conditions** should explain account responsibilities, the trial trigger and expiry, demo payment, pricing, SMS, activation, renewals, cancellation, refunds, acceptable use, account closure and contact. **Privacy** should cover collected fields, purposes, access, storage, retention and contact. Confirm open policy decisions with the business before publishing.
- Give each public page a descriptive title, sharing preview and canonical URL. Omit registration, status and affiliate pages from indexing. Test at 320 px, tablet and desktop widths with a keyboard, readable zoom, visible focus and labelled fields.

### Acceptance tests

- [ ] Deploy the frontend with no database connection or private credentials. Changing a plan through the backend updates the website without rebuilding it.
- [ ] The website host exposes only the eleven website API routes. A failed submission retains the draft and retrying it creates a single record.
- [ ] The mobile and desktop menus open App demo. The example ends with the same LKR 3,300 receipt in the report.
- [ ] Both registration links select the correct plan. All price displays exclude SMS and the demo collects no money or card data.
- [ ] An affiliate can apply by direct URL. Crawling the public navigation and sitemap reveals no affiliate link. The enquiry and affiliate forms route to the correct inboxes.
- [ ] Duplicate submits, a reserved salon name, mail failure and an expired invite each have a recovery path. An unrelated browser cannot read the status.
- [ ] A test owner receives one invitation, sets a password and completes MFA. A delayed first login still gets all 168 hours. Verify access just before and exactly at expiry, including a staff session.
- [ ] Sign in as two approved affiliates and verify separate links, referrals and payment histories. Check the empty view, an expired sign-in link, sign-out and the 401 response after sign-out.
- [ ] Confirm two monthly renewals and one annual payment in staging. Expect LKR 5,500 across those three payments. Retry a receipt and confirm the total stays the same. Record a test payout and check the remaining balance.
- [ ] A second salon, an existing non-trial salon and the operator portal remain independent. Offline work survives an expired trial. No demo event grants paid access.
- [ ] Each download route reaches an approved production destination or a clear availability message. No placeholder address or sample policy is published.
