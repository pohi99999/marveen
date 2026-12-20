#!/bin/bash
# Contract tests for scripts/lib/start-screen.sh (STARTSCREEN1219): a failed
# main-session start leaves its screen behind, with secrets masked.
#
# Only the LIBRARY runs here, against a fake tmux, in a temp root. channels.sh
# is never executed; its wiring is checked by reading the file.
# Run: bash scripts/__tests__/channels-start-screen.test.sh

set -u

PASS=0; FAIL=0
pass() { PASS=$((PASS + 1)); echo "  PASS: $1"; }
fail() { FAIL=$((FAIL + 1)); echo "  FAIL: $1 -- expected: $2, got: $3"; }
eq() { if [ "$3" = "$2" ]; then pass "$1"; else fail "$1" "$2" "$3"; fi }
has() { if grep -qF -- "$3" "$2"; then pass "$1"; else fail "$1" "contains '$3'" "$(cat "$2")"; fi }
hasnot() { if grep -qF -- "$3" "$2"; then fail "$1" "no '$3'" "found"; else pass "$1"; fi }

INSTALL_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
CHANNELS="$INSTALL_DIR/scripts/channels.sh"
TMPD="$(mktemp -d)"
trap 'rm -rf "$TMPD"' EXIT

# shellcheck source=../lib/start-screen.sh
. "${START_SCREEN_LIB:-$INSTALL_DIR/scripts/lib/start-screen.sh}"

cat > "$TMPD/tmux" <<'EOF'
#!/bin/bash
case "$1" in
  capture-pane) [ "${FAKE_CAPTURE_FAIL:-0}" = "1" ] && exit 1; cat "$FAKE_SCREEN" ;;
  display-message) echo "$FAKE_PID" ;;
esac
EOF
chmod +x "$TMPD/tmux"
export FAKE_SCREEN="$TMPD/screen" FAKE_PID="$$"

root="$TMPD/root"
mkdir -p "$root/scripts" "$root/store"
ln -s "$INSTALL_DIR/scripts/hooks" "$root/scripts/hooks"
save() { start_screen_save "$TMPD/tmux" "=main:" "$root" "$1"; }

# Fabricated values, put together at run time so no secret-shaped text is in the file.
fake_run="$(printf 'Zz9_%.0s' 1 2 3 4 5 6 7 8 9 10 11 12)"
fake_bot="123456789:$(printf 'Qx7-%.0s' 1 2 3 4 5 6 7 8 9)"

echo "== the screen is kept, the secrets are not"
printf 'Do you trust the files in this folder?\nMY_TOKEN=%s\nurl /bot%s/getMe\nloose %s end\nlast line\n' \
  "abcdef123456" "$fake_bot" "$fake_run" > "$FAKE_SCREEN"
f="$(save never-started)"
eq "one file is written, and its path is printed" "1" "$([ -f "$f" ] && echo 1 || echo 0)"
has "the reason is in the file" "$f" "never-started"
has "the dialog text is in the file" "$f" "Do you trust the files in this folder?"
has "the text after the secrets is in the file" "$f" "last line"
hasnot "a labelled value is masked" "$f" "abcdef123456"
hasnot "a bot token is masked" "$f" "$fake_bot"
hasnot "a long unlabelled run is masked" "$f" "$fake_run"
has "the process row is there" "$f" "$$"
eq "only the owner can read the file" "-rw-------" "$(ls -l "$f" | cut -c1-10)"
eq "only the owner can open the directory" "drwx------" "$(ls -ld "$root/store/channels-start-screens" | cut -c1-10)"

echo "== a blank screen says so"
printf '\n\n   \n' > "$FAKE_SCREEN"
has "blank screen is named" "$(save blank)" "(blank screen: the program has drawn nothing)"
has "unreadable pane is named" "$(FAKE_CAPTURE_FAIL=1 save unreadable)" "(the pane cannot be read)"

echo "== fail-closed: no filter, no screen"
printf 'PLAINMARKER MY_TOKEN=abcdef123456\n' > "$FAKE_SCREEN"
mkdir -p "$TMPD/nofilter/store"
g="$(start_screen_save "$TMPD/tmux" "=main:" "$TMPD/nofilter" x)"
hasnot "without the filter the screen is not written" "$g" "PLAINMARKER"
has "...and the file says why" "$g" "secret filter could not run"

echo "== bounded"
d="$root/store/channels-start-screens"
for i in $(seq 10 40); do : > "$d/20260101-0000$i-old.txt"; touch -t 202601010000 "$d/20260101-0000$i-old.txt"; done
: > "$d/not-ours.log"
n="$(save newest)"
eq "only the newest files stay" "$START_SCREEN_KEEP" "$(ls "$d" | grep -c '\.txt$')"
eq "the fresh one is among them" "1" "$([ -f "$n" ] && echo 1 || echo 0)"
eq "a file with another name is not touched" "1" "$([ -f "$d/not-ours.log" ] && echo 1 || echo 0)"

echo "== never fails the caller"
: > "$TMPD/blocked"
start_screen_save "$TMPD/tmux" "=main:" "$TMPD/blocked" x >/dev/null; eq "unwritable store: exit 0" "0" "$?"

echo "== wiring in channels.sh"
eq "both failed-start exits save the screen" "2" \
  "$(grep -cE '^ +respawn_log "start-screen: \$\(start_screen_save "\$TMUX" "=\$SESSION:" "\$INSTALL_DIR" (never-started|rapid-exit)\)"$' "$CHANNELS")"
src="$(grep -n '^\. "\$INSTALL_DIR/scripts/lib/start-screen.sh"' "$CHANNELS" | cut -d: -f1)"
use="$(grep -n 'start_screen_save "\$TMUX"' "$CHANNELS" | head -1 | cut -d: -f1)"
eq "the library is loaded before its first use" "1" "$([ -n "$src" ] && [ -n "$use" ] && [ "$src" -lt "$use" ] && echo 1 || echo 0)"

echo
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
