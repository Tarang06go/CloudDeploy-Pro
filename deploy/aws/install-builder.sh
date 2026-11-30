#!/usr/bin/env bash
# Install only on an operator-managed Linux workload host, before starting the executor.
set -euo pipefail
name=kavyr-build
base=/var/lib/kavyr-build
command -v dockerd-rootless-setuptool.sh >/dev/null
id "$name" >/dev/null 2>&1 || useradd --create-home --home-dir "$base/home" --shell /usr/sbin/nologin "$name"
uid=$(id -u "$name")
[[ $(id -Gn "$name") == "$name" ]] || { echo 'Builder account must have no supplementary groups.' >&2; exit 1; }
install -d -m 0755 "$base"
disk="$base/cache.ext4"
data="$base/data"
install -d "$data"
if [[ ! -e "$disk" ]]; then
  truncate -s 4G "$disk.new"
  mkfs.ext4 -q "$disk.new"
  mv "$disk.new" "$disk"
fi
grep -qF "$disk $data " /etc/fstab || echo "$disk $data ext4 loop,nosuid,nodev 0 0" >> /etc/fstab
mountpoint -q "$data" || mount "$data"
chown "$name:$name" "$data"
scratch="$base/checkout"
install -d -m 0700 "$scratch"
if [[ ! -e "$base/checkout.ext4" ]]; then
  truncate -s 2G "$base/checkout.new"
  mkfs.ext4 -q "$base/checkout.new"
  mv "$base/checkout.new" "$base/checkout.ext4"
fi
grep -qF "$base/checkout.ext4 $scratch " /etc/fstab || echo "$base/checkout.ext4 $scratch ext4 loop,nosuid,nodev,noexec 0 0" >> /etc/fstab
mountpoint -q "$scratch" || mount "$scratch"
runuser -u "$name" -- mkdir -p "$base/home/.config/docker"
printf '{"data-root":"%s","dns":["1.1.1.1"],"log-driver":"local"}\n' "$data" |
  runuser -u "$name" -- sh -c 'umask 077; f=$(mktemp "$HOME/.config/docker/daemon.XXXXXX"); cat > "$f"; mv -f "$f" "$HOME/.config/docker/daemon.json"'

# Attach rules to the outer slirp process UID, outside the builder namespace.
# Only the system DNS stub is allowed on loopback. Drop metadata, host and VPC traffic.
iptables -N KAVYR_BUILD_OUT 2>/dev/null || true
if ! iptables -C KAVYR_BUILD_OUT -j RETURN 2>/dev/null; then
  for proto in udp tcp; do iptables -A KAVYR_BUILD_OUT -p "$proto" -d 127.0.0.53 --dport 53 -j ACCEPT; done
  iptables -A KAVYR_BUILD_OUT -m addrtype --dst-type LOCAL -j REJECT
  for net in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/4; do iptables -A KAVYR_BUILD_OUT -d "$net" -j REJECT; done
  iptables -A KAVYR_BUILD_OUT -j RETURN
fi
iptables -C OUTPUT -m owner --uid-owner "$uid" -j KAVYR_BUILD_OUT 2>/dev/null || iptables -I OUTPUT -m owner --uid-owner "$uid" -j KAVYR_BUILD_OUT
ip6tables -C OUTPUT -m owner --uid-owner "$uid" -j REJECT 2>/dev/null || ip6tables -I OUTPUT -m owner --uid-owner "$uid" -j REJECT
loginctl enable-linger "$name"
systemctl start "user@$uid.service"
systemctl set-property "user-$uid.slice" MemoryMax=850M MemorySwapMax=1G TasksMax=384 CPUQuota=100%
as_builder() { runuser -u "$name" -- env XDG_RUNTIME_DIR="/run/user/$uid" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" "$@"; }
as_builder systemctl --user reset-failed docker.service 2>/dev/null || true
as_builder dockerd-rootless-setuptool.sh install --force
as_builder systemctl --user enable --now docker
as_builder docker --host "unix:///run/user/$uid/docker.sock" info --format '{{json .SecurityOptions}}' | grep -q 'name=rootless'
