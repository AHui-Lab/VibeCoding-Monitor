import json
import pathlib
import sys
from datetime import datetime, timezone


def parse_ts(value):
    if not value:
        return 0.0
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def latest_rollout(sessions_root):
    root = pathlib.Path(sessions_root)
    files = list(root.rglob("rollout-*.jsonl")) if root.exists() else []
    if not files:
        return None
    return max(files, key=lambda item: item.stat().st_mtime)


def is_approval_call(item_payload):
    tool_name = item_payload.get("name")
    if tool_name in ("request_user_input", "request_plugin_install"):
        return True

    raw_args = item_payload.get("arguments")
    if not isinstance(raw_args, str):
        return False

    try:
        args = json.loads(raw_args)
    except Exception:
        return False

    return args.get("sandbox_permissions") == "require_escalated"


def main() -> None:
    sessions_root = sys.argv[1]
    now = datetime.now(timezone.utc).timestamp()
    rollout = latest_rollout(sessions_root)

    if not rollout:
        print(json.dumps({"status": "idle", "reason": "no-rollout"}))
        return

    events = []
    with rollout.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except Exception:
                continue

    if not events:
        print(json.dumps({"status": "idle", "reason": "empty-rollout", "file": str(rollout)}))
        return

    last_task_start = -1
    for index, event in enumerate(events):
        payload = event.get("payload") or {}
        if event.get("type") == "event_msg" and payload.get("type") == "task_started":
            last_task_start = index

    window = events[last_task_start:] if last_task_start >= 0 else events[-80:]
    last_event = window[-1]
    last_ts = parse_ts(last_event.get("timestamp"))
    quiet_seconds = int(max(0, now - last_ts)) if last_ts else None
    payload = last_event.get("payload") or {}
    payload_type = payload.get("type")
    phase = payload.get("phase")

    has_task_complete = any(
        item.get("type") == "event_msg" and (item.get("payload") or {}).get("type") == "task_complete"
        for item in window
    )
    has_turn_aborted = any(
        item.get("type") == "event_msg" and (item.get("payload") or {}).get("type") == "turn_aborted"
        for item in window
    )
    has_final_answer = any(
        (item.get("payload") or {}).get("phase") == "final_answer"
        for item in window
    )

    open_calls = []
    approval_calls = set()
    closed_calls = set()
    last_approval_ts = 0.0
    for item in window:
        item_payload = item.get("payload") or {}
        item_type = item_payload.get("type")
        if item_type in ("function_call", "custom_tool_call"):
            call_id = item_payload.get("call_id") or item_payload.get("id") or f"{item.get('timestamp')}:{item_payload.get('name')}"
            open_calls.append(call_id)
            if is_approval_call(item_payload):
                approval_calls.add(call_id)
                last_approval_ts = max(last_approval_ts, parse_ts(item.get("timestamp")))
        elif item_type in ("function_call_output", "custom_tool_call_output"):
            call_id = item_payload.get("call_id") or item_payload.get("id")
            if call_id:
                closed_calls.add(call_id)

    pending_calls = [call_id for call_id in open_calls if call_id not in closed_calls]
    pending_approval_calls = [call_id for call_id in pending_calls if call_id in approval_calls]
    recent_approval_seconds = int(now - last_approval_ts) if last_approval_ts else None

    if has_turn_aborted:
        status = "blocked"
        title = "Interrupted"
        detail = "The latest Codex turn was interrupted."
    elif has_task_complete or has_final_answer:
        status = "completed"
        title = "Completed"
        detail = "The latest Codex turn has completed."
    elif pending_approval_calls:
        status = "needs_approval"
        title = "Needs approval"
        detail = "Codex is waiting for approval or permission."
    elif pending_calls:
        status = "running"
        title = "Running"
        detail = "Codex is running a tool call."
    elif payload_type in ("user_message", "task_started", "reasoning"):
        status = "running"
        title = "Running"
        detail = "Codex is processing the latest turn."
    elif quiet_seconds is not None and quiet_seconds > 180:
        status = "needs_approval"
        title = "Needs attention"
        detail = "Codex has been quiet mid-turn; it may be waiting for approval or input."
    else:
        status = "running"
        title = "Running"
        detail = "Codex is active in the latest turn."

    print(
        json.dumps(
            {
                "status": status,
                "title": title,
                "detail": detail,
                "reason": "rollout",
                "file": str(rollout),
                "lastEventType": last_event.get("type"),
                "lastPayloadType": payload_type,
                "lastPhase": phase,
                "lastTimestamp": last_event.get("timestamp"),
                "quietSeconds": quiet_seconds,
                "pendingToolCalls": len(pending_calls),
                "pendingApprovalCalls": len(pending_approval_calls),
                "recentApprovalSeconds": recent_approval_seconds,
            }
        )
    )


if __name__ == "__main__":
    main()
