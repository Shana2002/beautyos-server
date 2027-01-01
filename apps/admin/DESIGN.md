---
name: 'BeautyLedger Admin'
description: 'Web workspaces for salon owners and platform operators, including reports and shop management.'
colors:
  noir: '#211b19'
  gold: '#c4a47c'
  ivory: '#faf7f2'
  white: '#ffffff'
  accent: '#765432'
  highlight: '#f4eadb'
  muted: '#685e59'
  border: '#e7e1da'
  outline: '#d6ccc1'
  plum: '#302331'
  taupe: '#b8a99a'
  alert: '#92233d'
  bank: '#83c9b2'
  op-green: '#286147'
  op-red: '#97372f'
  booked: '#365498'
  booked-bg: '#edf0fa'
  paid: '#116b4e'
  paid-bg: '#e5f3ed'
  waiting: '#995909'
  waiting-bg: '#fbefdc'
  cancelled: '#674e9d'
  cancelled-bg: '#f0eafa'
typography:
  tagline:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '17px'
    fontWeight: 300
    lineHeight: 1.45
    letterSpacing: '0.088em'
  display:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '42px'
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: '-0.022em'
  headline:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '30px'
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: '-0.022em'
  compact-headline-min:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '21px'
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: '-0.022em'
  compact-headline-max:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '25px'
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: '-0.022em'
  title:
    fontFamily: 'Inter, sans-serif'
    fontSize: '19px'
    fontWeight: 600
    lineHeight: 1.45
    letterSpacing: '-0.3px'
  operator-headline:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '34px'
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: '-0.022em'
  operator-title:
    fontFamily: 'Inter, sans-serif'
    fontSize: '23px'
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: '-0.55px'
  body:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '15px'
    fontWeight: 400
    lineHeight: 1.45
  button:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '15px'
    fontWeight: 600
    lineHeight: 1.45
  label:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '14px'
    fontWeight: 600
    lineHeight: 1.45
  input:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '16px'
    fontWeight: 400
    lineHeight: 1.45
  badge:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '13px'
    fontWeight: 650
    lineHeight: 1.1
  navigation:
    fontFamily: 'Inter, "Segoe UI", sans-serif'
    fontSize: '15px'
    fontWeight: 650
    lineHeight: 1.45
rounded:
  operator-input: '8px'
  operator-button: '9px'
  field: '10px'
  button: '11px'
  period: '12px'
  panel: '16px'
  pill: '40px'
spacing:
  period: '4px'
  label: '8px'
  icon: '9px'
  record: '10px'
  inline: '12px'
  toolbar: '16px'
  form: '18px'
  grid: '22px'
  panel: '24px'
  workspace: '36px'
components:
  button-primary:
    backgroundColor: '{colors.noir}'
    textColor: '{colors.white}'
    typography: '{typography.label}'
    rounded: '{rounded.button}'
    padding: '11px 18px'
  button-primary-hover:
    backgroundColor: '{colors.plum}'
    textColor: '{colors.white}'
  button-secondary:
    backgroundColor: '{colors.white}'
    textColor: '{colors.noir}'
    typography: '{typography.button}'
    rounded: '{rounded.button}'
    padding: '11px 18px'
  button-secondary-hover:
    backgroundColor: '{colors.highlight}'
    textColor: '{colors.noir}'
  input:
    backgroundColor: '{colors.white}'
    textColor: '{colors.noir}'
    typography: '{typography.input}'
    rounded: '{rounded.field}'
    padding: '12px 15px'
  input-disabled:
    backgroundColor: '{colors.ivory}'
    textColor: '{colors.muted}'
  nav-selected:
    backgroundColor: '{colors.gold}'
    textColor: '{colors.noir}'
    typography: '{typography.navigation}'
    rounded: '{rounded.button}'
    padding: '13px 18px'
  status-paid:
    backgroundColor: '{colors.paid-bg}'
    textColor: '{colors.paid}'
    typography: '{typography.badge}'
    rounded: '{rounded.pill}'
    padding: '8px 12px'
  panel:
    backgroundColor: '{colors.white}'
    textColor: '{colors.noir}'
    rounded: '{rounded.panel}'
    padding: '{spacing.panel}'
  period-selected:
    backgroundColor: '{colors.noir}'
    textColor: '{colors.white}'
    typography: '{typography.label}'
    rounded: '{rounded.button}'
    padding: '9px 15px'
  operator-primary:
    backgroundColor: '{colors.noir}'
    textColor: '{colors.white}'
    typography: '{typography.label}'
    rounded: '{rounded.operator-button}'
    padding: '10px 19px'
  operator-panel:
    backgroundColor: '{colors.white}'
    textColor: '{colors.noir}'
    rounded: '{rounded.panel}'
    padding: '30px 32px'
---

# Design System: BeautyLedger Admin

## Overview

**Creative North Star: "The Salon Ledger"**

An owner reading the day's takings should be able to start at the total, move down the column and find the payment that explains it. The page stays warm, calm and precise. An Espresso Noir rail frames the workspace, while white panels on Ivory give names, times and amounts room to stand out.

Operators use the same palette with a horizontal bar. The current destination has a Gold underline, so a selected shop can have its own highlight in the directory below. Fine borders keep those two choices legible without decorative clutter or heavy shadows.

**Key Characteristics:**

- Espresso Noir anchors navigation, primary actions and prominent amounts.
- Gold marks the current destination, with a different treatment for each workspace.
- Names lead rows. Amounts line up at the right edge of report tables.
- White panels group related records, with fine rules between rows.

## Colors

The defaults come from [style.css](src/style.css). [Directory badges](src/Directory.tsx), [reports](src/reports.css) and [operator controls](src/operator.css) give these colors specific jobs.

### Primary

**Espresso Noir** carries titles, the main action and the dark navigation surface. **Midnight Plum** is the owner primary button's hover color. White labels sit on both.

### Secondary

**Gold** fills the active owner destination and underlines the active operator destination. On the Espresso Noir rail and menu, keyboard focus stays Gold. **Pale Gold** marks a selected shop, selected report topic or hovered secondary action.

**Bronze** is the default for accent text and focus on light surfaces. [Branding](src/branding.ts) checks the salon color separately for each role. Text (`--accent`) needs 4.5:1 against Pale Gold and outlines (`--focus`) need 3:1 against Sand. Each falls back to Bronze when needed. Keep the saved color for the swatch, preview trim and salon monogram. Edit branding previews the selected service label and its focus ring.

**Soft Taupe** marks comparison days in the sales chart. The selected or hovered day turns Espresso Noir. Negative values have diagonal stripes. In the payment split, Espresso Noir represents cash and **Mint** represents verified bank payments. When both amounts are zero, the track is empty.

### Tertiary

| Badge               | Examples                                      |
| ------------------- | --------------------------------------------- |
| Booking Blue        | Booked                                        |
| Payment Green       | In service, Paid, Reviewed                    |
| Amber               | Checked in, Awaiting verification, Payout due |
| Violet              | Transfer rejected, No-show, Cancelled         |
| Bronze on Pale Gold | Other labels                                  |

Each badge pairs the text color with a light tint. The same colors rotate through customer initials independently of status. **Cranberry** marks alerts. Operator notices use their own green for completed work and red for failures.

### Neutral

**Ivory** separates the white working surfaces. **Muted brown** carries supporting copy. **Linen** divides rows and panel edges. **Sand** gives fields and secondary buttons a stronger outline.

**The Selection Rule.** An owner can find the active section by its Gold row. An operator can find it by the Gold line under its name. Both expose `aria-current`.

## Typography

[Inter](../../packages/shared/assets/fonts/) ships locally as WOFF2 with `font-display: swap`. Use Semibold (600) for every heading, totals and primary actions. Use Light for the tagline, Regular for body copy and Medium for navigation. The files include the [Inter 4.1](https://github.com/rsms/inter/releases/tag/v4.1) license.

### Hierarchy

- **Display and page titles.** The sign-in heading is the largest. Operator page titles are slightly larger than owner titles.
- **Amounts.** The main report figure scales with `clamp(24px, 2.2vw, 34px)`. Its compact tracking and adjacent chevron distinguish a drill-down from a text heading.
- **Body and labels.** Inter sets the reading rhythm at 1.45 line height. Use the smaller metadata and badge roles for supporting detail. The operator workspace starts at 14px.

**The Amount Rule.** Keep tabular figures in record grids and reports. Read the last column vertically to check alignment, then follow the amount back to its label.

## Layout

The dimensions below reflect the combined styles in [style.css](src/style.css) and [directory.css](src/directory.css). More specific panel and record selectors override the generic form styles.

| Surface             | Wide layout                                                                                                    | When space narrows                                                                                                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner shell         | A sticky 242px rail keeps the salon and current destination visible.                                           | At 980px and below a compact sticky bar shows the salon, section and Menu button. A native dialog holds navigation. At very large text sizes the Menu icon keeps its accessible name. At 740px and below titles scale from 21px to 25px. |
| Owner panels        | 24px padding with 22px between report groups                                                                   | Padding drops to 18px at 1100px and 16px at 760px. The transactions panel has its own 24px inset.                                                                                                                                        |
| Reports             | Sales and payments share a 1.65fr / 1fr grid. The panels below split evenly. Wide tables have sticky headings. | At 1100px the panels stack. Within 840px of table space, wide rows become labelled fields. Keep the bill number and amount together at the top.                                                                                          |
| Records and editors | A list and detail pair uses 1.85fr / 1fr, with at least 292px for detail.                                      | At 1100px the pair tightens. At 760px it stacks and rows use two content columns plus an 18px chevron slot. Visit editors stack at 1080px and transaction editors at 1100px.                                                             |
| Operator            | The content width is the lesser of 1180px and 92%. A shop list takes 27% with a 270px minimum.                 | At 1090px the list narrows. At 920px it moves above detail. At 640px type and controls tighten. At 600px navigation uses two columns. At 370px the destination icons disappear.                                                          |
| Sign-in             | The brand occupies 42% with a 400px minimum. The form caps at 400px.                                                             | At 820px the brand moves above the form.                                                                                                                                                                                                 |

## Elevation & Depth

Most depth comes from the change between Ivory and white. The owner panel has a border and no shadow.

### Shadow Vocabulary

- The selected catalog segment lifts slightly (`0 1px 3px #211b1910`).
- Operator boxes and dialogs use two faint edges (`0 3px 7px #372a1c03, 0 1px 2px #372a1c05`).
- The operator bar's inset line marks selection. Password confirmations appear inline within the sign-in form and clear before MFA.

**The Surface Rule.** Separate ordinary records with a fine divider. Reserve visible lift for selected controls and operator dialogs.

## Shapes

The owner shell uses 16px panel corners, 11px buttons and 10px fields. Operator buttons and fields tighten to 9px and 8px respectively. Rows meet at square edges. Circular monograms and rounded badges break up long runs of text.

## Components

- **Brand.** [Brand](src/Brand.tsx) gives a configured salon logo priority. The desktop sign-in, salon sidebar and mobile menu use the [ivory signature](public/BeautyLedger_Ivory.svg) on Espresso Noir. Center the signature above the sidebar links. The compact sign-in header uses the [primary signature](public/BeautyLedger_Primary.svg) or the [wordmark](public/BeautyLedger_Wordmark.svg) on Warm Ivory. Use the [micro emblem](public/favicon.svg) for the operator toolbar and favicon. Preserve the outlined lettering and proportions. Receipts show the salon's own logo when available.
- **Primary and secondary buttons.** A solid action leads a task. Owner actions use 11px by 18px padding, with a 46px minimum height for primary actions. The outlined alternative uses a white fill. Disabled buttons drop to 60% opacity. The operator primary uses 10px by 19px padding and a 44px minimum.
- **Fields.** Labels sit 8px above their controls. Owner inputs use 12px by 15px padding and a 48px minimum height. Disabled fields turn Ivory with muted brown text. Keep alerts next to the affected task. The default focus outline is 3px with a 2px offset.
- **Navigation.** An 18px icon and title share each owner row. The operator bar uses a 72px minimum desktop height and an inset Gold focus outline. Escape closes the salon menu and restores focus to Menu. Dialogs scroll independently and keep the page behind them still.
- **Records and badges.** A 70px minimum row aligns its contents with the column headings. A 6px dot shares the status label's color. Keep the text visible when the table headings disappear.
- **Report panels.** The pressed period uses white on Espresso Noir. The selected topic uses semibold text, a Pale Gold surface and a 3px Espresso Noir underline. Keep both `aria-pressed` and an independent focus ring. Monthly chart days have at least 44px of width, with horizontal panning and a day selector.
- **Sales detail.** Long reports offer shortcuts to daily totals, issued bills and sales lines. At 980px and below, show five detail rows per page with previous, next and direct range selection. Keep summary totals visible. Print all rows on landscape A4 with 12mm margins, omitting navigation, controls and charts. CSV includes the full report.
- **Returning from details.** Bills, expenses, cash drawers and appointment dates opened from report tables return to the original topic, period, date and row. Preserve the selected range, scroll position and keyboard focus, including when the same bill appears in two tables.
- **Shop directory.** The selected shop combines a tinted background with a border. The adjacent details retain the shop identity above the operational actions.

The [panel examples](.impeccable/design.json) use sample amounts. Their generated color ramps are reference swatches. The frontmatter contains the implemented values.

## First-time setup and product tour

The [setup wizard](src/SetupWizard.tsx) opens after a new administrator verifies their first sign-in. Keep the salon name visible, use the existing employee and catalog editors, and show saved values when the administrator returns. Distinguish an unavailable list from an empty one. Completing the guide never implies that a service is active or an invitation has been accepted.

The [product tour](src/ProductTour.tsx) sits in the normal page flow. Keep each instruction short and highlight one working control at a time. **Show me** brings the control into view and gives it keyboard focus. Keep the tour out of forms, dialogs and printed reports. Setup and the tour remain available in **Setup & tour** on desktop and in the mobile menu.

## Do's and Don'ts

### Do:

- **Do** retain the 3px focus outline when adding a new owner action.
- **Do** keep the 6px status dot beside a readable label.
- **Do** check the 760px row layout with a long name and a full LKR amount.
- **Do** check Appointments, Catalog, the payment filter and the month picker at 320px with double-size text.

### Don't:

- **Don't** cover records or form controls with fixed notices.
- **Don't** use an unchecked salon color for text or focus outlines.
- **Don't** show a colored payment split when both cash and verified bank totals are zero.
