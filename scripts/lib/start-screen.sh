# shellcheck shell=bash
# Save what was on the main session's screen when a start FAILED
# (STARTSCREEN1219). Sourced by scripts/channels.sh.
#
# Measured 2026-12-19: after a host reboot channels.sh restarted the main
# session 11 times in a night ("no input prompt", "never started"), and nothing
# kept the screen, so the cause had to be dug out of the operating system's own
# log the next day. The saved file answers the first question at once: a dialog,
# an error text, or a blank screen with a claude process that used no CPU time
# (the system is holding the start, e.g. a macOS approval prompt).
#
# The text goes through the same secret patterns as the tool log, plus one
# strict rule (any unbroken run of 40+ token characters). Fail-closed: when the
# filter cannot run, the screen is NOT written, only the reason. Process rows
# carry the program name, never its arguments or environment.
# Best-effort: it never fails the caller.

START_SCREEN_KEEP="${START_SCREEN_KEEP:-20}"

# stdin -> stdout, secrets masked. Non-zero when the filter could not run.
start_screen_redact() {
  python3 -I -c '
import importlib.util, re, sys
spec = importlib.util.spec_from_file_location("tool_log_capture", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
text = mod._redact(sys.stdin.buffer.read().decode("utf-8", "replace"))
text = re.sub(r"[A-Za-z0-9_\-]{40,}", "[REDACTED]", text)
text = "".join(c for c in text if c in "\n\t" or ord(c) >= 32)
sys.stdout.buffer.write(text.encode("utf-8"))
' "$1/scripts/hooks/tool-log-capture.py" 2>/dev/null
}

# start_screen_save <tmux> <target> <install_dir> <reason>
start_screen_save() {
  local tmux="$1" target="$2" root="$3" reason="$4"
  local dir="$root/store/channels-start-screens" file pane pid body
  mkdir -p "$dir" 2>/dev/null || return 0
  chmod 700 "$dir" 2>/dev/null || true
  file="$dir/$(date '+%Y%m%d-%H%M%S')-${reason//[^A-Za-z0-9_-]/_}.txt"
  # -J joins lines the terminal wrapped, so a long token is seen whole.
  if pane="$("$tmux" capture-pane -p -J -t "$target" 2>/dev/null)"; then
    [ -n "${pane//[[:space:]]/}" ] || pane="(blank screen: the program has drawn nothing)"
  else
    pane="(the pane cannot be read)"
  fi
  pid="$("$tmux" display-message -p -t "$target" '#{pane_pid}' 2>/dev/null)"
  case "$pid" in ''|*[!0-9]*) pid="" ;; esac
  body="$(
    echo "--- processes (pid ppid state elapsed cpu program)"
    if [ -n "$pid" ]; then
      ps -axo pid=,ppid=,stat=,etime=,time=,comm= 2>/dev/null | awk -v p="$pid" '$1 == p || $2 == p'
    fi
    echo "--- screen"
    printf '%s\n' "$pane"
  )"
  if ! body="$(printf '%s\n' "$body" | start_screen_redact "$root")" || [ -z "$body" ]; then
    body="(screen NOT saved: the secret filter could not run)"
  fi
  (
    umask 077
    printf '%s %s\n%s\n' "$(date '+%F %T')" "$reason" "$body" > "$file"
  ) 2>/dev/null || return 0
  # shellcheck disable=SC2012  # the names are ours: digits, letters, - and _
  ls -t "$dir" 2>/dev/null | grep -E '^[0-9]{8}-[0-9]{6}-[A-Za-z0-9_-]*\.txt$' | tail -n "+$((START_SCREEN_KEEP + 1))" \
    | while IFS= read -r old; do rm -f "$dir/$old"; done
  printf '%s\n' "$file"
  return 0
}
