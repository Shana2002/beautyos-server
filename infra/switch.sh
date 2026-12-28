# Requires the caller's environment-specific dc function.
switch(){
  [[ $1 == blue || $1 == green ]] || return 1
  printf 'reverse_proxy %s:4810\n' "$1" >.local/edge/active.next || return 1
  mv .local/edge/active.next .local/edge/active.caddy || return 1
  dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
}
