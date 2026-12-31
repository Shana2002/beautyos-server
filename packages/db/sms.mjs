// Only a trusted deployment can choose the gateway. Secrets are read separately by the worker.
export function smsMode(cfg, endpoint = process.env.SMS_GATEWAY_URL) {
  if (cfg.env === 'local') return 'preview'
  if (cfg.disposable || !endpoint || !URL.canParse(endpoint)) return 'unavailable'
  const url = new URL(endpoint)
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
    ? 'live'
    : 'unavailable'
}
