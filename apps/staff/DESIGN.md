---
name: 'BeautyLedger Staff'
description: 'Phone and tablet controls for appointments, billing and sync in the Android and iOS staff app.'
colors:
  noir: '#211b19'
  gold: '#c4a47c'
  ivory: '#faf7f2'
  taupe: '#b8a99a'
  white: '#ffffff'
  accent: '#765432'
  highlight: '#f4eadb'
  muted: '#685e59'
  border: '#e7e1da'
  outline: '#d6ccc1'
  warning: '#a12d39'
  good: '#14634c'
  block: '#f1ece5'
  booked: '#365498'
  booked-bg: '#edf0fa'
  paid: '#116b4e'
  paid-bg: '#e5f3ed'
  waiting: '#995909'
  waiting-bg: '#fbefdc'
  cancelled: '#674e9d'
  cancelled-bg: '#f0eafa'
typography:
  display:
    fontFamily: 'Inter'
    fontSize: '30px'
    fontWeight: 600
  headline:
    fontFamily: 'Inter'
    fontSize: '28px'
    fontWeight: 600
    letterSpacing: '-0.9px'
  title:
    fontFamily: 'Inter'
    fontSize: '22px'
    fontWeight: 600
    letterSpacing: '-0.6px'
  section:
    fontFamily: 'Inter'
    fontSize: '18px'
    fontWeight: 600
    letterSpacing: '-0.35px'
  month:
    fontFamily: 'Inter'
    fontSize: '17px'
    fontWeight: 600
  action:
    fontFamily: 'Inter'
    fontSize: '16px'
    fontWeight: 600
  input:
    fontFamily: 'Inter'
    fontSize: '16px'
    fontWeight: 400
  name:
    fontFamily: 'Inter'
    fontSize: '15px'
    fontWeight: 600
  label:
    fontFamily: 'Inter'
    fontSize: '14px'
    fontWeight: 600
  money:
    fontFamily: 'Inter'
    fontSize: '14px'
    fontWeight: 600
    fontFeature: '"tnum"'
  meta:
    fontFamily: 'Inter'
    fontSize: '13px'
    fontWeight: 400
    lineHeight: '19px'
  badge:
    fontFamily: 'Inter'
    fontSize: '12px'
    fontWeight: 600
  tab:
    fontFamily: 'Inter'
    fontSize: '11px'
    fontWeight: 400
rounded:
  filter: '9px'
  symbol: '10px'
  square: '11px'
  button: '12px'
  pick: '13px'
  book: '14px'
  list: '15px'
  visit: '17px'
  sheet: '18px'
  picker: '20px'
  badge: '24px'
spacing:
  filter: '4px'
  compact: '6px'
  field: '8px'
  group: '10px'
  inline: '12px'
  row: '14px'
  browse: '16px'
  content: '20px'
  wide: '26px'
components:
  button-primary:
    backgroundColor: '{colors.noir}'
    textColor: '{colors.white}'
    typography: '{typography.action}'
    rounded: '{rounded.button}'
    padding: '12px 15px'
  button-subtle:
    textColor: '{colors.accent}'
    typography: '{typography.label}'
    rounded: '{rounded.button}'
    padding: '12px 6px'
  button-next:
    backgroundColor: '{colors.noir}'
    textColor: '{colors.white}'
    typography: '{typography.action}'
    rounded: '{rounded.button}'
    padding: '12px 15px'
  input:
    backgroundColor: '{colors.white}'
    textColor: '{colors.noir}'
    typography: '{typography.input}'
    rounded: '{rounded.button}'
  status-paid:
    backgroundColor: '{colors.paid-bg}'
    textColor: '{colors.paid}'
    typography: '{typography.badge}'
    rounded: '{rounded.badge}'
    padding: '7px 11px'
  sheet:
    backgroundColor: '{colors.white}'
    rounded: '{rounded.sheet}'
    padding: '{spacing.content}'
  nav-selected:
    backgroundColor: '{colors.gold}'
    textColor: '{colors.noir}'
    rounded: '{rounded.badge}'
    padding: '6px 16px'
  day-picker:
    backgroundColor: '{colors.noir}'
    textColor: '{colors.ivory}'
    typography: '{typography.month}'
    rounded: '{rounded.picker}'
    padding: '8px'
  visit:
    backgroundColor: '{colors.white}'
    textColor: '{colors.noir}'
    typography: '{typography.name}'
    rounded: '{rounded.visit}'
    padding: '{spacing.row}'
  visit-selected:
    backgroundColor: '{colors.highlight}'
    textColor: '{colors.noir}'
    typography: '{typography.name}'
    rounded: '{rounded.visit}'
    padding: '{spacing.row}'
  visit-blocked:
    backgroundColor: '{colors.block}'
    textColor: '{colors.noir}'
    rounded: '{rounded.visit}'
    padding: '{spacing.row}'
  square:
    backgroundColor: '{colors.white}'
    textColor: '{colors.muted}'
    rounded: '{rounded.square}'
    width: '44px'
    height: '44px'
---

# Design System: BeautyLedger Staff

## Overview

**Creative North Star: "The Appointment Book"**

A staff member should be able to scan the times down the left edge, find the customer's name and read the service beside it. The screen feels warm, calm and precise. An Espresso Noir calendar holds the week together and one Gold circle marks the selected date.

Checkout keeps the same discipline. Service names start each line, amounts finish it and the total sits beside the action that commits the payment. Fine borders separate the groups. A blocked time has a dashed edge, so it remains distinct even when the user glances past its label. Avoid decorative clutter and heavy shadows.

**Key Characteristics:**

- A steady time column anchors the appointment list.
- Espresso Noir groups the calendar and primary actions. Gold marks the current choice.
- Names, times and amounts carry more weight than their supporting details.
- Flat white sheets and fine rules separate groups on Ivory.

## Colors

[theme.ts](theme.ts) supplies the shared colors. [Controls](Controls.tsx), [Layout](Layout.tsx) and the [agenda](AgendaList.tsx) assign them to specific states.

### Primary

**Espresso Noir** carries customer names, prominent amounts and page titles on light surfaces. The calendar, tablet navigation rail and primary actions use Espresso Noir as a background with light content.

### Secondary

**Gold** fills a selected date and the area around a selected navigation icon. It outlines today and the selected appointment. **Pale Gold** fills the selected appointment and customer initials. **Bronze** carries secondary actions and the confirmed cash amount.

### Tertiary

| Status                                | Treatment                 |
| ------------------------------------- | ------------------------- |
| Booked                                | Booking Blue on its tint  |
| In service, Paid                      | Payment Green on its tint |
| Checked in, Awaiting verification     | Amber on its tint         |
| Transfer rejected, No-show, Cancelled | Violet on its tint        |
| Other states                          | Bronze on Pale Gold       |

**Brick Red** draws attention to warnings, including a repeated item at checkout. **Evergreen** marks positive feedback. Keep these messages distinct from the dot and label of a visit status.

### Neutral

**Ivory** surrounds the calendar and agenda. White carries sheets and fields. **Linen** separates rows, while **Sand** marks an editable boundary. **Muted brown** carries duration, service detail and helper copy. Blocked time uses **Oat** with a dashed Sand edge.

**The Date Rule.** A Gold outline means today. A filled Gold circle means selected. When both refer to the same date, the fill takes precedence and the accessible label still identifies today.

## Typography

The app loads [Inter](theme.ts) through Expo. Use Semibold (600) for all screen titles, section headings, totals and key actions. Regular and Medium carry supporting text.

### Hierarchy

The frontmatter and browser previews express native sizes in px for portability. In [the app](Controls.tsx), use the same numbers as React Native layout units and allow native text scaling. A minimum height is a floor, so a longer label can still grow.

- **Display and headline.** Sign-in uses the largest standard heading. Today and My profile share the compact, tightly tracked headline. The month sits one step below a section title.
- **Task and section titles.** Use tabular Inter Semibold for the numeric part of a final total. The smaller section role introduces groups such as Appointments.
- **Names and times.** Customer names use semibold Inter. The hour uses tabular figures at 16 units, with AM or PM below in smaller text. Supporting details use the 13/19 metadata style.
- **Money and actions.** Breakdown values use semibold tabular figures. The checkout action gives its verb and amount equal weight. A successful cash payment enlarges the receipt amount to 31 units in Bronze.

**The Total Rule.** In a breakdown, align the values at the trailing edge. In the final total, keep LKR visible alongside the larger number. In the confirmation action, keep the amount with its verb.

## Layout

[App.tsx](App.tsx) and [Panes](Layout.tsx) switch on available window width. The layout responds to the current window, including a resized tablet.

| Surface         | Below 760 units                                                                            | From 760 units                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Navigation      | Five labelled destinations in a white bottom bar                                           | A 100-unit Espresso Noir rail with the account at the bottom                                                                 |
| List and detail | Focused detail takes the visible pane. The calendar retains the list while detail is open. | List and detail sit side by side. The detail pane uses 36% with a minimum width of 312.                             |
| Pane spacing    | 20 units around the content and 16 between groups                                          | The list inset increases to 26. The detail keeps its own content inset.                                             |
| Profile         | A single column                                                                            | The profile overview can split when the font scale is at most 1.25. Larger text and deeper pages retain one column. |

The cash screen centers a column up to 640 units wide. The bill uses 16-unit insets and 10-unit gaps. On tablets the catalog expands to 24-unit insets and 16-unit gaps. Product tiles can wrap from a nominal 48.8% width with a minimum of 188. The [date picker](DayPicker.tsx) shortens month names using the measured width and font scale.

## Elevation & Depth

The core controls have no shadow or Android elevation. A white sheet, its Linen edge and the Ivory background establish depth. The white detail pane has a left divider. A selected appointment changes fill and border together.

The [profile modal](Profile.tsx) uses the native slide transition. Press feedback on shared actions is an immediate opacity change. The browser examples provide keyboard focus for inspection. They do not add hover behavior to the native app.

**The Surface Rule.** Use the existing border and fill changes to distinguish active, blocked and ordinary rows. Check that all three remain recognizable without a shadow.

## Shapes

Shared buttons and inputs use 12-unit corners. The Back control is a 44-unit square with 11-unit corners. Appointment cards use 17, sheets use 18 and the calendar uses 20. Circular dates and avatars remain distinct from the longer status badges.

## Components

- **Brand and account.** The [gold emblem](assets/splash-icon.png) opens on Espresso Noir. Activation uses the [primary signature](assets/BeautyLedger_Primary.png) or [wordmark](assets/BeautyLedger_Wordmark.png) on Warm Ivory. The tablet rail pairs the salon logo or [app icon](assets/icon.png) with the BeautyLedger name. The account sits at the opposite end of the rail. On the phone calendar, initials beside Book open the profile and receipts.
- **Action and Next.** The centered primary action starts at 50 units high with 12 vertical and 15 horizontal padding. The subtle variant uses Bronze text on a transparent surface and a 44-unit minimum. Next starts at 56, gives the verb flexible space and ends with the optional amount and arrow. Pressed and disabled actions use half opacity. Disabled actions also expose their state and block input.
- **Fields and choices.** A standard input has a 50-unit minimum height and 14-unit horizontal inset. Select adds a chevron, expands choices inline and checks the current choice. Preserve its expanded state for assistive technology. The sign-in field has a separate 52-unit minimum.
- **Sheets and totals.** White sheets use a one-unit border, 20 units of padding and 12-unit gaps. A fine rule separates the final total from individual charges. Let long labels wrap before losing an amount.
- **Status.** The badge places a dot and explicit text inside 7 vertical and 11 horizontal units of padding. A pending sync message stays separate from the payment or visit status.
- **Calendar.** The weekday row starts on Monday. The 36-unit circle sits in a cell at least 46 units high. The month and arrow controls have a 44-unit minimum height. Week and month views share the date states.
- **Appointment.** A 56-unit time column and 12-unit gap precede the card. Inside, a 14-unit inset frames the name, service and stylist, status and duration. Keep the time, customer, service, performer, duration and status together in the accessible label.
- **Navigation.** The selected icon sits on a Gold capsule with 6 vertical and 16 horizontal units of padding. Phone captions use Espresso Noir for the current action. Rail captions remain Ivory. Both expose the selected tab.

The [component previews](.impeccable/design.json) illustrate the native controls with sample data. Their generated color ramps are reference swatches. The frontmatter records the implemented values.

## Do's and Don'ts

### Do:

- **Do** keep the 56-unit time column aligned across visits and blocked intervals.
- **Do** check the 760-unit switch and the profile layout above 1.25 font scale.
- **Do** keep the LKR amount readable in the 56-unit minimum checkout action.

### Don't:

- **Don't** fill two dates with Gold when today and the selected date differ.
- **Don't** replace the dashed blocked interval with a standard white appointment.
- **Don't** use the green Paid badge as proof that pending device changes have synced.
