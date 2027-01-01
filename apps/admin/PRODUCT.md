# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A salon owner or administrator works in one salon. They need to know what happened today, how much money they can account for and which transactions need a decision.

Staff use the salon website to check their shift, book appointments and take payments. When a connection drops during checkout, they need to know whether the salon received the payment before trying again.

A platform operator sets up and maintains multiple salons. Before changing an installation, the operator needs to identify the right shop and understand what the change will affect.

## Product Purpose

Give owners daily totals they can verify. An owner who sees a discrepancy should be able to follow it to a bill, payment, expense or drawer record and find out what still needs attention. Give operators a way to manage installations while keeping every salon's data and access separate.

## Positioning

Owners and staff sign in at the salon address. Their account role determines which workspace opens. Operators sign in separately to manage installations, each with its own salon database. All three workspaces share a web build.

## Operating Context

- **During the day**, owners manage appointments, customers, employees, services, products and stock. Staff can start a bill from a completed visit or a walk-in on the web or in the mobile app.
- **At checkout**, staff review items, employees, prices and payment details. If confirmation is interrupted, **Check and retry** must reuse the original request. Staff can review their own bills and expenses posted today and request corrections on eligible paid bills.
- **At reconciliation**, owners compare bills with payments, review bank transfers, check expenses and reconcile cash counts. Daily and monthly reports link back to supporting records.
- **When a mistake is reported**, the owner reviews the original bill and the staff member's explanation. A credit decision, a stock return and a payout are separate actions.
- **When setting up a salon**, the operator reviews the shop identity, hostname and owner invitation before confirming creation. The setup queue, migration history and release reports show subsequent progress.

## Capabilities and Constraints

- Use the salon's business date in `Asia/Colombo` and amounts in LKR. Preserve the selected period and the meaning of each total across reports, print and CSV.
- Keep unpaid sales, unverified transfers, credits and payouts distinct. BeautyLedger records bank activity and never initiates a transfer.
- An unavailable report has no trustworthy total. Preserve the distinction between a failed refresh and a confirmed zero.
- The salon hostname determines the installation. Owner access requires multifactor authentication. An operator session grants no automatic access to a salon's business records.
- Web checkout requires a connection. Keep bill and expense drafts in memory during navigation and clear them on reload or sign-out. The [staff app](../staff/PRODUCT.md) supports offline sync.

## Brand Commitments

Preserve the BeautyLedger identity and each salon's configured name and branding. Keep the active salon identifiable when reviewing or approving a financial change.

## Evidence on Hand

- [Owner workspace](src/Workspace.tsx), [reports](src/Reports.tsx) and [operator workspace](src/Operator.tsx) define the current workflows.
- [Staff workspace](src/StaffWorkspace.tsx), [checkout](src/StaffCheckout.tsx) and [browser tests](../../tests/staff-web.mjs) cover staff permissions and payment recovery.
- [Report tests](../../tests/reports.test.mjs) and [browser scenarios](../../tests/browser.mjs) cover financial distinctions and owner decisions.
- [System boundaries](../../docs/architecture.md) describe access and isolation. [Local demo salons](../../README.md#start-locally) contain synthetic examples.

## Product Principles

1. Make every reported amount traceable to its source.
2. Show what needs a decision and who can make it.
3. Keep the salon and scope clear before any consequential action.
4. Preserve the original record and the history of corrections.

## Accessibility & Inclusion

Keep date controls labelled and expose the selected report period and topic to assistive technology. Use explicit status text for pending payments, failed requests and actions awaiting review.
