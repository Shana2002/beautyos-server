# System boundaries

```mermaid
flowchart LR
  web[Salon or operator browser] --> edge[Caddy TLS]
  phone[Expo staff client] --> edge
  edge --> app[Fastify and static React build]
  app --> control[(Environment registry)]
  app --> vault[Read-only encrypted runtime vault]
  app --> isolated[(Selected salon database)]
  app --> files[Private content store]
  worker[Job worker] --> control
  worker --> isolated
  worker --> smtp[SMTP or fixture catcher]
  worker --> vault
  release[Restricted deployment receiver] --> maintenance[Maintenance process]
  maintenance --> control
  maintenance --> isolated
  maintenance --> backup[Encrypted backup set]
```

One cluster and one registry serve one environment. A cluster outage affects all its salons. Use separate hosts, secrets, project names, networks and volumes for staging and production. The API has a restricted control login and per-installation application logins. Only the worker and maintenance service mount the bootstrap credential. The role owning business routines cannot log in. Installation rows and history are outside API writes. Routine names are selected from packages/db/operations.json. Domain data passes through checked routines. Private receipt metadata has row policies. Authentication tables are trusted server internals. An application credential compromise requires immediate rotation.

PostgreSQL advisory locks serialize setup and migrations. No Redis or PgBouncer is required. Sessions, rate counters and jobs have different lifetimes. Login throttles are process-local and reset when switching processes. Use a single active API and a rate-limiting perimeter in production. One instance permits twelve cached salon pools of up to three connections, with four control connections, bounded queues and idle eviction. These are configured limits. No load capacity has been measured.

## HTTP

The versioned request schemas are in [OpenAPI](openapi.json) and the [operation ledger](rpc-map.md). Nested inputs are validated by the shared domain schemas and PostgreSQL. A call posts JSON to /api/v1/operations/{name}. Amounts are integer LKR cents and business dates use Asia/Colombo. Preserve request_key and the full payload on retry. For uncertain payments call posting_result first. A new key can create a new financial effect. Reports filter and export the same calculated lines.

- GET /api/shop-config uses the exact registered hostname. POST /api/mobile/resolve accepts a code at the API host. The client sends X-Installation as environment.shopId.installationId. This value only selects the installation. A mobile bearer token must match it.
- Send X-BeautyOS with value 1 on commands. Browser calls are same-origin, with secure host-only HttpOnly SameSite cookies outside local development. Origins are checked against the actual Host. The API ignores forwarded host selection. No cross-origin data API is enabled.
- On the admin host, `POST /api/operator/login` checks the normalized email and scrypt password hash in the control database. `GET /api/operator` can exchange a ten-minute single-use maintenance token. Both issue a 20-minute operator session in a host-only cookie. `POST /api/operator/account` creates or replaces the server’s single login. A password session requires the current password. A token session allows initial setup or recovery. Saving revokes other sessions, the current session and unused tokens. Local demo access ends after setup. Salon identities and cookies remain separate.
- Authenticated requests to `POST /api/operator` handle setup review and confirmation, retries, cancellations, activation codes, branding, access changes and migration requests.
- Auth paths cover login, link, recover, password, enroll, factors, verify, refresh and logout. Links use random digests and URL fragments. Passwords use Node scrypt. TOTP prevents reusing a successful counter. Administrator access requires verified MFA. JWT mobile access expires in five minutes. Refresh rotates the credential. The SQL session and current employee are checked online. Device restart reuses the scoped SecureStore record. Outside local development SQLCipher protects the SQLite database in the new native build. Expo Go cannot exercise that encrypted runtime.
- Calendar subscriptions use authenticated long polling, rechecking authorization every two seconds during an open request. The response only includes a revision. The clients refetch the selected day and keep the original minute fallback.
- Expense uploads accept raw JPEG, PNG or PDF bytes with a scoped UUID pair as the key. Downloads require a current session and are returned directly. Files use a content digest inside an installation directory. File signatures and size are checked. Run additional malware screening before accepting documents from untrusted sources.
- For a new salon logo, the operator sends `brand.logoUpload` with `width`, `height` and base64 `rgba` pixels alongside `brand.branding.logoUrl` set to null. The API checks the shop revision, dimensions (1–512 per side) and exact byte count, then encodes a PNG in the writable branding volume. The filename includes the content digest. Only the current uploaded logo is served for an active installation. Earlier versions remain in storage for backups. Omit `logoUpload` to keep an approved URL or clear it with null.
- Errors include an HTTP status and code. Treat a missing response as uncertain. Do not retry a 401 under a different identity. A 409 signals a conflict and a 422 indicates a rejected operation. The server never initiates bank transfers.

## Implementation references

PostgreSQL 18 documents [database boundaries](https://www.postgresql.org/docs/18/manage-ag-overview.html), [privileges](https://www.postgresql.org/docs/18/ddl-priv.html) and [database creation](https://www.postgresql.org/docs/18/sql-createdatabase.html). See also the [GitHub Actions security guide](https://docs.github.com/en/actions/reference/security/secure-use), [Caddy TLS guide](https://caddyserver.com/docs/automatic-https) and [Expo runtime compatibility guide](https://docs.expo.dev/eas-update/runtime-versions/).
