#!/data/data/com.termux/files/usr/bin/bash
# Vision Eco Mode installer. Run in native Termux, not inside Debian.
set -euo pipefail
if [[ "${PREFIX:-}" != "/data/data/com.termux/files/usr" ]]; then
  echo "Open the normal Termux shell (exit Debian) before installing."
  exit 1
fi
if [[ ! -t 0 ]]; then
  echo "Run interactively in Termux."
  exit 1
fi
umask 077
echo "Confirm the previous hourly loop is stopped with Ctrl+C and Tampermonkey Auto Train is OFF."
read -r -p "Continue? [y/N] " answer
[[ "$answer" =~ ^[Yy]$ ]] || exit 0
termux-wake-unlock
pkg install -y termux-api util-linux coreutils
command -v proot-distro >/dev/null
command -v flock >/dev/null
# Check the existing installation without exposing saved session contents.
proot-distro login debian -- /bin/bash -lc 'test -f /root/Kings-reach/vision/train.py && test -x /root/vision-env/bin/python && test -x /usr/bin/chromium && test -s /root/.vision-private/session.json' </dev/null || { echo "Existing Vision installation or saved session not found."; exit 1; }
echo "Checking Termux:API connection..."
timeout 30 termux-job-scheduler -p || { echo "Install and open Termux:API from F-Droid, then rerun."; exit 1; }
cat > "$HOME/vision-eco.sh" <<'RUNNER'
#!/data/data/com.termux/files/usr/bin/bash
set -u
umask 077
export PREFIX=/data/data/com.termux/files/usr
export HOME=/data/data/com.termux/files/home
export PATH="$PREFIX/bin:$PATH"
exec 9>"$HOME/vision-eco.lock"
flock -n 9 || exit 0
[[ ! -f "$HOME/.vision-eco-paused" ]] || exit 0
exec >>"$HOME/vision-eco.log" 2>&1
echo "=== Vision Eco START $(date -Iseconds) ==="
cleanup() { termux-wake-unlock >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'touch "$HOME/.vision-eco-paused"; exit 130' INT TERM HUP
if ! termux-wake-lock; then
  echo "Could not acquire temporary wake lock; paused."
  touch "$HOME/.vision-eco-paused"
  exit 1
fi
mode=false
[[ "${1:-}" != "--dry-run" ]] || mode=true
if timeout -k 10s 240s proot-distro login debian -- /bin/bash -lc "cd /root/Kings-reach && VISION_CHROMIUM_PATH=/usr/bin/chromium VISION_DRY_RUN=$mode /root/vision-env/bin/python -u vision/train.py" </dev/null; then
  echo "=== Vision Eco SUCCESS $(date -Iseconds) ==="
else
  rc=$?
  touch "$HOME/.vision-eco-paused"
  echo "=== Vision Eco FAILED (exit $rc); paused $(date -Iseconds) ==="
  exit "$rc"
fi
RUNNER
chmod 700 "$HOME/vision-eco.sh"
rm -f "$HOME/.vision-eco-paused"
echo "Running a non-spending compatibility check..."
"$HOME/vision-eco.sh" --dry-run || { echo "Dry run failed. Check ~/vision-eco.log. Not scheduling."; exit 1; }
echo "Registering hourly battery-aware job 101..."
if ! timeout 30 termux-job-scheduler --script "$HOME/vision-eco.sh" --period-ms 3600000 --network any --battery-not-low true --persisted true --job-id 101; then
  touch "$HOME/.vision-eco-paused"
  echo "Scheduling failed. Vision paused."
  exit 1
fi
pending="$(timeout 30 termux-job-scheduler -p)" || { touch "$HOME/.vision-eco-paused"; echo "Unable to verify job; Vision paused."; exit 1; }
printf '%s\n' "$pending"
if [[ "$pending" != *vision-eco.sh* ]]; then
  touch "$HOME/.vision-eco-paused"
  echo "Scheduled job not confirmed; Vision paused."
  exit 1
fi
termux-wake-unlock
echo "VISION ECO ENABLED. Android controls hourly timing; delays are possible."
echo "Logs: tail -n 40 ~/vision-eco.log"
echo "Stop future runs: touch ~/.vision-eco-paused; termux-job-scheduler --cancel 101"
