#!/usr/bin/env python3
"""verify_webhook.py: verify a CallNode status webhook (Python standard library only).

Covers the signed events CallNode POSTs to a statusWebhookUrl:
    call.answered, call.completed, call.failed     https://callnode.io/docs/outbound-calls/webhooks
    message.delivered, message.failed              https://callnode.io/docs/messaging

Each delivery carries:
    X-Timestamp   Unix seconds at delivery time
    X-Signature   lowercase hex HMAC-SHA256(api_secret, X-Timestamp + "\\n" + raw_body)

The secret is the one that belongs to the API key that placed the call or sent
the message. Verify against the RAW request body, the bytes as they arrived,
not a parsed object turned back into text.

This does not apply to the conversational (voice turn) webhook. Those requests
carry the auth you set in webhookAuth and no signature.

As a module:

    import os
    from verify_webhook import verify_webhook

    ok, reason = verify_webhook(
        secret=os.environ["CALLNODE_API_SECRET"],
        timestamp=request.headers.get("X-Timestamp"),
        signature=request.headers.get("X-Signature"),
        raw_body=request.get_data(),          # bytes, unparsed
    )
    if not ok:
        return "", 401

As a command (checks a captured delivery):

    export CALLNODE_API_SECRET=your_secret
    python verify_webhook.py --timestamp 1765368000 --signature <hex> --body-file event.json
    Add --tolerance 0 to skip the freshness check on an old capture.
"""

import argparse
import hashlib
import hmac
import os
import re
import sys
import time

DEFAULT_TOLERANCE_SECONDS = 300


def verify_webhook(secret, timestamp, signature, raw_body,
                   tolerance_seconds=DEFAULT_TOLERANCE_SECONDS, now=None):
    """Return (ok, reason).

    secret: the API secret, or a list of two while you roll a rotation.
    raw_body: bytes (or str) exactly as received.
    tolerance_seconds: allowed age either way; 0 turns the check off.
    reason is "ok", "missing_secret", "missing_header", "bad_timestamp",
    "bad_tolerance", "stale_timestamp" or "bad_signature".
    """
    secrets = secret if isinstance(secret, (list, tuple)) else [secret]
    secrets = [s for s in secrets if isinstance(s, str) and s]
    if not secrets:
        return False, "missing_secret"

    timestamp = timestamp.strip() if isinstance(timestamp, str) else ""
    signature = signature.strip() if isinstance(signature, str) else ""
    # An unsigned delivery (for example for a message sent from the dashboard,
    # where no API key exists to sign with) ends here.
    if not timestamp or not signature:
        return False, "missing_header"
    if not re.fullmatch(r"[0-9]{1,11}", timestamp):
        return False, "bad_timestamp"

    # A tolerance that is not a number must not quietly switch the freshness check off.
    if isinstance(tolerance_seconds, bool) or not isinstance(tolerance_seconds, (int, float)) or tolerance_seconds < 0:
        return False, "bad_tolerance"
    if tolerance_seconds > 0:
        current = int(time.time()) if now is None else int(now)
        if abs(current - int(timestamp)) > tolerance_seconds:
            return False, "stale_timestamp"

    if raw_body is None:
        return False, "bad_signature"
    body = raw_body.encode("utf-8") if isinstance(raw_body, str) else bytes(raw_body)
    message = timestamp.encode("utf-8") + b"\n" + body
    received = signature.encode("utf-8")

    matched = False
    for candidate in secrets:
        expected = hmac.new(candidate.encode("utf-8"), message, hashlib.sha256).hexdigest().encode("utf-8")
        # compare_digest is constant-time. No early exit: every secret is
        # checked, so timing does not say which one matched.
        if hmac.compare_digest(expected, received):
            matched = True
    return (True, "ok") if matched else (False, "bad_signature")


def verify_webhook_request(headers, raw_body, secret, **extra):
    """Same check, reading X-Timestamp and X-Signature from a mapping in any letter case."""
    lower = {str(name).lower(): value for name, value in dict(headers or {}).items()}
    return verify_webhook(secret, lower.get("x-timestamp"), lower.get("x-signature"), raw_body, **extra)


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="verify_webhook.py",
        description="Check the signature of a captured CallNode status webhook.",
        epilog="The secret is read from CALLNODE_API_SECRET, never from an argument.",
    )
    parser.add_argument("--timestamp", required=True, help="the X-Timestamp header")
    parser.add_argument("--signature", required=True, help="the X-Signature header")
    parser.add_argument("--body-file", required=True, help='the raw body ("-" reads standard input)')
    parser.add_argument("--tolerance", type=int, default=DEFAULT_TOLERANCE_SECONDS,
                        help="allowed age in seconds; 0 skips the freshness check")
    args = parser.parse_args(argv)

    secret = os.environ.get("CALLNODE_API_SECRET")
    if not secret:
        sys.stderr.write("Set CALLNODE_API_SECRET in the environment first.\n")
        return 2

    if args.body_file == "-":
        raw_body = sys.stdin.buffer.read()
    else:
        with open(args.body_file, "rb") as handle:
            raw_body = handle.read()

    ok, reason = verify_webhook(secret, args.timestamp, args.signature, raw_body,
                                tolerance_seconds=args.tolerance)
    sys.stdout.write("valid\n" if ok else "invalid: %s\n" % reason)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
