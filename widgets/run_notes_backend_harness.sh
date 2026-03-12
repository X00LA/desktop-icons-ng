#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TEXT_PAYLOAD="${TEXT_PAYLOAD:-hello from notes harness $(date +%s)}"

IN_FIFO="/tmp/notes-backend-in-$$.fifo"
OUT_FIFO="/tmp/notes-backend-out-$$.fifo"
NOTE_UID=""
STATE_FILE="/tmp/notes-backend-state-$$.txt"

cleanup() {
  echo
  echo "Tearing down..."

  # Best effort shutdown sequence.
  {
    printf '%s\n' '{"type":"request","id":9001,"method":"deleteNote","params":{}}' >&3
    printf '%s\n' '{"type":"shutdown"}' >&3
  } 2>/dev/null || true

  exec 3>&- || true

  wait "${READER_PID:-0}" 2>/dev/null || true
  if wait "${BACKEND_PID:-0}" 2>/dev/null; then
    echo "Backend exited cleanly"
  else
    echo "Backend exited with status: $?"
  fi

  rm -f "$IN_FIFO" "$OUT_FIFO"
  rm -f "$STATE_FILE"
  echo "Final noteUid: ${NOTE_UID:-<unknown>}"
}

trap cleanup EXIT
trap 'exit 130' INT TERM

mkfifo "$IN_FIFO" "$OUT_FIFO"
touch "$STATE_FILE"

echo "Starting notes backend with view enabled..."
DING_NOTES_BACKEND_DEBUG=1 \
DING_NOTES_BACKEND_ENABLE_VIEW=1 \
gjs -m widgets/notesBackend.js <"$IN_FIFO" >"$OUT_FIFO" &
BACKEND_PID=$!

# Reader: print every backend line to console.
{
  while IFS= read -r line; do
    printf '[%s] %s\n' "$(date +%H:%M:%S)" "$line"
    if [[ "$line" =~ \"noteUid\":\"([^\"]+)\" ]]; then
      NOTE_UID="${BASH_REMATCH[1]}"
      printf '%s\n' "$NOTE_UID" >"$STATE_FILE"
    fi
  done <"$OUT_FIFO"
} &
READER_PID=$!

# Keep write end open for the session.
exec 3>"$IN_FIFO"

echo "Sending hello + smoke test requests..."
printf '%s\n' '{"type":"hello","instanceId":"test-inst","widgetId":"sticky.note","mode":"widget","config":{}}' >&3
printf '%s\n' '{"type":"request","id":1,"method":"getSnapshot","params":{}}' >&3
printf '%s\n' '{"type":"request","id":2,"method":"startEditing","params":{}}' >&3
printf '%s\n' "{\"type\":\"request\",\"id\":3,\"method\":\"commitNote\",\"params\":{\"text\":\"$TEXT_PAYLOAD\"}}" >&3
printf '%s\n' '{"type":"request","id":4,"method":"getSnapshot","params":{}}' >&3
printf '%s\n' '{"type":"request","id":9,"method":"startEditing","params":{}}' >&3
printf '%s\n' "{\"type\":\"request\",\"id\":10,\"method\":\"commitNote\",\"params\":{\"text\":\"$TEXT_PAYLOAD\"}}" >&3
printf '%s\n' '{"type":"request","id":5,"method":"noSuchMethod","params":{}}' >&3
printf '%s\n' '{"type":"request","id":6,"method":"deleteNote","params":{}}' >&3
printf '%s\n' '{"type":"request","id":7,"method":"commitNote","params":{"text":"after delete"}}' >&3
printf '%s\n' '{"type":"request","id":8,"method":"startEditing","params":{}}' >&3

echo "Backend running. Press Ctrl+C to delete note and shut down."
while true; do
  sleep 1
  if [[ -z "$NOTE_UID" && -s "$STATE_FILE" ]]; then
    NOTE_UID="$(tail -n 1 "$STATE_FILE" 2>/dev/null || true)"
  fi
done
