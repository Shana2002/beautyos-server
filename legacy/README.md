# Offline single-shop importer

Run from the project root. No network source or hosted provider credentials are accepted. Use a controlled export workstation. Supply one normalized salon.json and a directory objects containing actual receipt bytes named by their SHA-256 digests. Keep exports outside Git.

The top-level object contains shopId, tables, files, totals and sequences. Use the original stable shop_ identifier. tables maps each salon table name listed in import.mjs to an array of complete rows using the original column names and ISO timestamps. Supply empty arrays for empty tables. Earlier exports without correction audit events may omit `bill_corrections`. Convert binary columns to PostgreSQL bytea text and large integers to decimal strings. Exclude authentication and system tables. Each files entry contains key, sha256 and mime. Totals contain integer invoices and decimal strings for payments, money and units. Sequences contains the next values as decimal strings for audit_events, invoices and transfers.

```sh
node legacy/import.mjs /isolated/export
node legacy/import.mjs /isolated/export REVIEWED_SHA256
```

The first command validates counts, money, stock, references to evidence and original bytes. The second requires the exact reviewed digest. Use an isolated, offline target cluster with production routing and outbound effects disabled. The database uses non-login roles and a distinct quarantine name. Identity links are cleared. Staff must accept new invitations, choose new credentials and enroll new MFA. The importer uses a single transaction and records a digest so identical resumes do not duplicate records. It temporarily disables the cash guard only in the fresh quarantine database to load historical movements. Compare financial reports and check foreign keys before promotion. The normalization of arbitrary raw provider dumps, cross-cluster promotion and real customer import have not been tested.
