"""Private, non-interactive worker. Unknown acceptance must never trigger automatic retry."""
import smtplib
import sys

from yomu_send import LIMIT, email_owner, parse, webhook, TemporaryRejection

try:
    raw = sys.stdin.buffer.read(LIMIT + 1)
    event = parse(raw)
    if sys.argv[1] == "email":
        email_owner(event)
    elif sys.argv[1] == "webhook":
        webhook(event, raw)
    else:
        sys.exit(2)
except TemporaryRejection:
    sys.exit(3)
except smtplib.SMTPDataError as exc:
    sys.exit(3 if 400 <= exc.smtp_code < 500 else 2)
except (KeyError, ValueError):
    sys.exit(2)
except Exception:
    sys.exit(1)
