# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Salon staff work from Android and iOS phones and tablets. They need to find the next appointment, book a customer and complete checkout quickly and accurately, including when connectivity drops. A staff member returning to a bill needs to know what was saved and whether the salon has received it.

## Product Purpose

Keep appointments and payments moving through a salon's working day. A successful checkout leaves the staff member certain of the customer, items, employees, total, amount received and change. If confirmation is pending, staff should know how to check it without charging the customer again.

## Positioning

BeautyLedger ties the salon calendar to billing. A visit can become a bill, and the device can queue supported changes while offline. Staff can see what is stored on the device, what the server has accepted and what needs a decision.

## Operating Context

- **Start work.** Scan or enter the shop code, confirm the salon and sign in with a staff account. The shop code identifies the installation. Staff credentials authorize access.
- **Manage visits.** Use Today to find a booking, check a stylist's schedule and update the visit. Offline appointment times remain tentative until sync confirms availability.
- **Take payment.** Start from a visit or New bill. Check the customer, items, prices and employees. Review cash, change or bank details before saving. A bank transfer awaits owner verification.
- **Resolve uncertainty.** Check Sync status before repeating an action. For a mistake on a synced, eligible bill, open My profile → My bills & payments and report it for owner review.

## Capabilities and Constraints

- Keep the same business meaning on phones and tablets across both operating systems. Use LKR and the salon day in `Asia/Colombo`.
- Distinguish a draft, a payment saved locally, a confirmed receipt and a rejected change. Preserve pending work and its original request identity through retries.
- Keep duplicate-item warnings and draft undo available before payment. After saving, use the correction process. An approved credit and a payout are separate events.
- Drawer opening and closing require connectivity and a verified drawer state. Explain what must sync or reconnect before staff can proceed.
- Keep work scoped to the signed-in account and installation. Signed builds use encrypted local storage. The staging Expo Go preview loses unsynced work on sign-out or reload.

## Brand Commitments

Preserve the BeautyLedger name, [app artwork](assets/) and the active salon's identity. Use the existing task names so staff can follow instructions across devices.

## Evidence on Hand

- [Calendar](Calendar.tsx), [billing](Till.tsx) and [payment](Payment.tsx) contain the staff workflows.
- [Offline records](offline.ts), [synchronization](sync.ts) and [offline tests](../../tests/offline.test.mjs) document recovery and retry behavior.
- [Staff instructions](../../README.md#checking-and-correcting-bills) describe the handoff to the owner.

## Product Principles

1. Keep routine bookings and checkout fast while protecting the final amount.
2. Make the next safe action clear when a connection drops.
3. Preserve work across interruptions and prevent duplicate charges.
4. Keep staff reporting and owner approval distinct.

## Accessibility & Inclusion

Preserve accessible names and selected states for navigation and calendar controls. Announce important errors and describe sync and payment states in words so staff can distinguish them without relying on color.
