#!/usr/bin/env python3
"""FORK (CALOWNCHANGE1223): the owner's own events without guests, as the calendar server showed them.

An update_event call names only an event ID, so calendar-invite-gate.py cannot see from the call whether the event has
guests. The server's answer to a get_event does show it. Two parts:

1. As a PostToolUse hook on get_event (the main session only) this file writes one line per read to
   store/calendar-seen.jsonl: when, in which session, by which call, which event (hashed) and whether it was a plain own
   event. No title, no address, no event ID. The file is on the db-write-gate protected list.
2. The gate imports `seen_refusal`. A line alone opens nothing: the same call and the server's answer must stand in the
   session's own transcript too, not older than SEEN_WINDOW_S, and are judged again from there. A line written by hand
   has no such answer behind it.

Anything missing, unreadable or unknown is a refusal, and the gate asks the owner. This hook never blocks a call.
Stated limit: both files belong to the user the agent runs as, so this is a text-level brake like the other gates.
"""
import datetime
import fcntl
import hashlib
import json
import os
import re
import stat
import sys
import time

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SEEN_PATH = os.path.join(_ROOT, "store", "calendar-seen.jsonl")
SEEN_WINDOW_S = 600
KEEP_S = 3600
# A single session's transcript can be over 100 MB; ten minutes of it are far below this.
TAIL_BYTES = 32 * 1024 * 1024
READ_TOOL_RX = re.compile(r"mcp__[A-Za-z0-9_-]+__get_event")
WRAP_RX = re.compile(r'<untrusted source="[^"\n]*" fetch-nonce="[^"\n]*">\n(.*)\n</untrusted>', re.S)
# Every key the connector was seen to send for a single event (174 events, 2026-12-23). Another key may say something
# about guests this file does not know, so it is a refusal.
PLAIN_EVENT_KEYS = frozenset({
    "attendees", "availability", "colorId", "conferenceData", "conferenceUrl", "created", "creator", "description", "end",
    "eventType", "guestPermissions", "htmlLink", "id", "location", "organizer", "overrideReminders", "start", "status",
    "summary", "transparency", "updated", "useDefaultReminders", "visibility",
})
RECURRING_KEYS = frozenset({"recurrence", "recurringEventId", "originalStartTime"})


def _unique_pairs(pairs):
    out = {}
    for k, v in pairs:
        if k in out:
            raise ValueError("duplicate key")
        out[k] = v
    return out


def answer_text(response):
    """The one text of a tool answer: a string, or a list with exactly one text block. Else None."""
    if isinstance(response, str):
        return response
    if (isinstance(response, list) and len(response) == 1 and isinstance(response[0], dict)
            and response[0].get("type") == "text" and isinstance(response[0].get("text"), str)):
        return response[0]["text"]
    return None


def event_refusal(response, event_id):
    """None when the server's answer shows this very event as the owner's own, single and without guests, else why not."""
    text = answer_text(response)
    if text is None:
        return "a naptar valasza ismeretlen alaku"
    wrapped = WRAP_RX.fullmatch(text.strip())
    try:
        e = json.loads(wrapped.group(1) if wrapped else text, object_pairs_hook=_unique_pairs)
    except ValueError:
        return "a naptar valasza nem ertelmezheto"
    if not isinstance(e, dict) or e.get("id") != event_id:
        return "a naptar valasza nem errol az esemenyrol szol"
    if e.get("attendees"):
        return "az esemenynek van resztvevoje"
    if RECURRING_KEYS & set(e):
        return "ismetlodo esemeny"
    if set(e) - PLAIN_EVENT_KEYS:
        return "a naptar valaszaban ismeretlen mezo all"
    if e.get("attendees", []) != []:
        return "a resztvevo-mezo nem lista"
    org = e.get("organizer")
    if not isinstance(org, dict) or org.get("self") is not True:
        return "nem sajat szervezesu esemeny"
    if e.get("eventType") != "DEFAULT" or e.get("status") != "confirmed":
        return "nem szokasos, elo esemeny"
    return None


def is_primary_read(tool_input):
    """The read names one event of the primary calendar and nothing else."""
    return (isinstance(tool_input, dict) and set(tool_input) <= {"eventId", "calendarId"}
            and isinstance(tool_input.get("eventId"), str) and tool_input["eventId"] != ""
            and tool_input.get("calendarId", "primary") == "primary")


def _event_hash(event_id):
    return hashlib.sha256(event_id.encode("utf-8")).hexdigest()


def _open_ledger(flags):
    fd = os.open(SEEN_PATH, flags | getattr(os, "O_NOFOLLOW", 0), 0o600)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise OSError("not a regular file")
    return fd


def record(payload, now=None):
    """Write the line of one get_event read. Older lines than KEEP_S go in the same step."""
    ti = payload.get("tool_input")
    if not is_primary_read(ti):
        return False
    now = int(time.time() if now is None else now)
    line = {"ts": now, "session": payload.get("session_id"), "tool": payload.get("tool_name"),
            "call": payload.get("tool_use_id"), "event": _event_hash(ti["eventId"]),
            "plain": event_refusal(payload.get("tool_response"), ti["eventId"]) is None}
    with os.fdopen(_open_ledger(os.O_RDWR | os.O_CREAT), "r+", encoding="utf-8") as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        kept = []
        for raw in fh:
            try:
                old = json.loads(raw)
                if now - KEEP_S <= old["ts"] <= now:
                    kept.append(raw if raw.endswith("\n") else raw + "\n")
            except (ValueError, KeyError, TypeError):
                continue
        fh.seek(0)
        fh.truncate()
        fh.write("".join(kept) + json.dumps(line, sort_keys=True) + "\n")
    return True


def _last_line(event_id):
    """The newest line about this event. A line that cannot be read makes the whole file unusable."""
    found = None
    with os.fdopen(_open_ledger(os.O_RDONLY), "r", encoding="utf-8") as fh:
        fcntl.flock(fh, fcntl.LOCK_SH)
        for raw in fh:
            line = json.loads(raw, object_pairs_hook=_unique_pairs)
            if line["event"] == _event_hash(event_id):
                found = line
    return found


def _transcript_answer(path, call_id):
    """(tool name, tool input, answer, answer's time) of one call from the session's transcript, or None."""
    use = result = None
    needle = json.dumps(call_id).encode("utf-8")
    with open(path, "rb") as fh:
        size = os.fstat(fh.fileno()).st_size
        if size > TAIL_BYTES:
            fh.seek(size - TAIL_BYTES)
            fh.readline()
        for raw in fh:
            if needle not in raw:
                continue
            entry = json.loads(raw)
            content = (entry.get("message") or {}).get("content")
            for b in content if isinstance(content, list) else []:
                if not isinstance(b, dict):
                    continue
                if entry.get("type") == "assistant" and b.get("type") == "tool_use" and b.get("id") == call_id:
                    use = b
                elif entry.get("type") == "user" and b.get("type") == "tool_result" and b.get("tool_use_id") == call_id:
                    if result is not None:
                        return None  # two answers to one call: one of them is not the server's
                    result = (b, entry.get("timestamp"))
    if use is None or result is None or result[0].get("is_error"):
        return None
    when = datetime.datetime.fromisoformat(str(result[1]).replace("Z", "+00:00")).timestamp()
    return use.get("name"), use.get("input"), result[0].get("content"), when


def seen_refusal(payload, event_id, now=None):
    """None when the main session read this event in the last SEEN_WINDOW_S and the server showed a plain own event, else
    why not. `payload` is the PreToolUse payload of the update_event call."""
    now = time.time() if now is None else now
    try:
        server = str(payload.get("tool_name")).rpartition("__")[0]
        line = _last_line(event_id)
        if line is None:
            return "az esemenyt a fo session nem olvasta be az elozo 10 percben"
        if line["session"] != payload.get("session_id") or not line["session"]:
            return "az esemenyt egy masik session olvasta be"
        if not READ_TOOL_RX.fullmatch(str(line["tool"])) or line["tool"] != server + "__get_event":
            return "az esemenyt mas naptar-szerver olvasta be"
        if not 0 <= now - line["ts"] <= SEEN_WINDOW_S:
            return "az esemeny beolvasasa 10 percnel regebbi"
        if line["plain"] is not True:
            return "a beolvasott esemeny nem sajat, egyszeri, resztvevo nelkuli"
        got = _transcript_answer(payload["transcript_path"], line["call"])
        if got is None:
            return "a feljegyzes mogott nincs naptar-valasz a session atirataban"
        name, ti, response, when = got
        if name != line["tool"] or not is_primary_read(ti) or ti["eventId"] != event_id:
            return "a feljegyzes nem ehhez az esemenyhez tartozik"
        if not -5 <= now - when <= SEEN_WINDOW_S:
            return "az esemeny beolvasasa 10 percnel regebbi"
        return event_refusal(response, event_id)
    except FileNotFoundError:
        return "az esemenyt a fo session nem olvasta be az elozo 10 percben"
    except Exception as exc:  # noqa: BLE001 -- anything unexpected is a refusal, the gate asks
        return f"a feljegyzes nem ellenorizheto ({type(exc).__name__})"


def main():
    try:
        payload = json.load(sys.stdin)
        if not isinstance(payload, dict) or not READ_TOOL_RX.fullmatch(str(payload.get("tool_name"))):
            return
        if not (os.environ.get("MARVEEN_MAIN_SESSION_ID") or "").strip():
            return  # only the main session can change an event without the owner's approval
        record(payload)
    except Exception as exc:  # noqa: BLE001 -- no line: the gate asks the owner
        sys.stderr.write(f"calendar_seen: no line written ({type(exc).__name__})\n")


if __name__ == "__main__":
    main()
    sys.exit(0)
