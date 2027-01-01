import { appName, endorsement } from '../../packages/shared/src/brand.ts'
import { logoFile } from '../../packages/shared/src/shop.ts'

const deadline = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Colombo',
})

function content(kind, salon) {
  const invitation = "If you weren't expecting this invitation, you can ignore it."
  const reset =
    "If you didn't request a reset, you can ignore this email. Your password will stay the same."
  switch (kind) {
    case 'owner':
      return {
        subject: `Set up your salon on ${appName}`,
        title: 'Your salon is ready',
        intro: `You've been invited to manage ${salon}. Create your password, then sign in and connect your authenticator app to finish setup.`,
        action: 'Set up my account',
        note: invitation,
      }
    case 'invite':
      return {
        subject: `Your ${appName} team invitation`,
        title: 'Join the team',
        intro: `${salon} has invited you to join their team on ${appName}. Set a password to accept the invitation, then sign in with this email address.`,
        action: 'Accept invitation',
        note: invitation,
      }
    case 'recover':
      return {
        subject: `Reset your ${appName} password`,
        title: 'Reset your password',
        intro: `We received a request to reset your password for ${salon}. Choose a new password to sign back in.`,
        action: 'Reset password',
        note: reset,
      }
    case 'recovery':
      return {
        subject: `Your administrator requested a ${appName} password reset`,
        title: 'Set a new password',
        intro: `An administrator at ${salon} requested a password reset for your account. Only you can choose the new password.`,
        action: 'Reset password',
        note: 'If this was unexpected, check with your salon administrator before using the link.',
      }
    case 'ready':
      return {
        subject: `Your ${appName} account is ready`,
        title: 'Welcome to the team',
        intro: `Your password for ${salon} is set. Sign in with this email address and your new password.`,
        action: 'Sign in',
        note: "If you didn't set up this account, contact your salon administrator.",
      }
    case 'changed':
      return {
        subject: `Your ${appName} password was changed`,
        title: 'Password changed',
        intro: `Your password for ${salon} has changed. You've been signed out on all devices. Use your new password the next time you sign in.`,
        action: 'Sign in',
        note: "If you didn't make this change, reset your password from the salon sign-in page and contact your administrator immediately.",
      }
    default:
      throw Error('Unknown account email')
  }
}

const escape = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

export function accountEmail(cfg, shop, kind, url, expires) {
  const { subject, title, intro, action, note } = content(kind, shop.name)
  const timing = expires
    ? `Use this link once within one hour. It expires on ${deadline.format(expires)} (Sri Lanka time). Keep it private.`
    : ''
  const text = [title, intro, action, url, timing, note, shop.host, appName, endorsement]
    .filter(Boolean)
    .join('\n\n')
  const href = escape(url)
  const api =
    cfg.env === 'local' ? 'http://api.localhost:' + cfg.webPort : 'https://api.' + cfg.base
  const prefix = api + '/api/branding/' + shop.installation + '/'
  const { logoUrl, accentColor } = shop.branding ?? {}
  const logo =
    logoUrl?.startsWith(prefix) && logoFile.test(logoUrl.slice(prefix.length))
      ? `<img src="${escape(logoUrl)}" alt="" style="display:block;max-height:56px;max-width:156px;margin:0 0 22px">`
      : ''
  const accent = /^#[a-f0-9]{6}$/i.test(accentColor) ? accentColor : '#c4a47c'
  // Keep the action and salon identity readable when the mail client blocks images or CSS.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(subject)}</title>
<style>
@media only screen and (max-width:520px) {
  .edge { padding:16px 10px !important }
  .pad { padding:26px 22px !important }
  .mast { padding:20px 22px !important }
  h1 { font-size:26px !important;line-height:32px !important }
  .button { width:100% !important }
}
.action:hover { background-color:#765432 !important;border-color:#765432 !important }
.action:focus { outline:3px solid #765432;outline-offset:4px }
</style>
</head>
<body style="margin:0;padding:0;background:#faf7f2;font-family:Inter,'Segoe UI',Arial,sans-serif;color:#211b19">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escape(intro)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#faf7f2">
<tr><td class="edge" align="center" style="padding:40px 16px">
<!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px;table-layout:fixed;border-radius:14px;border:1px solid #e7e1da">
<tr><td class="mast" bgcolor="#211b19" style="padding:24px 36px;border-radius:13px 13px 0 0;border-bottom:4px solid ${accent};color:#faf7f2;font:28px/34px Georgia,serif;letter-spacing:-0.6px">${appName}</td></tr>
<tr><td class="pad" style="padding:34px 36px;overflow-wrap:anywhere;word-wrap:break-word">
${logo}
<h1 style="margin:0 0 14px;font-size:30px;line-height:38px;font-weight:600;letter-spacing:-0.6px;color:#211b19">${escape(title)}</h1>
<p style="margin:0;font-size:16px;line-height:25px">${escape(intro)}</p>
<table role="presentation" class="button" cellspacing="0" cellpadding="0" style="margin:24px 0 0">
<tr><td align="center" bgcolor="#211b19" style="border-radius:9px">
<a class="action" href="${href}" style="display:block;background:#211b19;border:13px solid #211b19;border-left-width:24px;border-right-width:24px;border-radius:9px;font-size:16px;line-height:22px;font-weight:600;color:#ffffff;text-align:center;text-decoration:none">${action}</a>
</td></tr></table>
${timing ? `<p style="margin:16px 0 0;font-size:14px;line-height:22px;color:#685e59">${escape(timing)}</p>` : ''}
<p style="margin:24px 0 0;padding-top:20px;border-top:1px solid #e7e1da;color:#685e59;font-size:14px;line-height:22px">${escape(note)}</p>
${
  timing
    ? `<p style="margin:16px 0 0;color:#685e59;font-size:13px;line-height:20px">If the button doesn’t work, copy this link into your browser.<br>
<a href="${href}" style="color:#765432;word-break:break-all;text-decoration:underline">${href}</a></p>`
    : ''
}
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
<p style="margin:20px 0 0;font-size:13px;line-height:20px;color:#685e59;word-break:break-all">${escape(shop.host)}</p>
<p style="margin:2px 0 0;font-size:12px;line-height:19px;color:#685e59">${endorsement}</p>
</td></tr></table>
</body></html>`
  return { subject, text, html }
}
