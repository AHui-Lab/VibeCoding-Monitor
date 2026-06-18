import json
import sqlite3
import sys


def main() -> None:
    db_path = sys.argv[1]
    since_id = int(sys.argv[2] or 0)

    approval_terms = (
        "approval",
        "approve",
        "permission",
        "confirmation",
        "authorize",
        "consent",
        "escalated",
        "requires_approval",
    )
    error_terms = (
        "panic",
        "fatal",
        "uncaught",
        "traceback",
        "failed to",
        "error",
        "exception",
        "timed out",
    )
    noise_terms = (
        "failed_remote_plugin_ids=[]",
        "networking error occurred during post request to https://ab.chatgpt.com",
        "statsig",
    )

    max_id = since_id
    needs_approval = False
    blocked = False
    hints = []

    with sqlite3.connect(db_path) as con:
        if since_id <= 0:
            row = con.execute("select max(id) from logs").fetchone()
            print(
                json.dumps(
                    {
                        "maxId": row[0] or 0,
                        "needsApproval": False,
                        "blocked": False,
                        "hints": [],
                    }
                )
            )
            return

        rows = con.execute(
            """
            select id, level, target, coalesce(feedback_log_body, '')
            from logs
            where id > ?
            order by id asc
            limit 500
            """,
            (since_id,),
        ).fetchall()

    for row_id, level, target, body in rows:
        max_id = max(max_id, row_id)
        text = f"{level} {target} {body}".lower()
        if any(term in text for term in noise_terms):
            continue
        if any(term in text for term in approval_terms):
            needs_approval = True
            hints.append("approval")
        if any(term in text for term in error_terms):
            blocked = True
            hints.append("error")

    print(
        json.dumps(
            {
                "maxId": max_id,
                "needsApproval": needs_approval,
                "blocked": blocked,
                "hints": hints[-5:],
            }
        )
    )


if __name__ == "__main__":
    main()
