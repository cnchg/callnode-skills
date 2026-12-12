#!/usr/bin/env python3
"""sign_request.py: sign a CallNode API request (Python standard library only).

The recipe, from https://callnode.io/docs/authentication:

    X-Signature = lowercase hex HMAC-SHA256(api_secret, X-Timestamp + "\\n" + body)

    - X-Timestamp is Unix time in SECONDS, as a string. The server accepts it
      within 300 seconds of its own clock.
    - body is the exact bytes you send. A request without a body (GET, DELETE)
      signs the timestamp followed by the newline and nothing else.
    - The method, the path and the query string are not part of the signed
      string. They are taken here only to build the URL and the curl command.

As a module:

    import os, urllib.request
    from sign_request import sign_request

    signed = sign_request(
        method="POST",
        path="/api/v1/messages",
        body={"to": "+12025550123", "from": "+12025550145", "body": "Hello"},
        api_key=os.environ["CALLNODE_API_KEY"],
        api_secret=os.environ["CALLNODE_API_SECRET"],
        idempotency_key=True,
    )
    req = urllib.request.Request(
        signed["url"], data=signed["body"], headers=signed["headers"], method=signed["method"]
    )

    Send signed["body"] (bytes), never your original dict: serialising it a
    second time can change the bytes and break the signature.

As a command (prints a curl command for a POSIX shell; nothing is sent):

    export CALLNODE_API_KEY=cn_test_your_key
    export CALLNODE_API_SECRET=your_secret
    python sign_request.py GET '/api/v1/numbers?status=active'
    python sign_request.py POST /api/v1/messages --body '{"to":"+12025550123","from":"+12025550145","body":"Hello"}'
    python sign_request.py POST /api/v1/outbound/calls --body-file call.json

    The secret is read from CALLNODE_API_SECRET only. There is no option to
    pass it as an argument, and it is never printed. The key is not printed
    either: the command refers to it as $CALLNODE_API_KEY.

    Git Bash on Windows rewrites an argument that starts with "/" into a
    Windows path. There, give the full URL instead of the path:
    python sign_request.py GET 'https://api.callnode.io/api/v1/numbers?status=active'
"""

import argparse
import hashlib
import hmac
import json
import os
import re
import sys
import time
import uuid

DEFAULT_BASE_URL = "https://api.callnode.io"
METHODS = ("GET", "POST", "PATCH", "PUT", "DELETE")


def body_to_bytes(body):
    """Turn whatever the caller gave us into the exact bytes that will be sent."""
    if body is None or body == "" or body == b"":
        return b""
    if isinstance(body, (bytes, bytearray)):
        return bytes(body)
    if isinstance(body, str):
        return body.encode("utf-8")
    if isinstance(body, (dict, list)):
        # Compact and not ASCII-escaped. Any serialisation works, as long as
        # these exact bytes are the ones sent.
        return json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    raise TypeError("body must be str, bytes, dict, list or empty")


def compute_signature(api_secret, timestamp, body_bytes):
    """Lowercase hex HMAC-SHA256 of timestamp + newline + body."""
    message = str(timestamp).encode("utf-8") + b"\n" + body_bytes
    return hmac.new(api_secret.encode("utf-8"), message, hashlib.sha256).hexdigest()


def sign_request(method, path, api_key, api_secret, body=None, timestamp=None,
                 idempotency_key=None, base_url=DEFAULT_BASE_URL):
    """Build the signed headers for one request.

    idempotency_key: a UUID string, or True to generate one.
    Returns a dict with method, url, headers, body (bytes or None) and timestamp.
    """
    method = str(method or "").upper()
    if method not in METHODS:
        raise ValueError("method must be one of " + ", ".join(METHODS))
    if not isinstance(path, str) or not path.startswith("/"):
        raise ValueError('path must start with "/"')
    if not api_key:
        raise ValueError("api_key is required")
    if not api_secret:
        raise ValueError("api_secret is required")

    timestamp = str(int(time.time())) if timestamp is None else str(timestamp)
    if not re.fullmatch(r"\d{1,11}", timestamp):
        raise ValueError("timestamp must be Unix time in whole seconds")

    body_bytes = body_to_bytes(body)
    headers = {
        "X-Api-Key": api_key,
        "X-Timestamp": timestamp,
        "X-Signature": compute_signature(api_secret, timestamp, body_bytes),
    }
    if body_bytes:
        headers["Content-Type"] = "application/json"
    if idempotency_key:
        headers["X-Idempotency-Key"] = str(uuid.uuid4()) if idempotency_key is True else str(idempotency_key)

    return {
        "method": method,
        "url": str(base_url or DEFAULT_BASE_URL).rstrip("/") + path,
        "headers": headers,
        "body": body_bytes if body_bytes else None,
        "timestamp": timestamp,
    }


# ---------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------

def shell_quote(value):
    """Quote a value for a POSIX shell: wrap in single quotes, escape single quotes."""
    return "'" + str(value).replace("'", "'\\''") + "'"


def split_target(target, base_url):
    """The command takes a path or a full URL. A full URL is split as typed,
    without normalising it, into the base URL and the path."""
    full = re.match(r"^(https?://[^/?#]+)(.*)$", target, re.IGNORECASE)
    if full:
        return full.group(1), full.group(2) or "/"
    if re.match(r"^[A-Za-z]:[\\/]", target):
        raise ValueError(
            'The path arrived as "%s". Git Bash on Windows rewrites an argument that starts with "/". '
            "Give the full URL instead, for example https://api.callnode.io/api/v1/numbers" % target)
    return base_url, target


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="sign_request.py",
        description="Print a signed curl command for the CallNode API. Nothing is sent.",
        epilog="CALLNODE_API_KEY and CALLNODE_API_SECRET are read from the environment. "
               "The secret is never taken from an argument and never printed.",
    )
    parser.add_argument("method", help="GET, POST, PATCH, PUT or DELETE")
    parser.add_argument("target", metavar="PATH_OR_URL",
                        help="/api/v1/numbers?status=active, or the full URL "
                             "https://api.callnode.io/api/v1/numbers?status=active")
    parser.add_argument("--body", help="request body, given inline")
    parser.add_argument("--body-file", help='request body read from a file ("-" reads standard input)')
    parser.add_argument("--idempotency-key", help="reuse a key, for example to retry the same request")
    parser.add_argument("--no-idempotency-key", action="store_true", help="do not add X-Idempotency-Key to a POST")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="used with a path; default " + DEFAULT_BASE_URL)
    args = parser.parse_args(argv)

    api_key = os.environ.get("CALLNODE_API_KEY")
    api_secret = os.environ.get("CALLNODE_API_SECRET")
    if not api_key or not api_secret:
        sys.stderr.write("Set CALLNODE_API_KEY and CALLNODE_API_SECRET in the environment first.\n")
        return 2
    if args.body is not None and args.body_file is not None:
        sys.stderr.write("Give --body or --body-file, not both.\n")
        return 2

    body = None
    if args.body_file is not None:
        if args.body_file == "-":
            body = sys.stdin.buffer.read()
        else:
            with open(args.body_file, "rb") as handle:
                body = handle.read()
    elif args.body is not None:
        body = args.body

    if body:
        try:
            json.loads(body.decode("utf-8") if isinstance(body, bytes) else body)
        except ValueError as err:
            sys.stderr.write("The body is not valid JSON: %s\n" % err)
            return 2

    is_post = args.method.upper() == "POST"
    if args.no_idempotency_key:
        idempotency_key = None
    elif args.idempotency_key:
        idempotency_key = args.idempotency_key
    else:
        idempotency_key = True if is_post else None

    try:
        base_url, path = split_target(args.target, args.base_url)
        signed = sign_request(args.method, path, api_key, api_secret, body=body,
                              idempotency_key=idempotency_key, base_url=base_url)
    except (ValueError, TypeError) as err:
        sys.stderr.write("%s\n" % err)
        return 2

    lines = ["curl -sS -X %s %s" % (signed["method"], shell_quote(signed["url"]))]
    # The key stays in the environment: the shell expands it when the command runs.
    lines.append('-H "X-Api-Key: $CALLNODE_API_KEY"')
    for name in ("X-Timestamp", "X-Signature", "Content-Type", "X-Idempotency-Key"):
        if name in signed["headers"]:
            lines.append("-H " + shell_quote("%s: %s" % (name, signed["headers"][name])))
    if signed["body"] is not None:
        # --data-binary sends the bytes unchanged; -d would strip newlines.
        if args.body_file is not None and args.body_file != "-":
            lines.append("--data-binary @" + shell_quote(args.body_file))
        else:
            lines.append("--data-binary " + shell_quote(signed["body"].decode("utf-8")))

    # Write bytes so the output is UTF-8 on every platform, with "\n" line ends.
    sys.stdout.buffer.write((" \\\n  ".join(lines) + "\n").encode("utf-8"))
    sys.stdout.buffer.flush()
    sys.stderr.write(
        "Signed for X-Timestamp %s. Run it within 5 minutes, in a shell where CALLNODE_API_KEY is set.\n"
        % signed["timestamp"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
