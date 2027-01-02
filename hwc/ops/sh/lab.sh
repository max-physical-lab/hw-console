# The lab file (sourced by deploy-switch.sh): which machines this host knows, for the app shell's list (hwc/serve/hubs.py reads it).
# A live deploy puts the project's hubs (its services with a `page`) into it, in place; a machine appears by being deployed.
lab_register() {  # lab_register <ops.json>
  lab=${HWC_LAB_FILE:-$HOME/.hwc/lab.json}
  ips='{}'  # host -> address, of the hosts whose address is known here
  for h in $(jq -r '.hosts | keys[]' "$1"); do
    ip=$(hwc_ops=$1 ops_host_ip "$h")
    [ -z "$ip" ] || ips=$(printf '%s' "$ips" | jq -c --arg h "$h" --arg ip "$ip" '.[$h] = $ip')
  done
  entry=$(jq -c --argjson ips "$ips" '. as $o | {id: .project, title: (.title // (.slug[:1] | ascii_upcase) + .slug[1:]),
    hubs: [.services | to_entries[] | select(.value.page and $ips[.value.host]) |
      {name: .key, origin: "http://\($ips[.value.host]):\(.value.port)", views: ({control: .value.page} + (.value.views // {}))}]}' "$1") || return 1
  [ "$(printf '%s' "$entry" | jq '.hubs | length')" != 0 ] || return 0
  mkdir -p "$(dirname "$lab")" || return 1
  old=$(jq -c . "$lab" 2>/dev/null); old=${old:-'{"schema": "hwc.lab/1", "machines": []}'}
  printf '%s' "$old" | jq --argjson e "$entry" 'if any(.machines[]; .id == $e.id) then .machines |= map(if .id == $e.id then $e else . end)
    else .machines += [$e] end' > "$lab.$$" && mv "$lab.$$" "$lab"
}
