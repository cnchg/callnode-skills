# Authentication and request signing

Source: https://callnode.io/docs/authentication (signing GET and DELETE: https://callnode.io/docs/numbers)

## Contents

- [Credentials](#credentials)
- [Headers](#headers)
- [What is signed](#what-is-signed)
- [Worked example](#worked-example)
- [Code](#code)
- [Clock skew](#clock-skew)
- [Idempotency](#idempotency)
- [Secret rotation](#secret-rotation)
- [Authentication errors](#authentication-errors)
- [Mistakes that produce invalid_signature](#mistakes-that-produce-invalid_signature)

## Credentials

Every request to `https://api.callnode.io/api/v1/*` carries an API key and a signature made with the API secret.

| | What it is |
| --- | --- |
| API key | Identifies the account. Starts with `cn_live_` (real calls, real messages, real billing) or `cn_test_` (simulated calls and messages, see [test-mode.md](test-mode.md)). |
| API secret | Signs the request. Shown once, when the key is created or rotated in the dashboard. If it is lost, rotate the key. |

One key works for the calls, messages and numbers APIs. Keep both values in the environment or a secret store. Never write the secret into source code, logs, URLs or command-line arguments.

## Headers

| Header | When | Value |
| --- | --- | --- |
| `X-Api-Key` | Always | The API key. |
| `X-Timestamp` | Always | Unix time in seconds, as a string. Must be within 300 seconds of the server clock. |
| `X-Signature` | Always | Lowercase hex `HMAC-SHA256(secret, X-Timestamp + "\n" + body)`. |
| `Content-Type` | Requests with a body | `application/json` |
| `X-Idempotency-Key` | `POST /api/v1/outbound/calls` (required), `POST /api/v1/messages` (honoured) | A UUID you generate. See [Idempotency](#idempotency). |

## What is signed

The signed string is three parts joined with nothing between them:

1. The `X-Timestamp` value, exactly as sent in the header.
2. One newline character (`\n`, byte `0x0A`).
3. The request body, byte for byte as it goes on the wire.

Rules:

- A request without a body (GET, DELETE) signs the timestamp and the newline only: `"1700000000\n"`.
- The method, the path and the query string are not part of the signed string. Nothing needs to be sorted or normalised.
- The body is signed as bytes. Any change after signing (whitespace, key order, escaping, a trailing newline) makes the signature wrong.
- The key for the HMAC is the secret as text (UTF-8). The output is 64 lowercase hex characters.

## Worked example

Use these inputs to check an implementation. The secret is a placeholder, not a real one.

| Input | Value |
| --- | --- |
| Secret | `example_secret_do_not_use` |
| `X-Timestamp` | `1700000000` |
| Body (73 bytes, no trailing newline) | `{"to":"+12025550123","from":"+12025550145","body":"Your table is ready."}` |

Expected `X-Signature` for a POST with that body:

```
90295a8aa471d829a7a18361ebd7132385f4fc6a03dbb6ccce028651058a06eb
```

Expected `X-Signature` for a GET or DELETE (empty body) at the same timestamp:

```
1d9d55154ca71159433d64547646c89bc58e8d5bc903689b62f6326eb4723da1
```

Reproduce both in a shell with `openssl`:

```bash
SECRET='example_secret_do_not_use'
TS='1700000000'
BODY='{"to":"+12025550123","from":"+12025550145","body":"Your table is ready."}'

printf '%s\n%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $NF}'
printf '%s\n'   "$TS"         | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $NF}'
```

Use `printf`, not `echo`: `echo` adds a newline of its own after the body.

## Code

Node.js:

```javascript
const crypto = require('crypto');

// To repeat a request after a timeout, pass the idempotencyKey of the first attempt.
async function callnode(method, path, payload, idempotencyKey = crypto.randomUUID()) {
  const body = payload === undefined ? '' : JSON.stringify(payload); // serialise once
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = crypto.createHmac('sha256', process.env.CALLNODE_API_SECRET)
    .update(ts + '\n' + body)
    .digest('hex');

  const headers = { 'X-Api-Key': process.env.CALLNODE_API_KEY, 'X-Timestamp': ts, 'X-Signature': sig };
  if (body) headers['Content-Type'] = 'application/json';
  if (method === 'POST') headers['X-Idempotency-Key'] = idempotencyKey;

  const res = await fetch('https://api.callnode.io' + path, { method, headers, body: body || undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${data.error}: ${data.message}`), { status: res.status, body: data });
  return data;
}
```

Python (standard library):

```python
import hashlib, hmac, json, os, time, urllib.request, uuid

# To repeat a request after a timeout, pass the idempotency_key of the first attempt.
def callnode(method, path, payload=None, idempotency_key=None):
    body = b"" if payload is None else json.dumps(payload).encode("utf-8")  # serialise once
    ts = str(int(time.time()))
    sig = hmac.new(os.environ["CALLNODE_API_SECRET"].encode(), ts.encode() + b"\n" + body, hashlib.sha256).hexdigest()

    headers = {"X-Api-Key": os.environ["CALLNODE_API_KEY"], "X-Timestamp": ts, "X-Signature": sig}
    if body:
        headers["Content-Type"] = "application/json"
    if method == "POST":
        headers["X-Idempotency-Key"] = idempotency_key or str(uuid.uuid4())

    req = urllib.request.Request("https://api.callnode.io" + path, data=body or None, headers=headers, method=method)
    with urllib.request.urlopen(req) as res:   # raises urllib.error.HTTPError on 4xx and 5xx
        return json.load(res)
```

The same logic with input checks and a command-line mode is in `scripts/sign-request.js` and `scripts/sign_request.py`. Run as a command, each prints a signed curl command and sends nothing:

```bash
export CALLNODE_API_KEY=cn_test_YOUR_KEY
export CALLNODE_API_SECRET=YOUR_SECRET
node scripts/sign-request.js POST https://api.callnode.io/api/v1/messages \
  --body '{"to":"+12025550123","from":"+12025550145","body":"Your table is ready."}'
```

With curl, send the body with `--data-binary` and set `Content-Type: application/json` yourself. `-d @file` removes the line breaks of the file, so the bytes sent are no longer the bytes signed.

## Clock skew

A timestamp more than 300 seconds from the server clock, in either direction, is refused:

| HTTP | `error` | What to do |
| --- | --- | --- |
| `401` | `clock_skew` | The response carries an `X-Server-Time` header (Unix seconds). Sign again with that value as the timestamp and send again. Then fix the local clock. |

A signed request is therefore good for about five minutes. Sign just before sending. Do not cache signatures.

## Idempotency

`X-Idempotency-Key` is a UUID that names one logical request, so that a retry does not act twice.

| Endpoint | Rule |
| --- | --- |
| `POST /api/v1/outbound/calls` | Required. Without it: `400 missing_idempotency_key`. The same key from the same account within 5 minutes answers `200 OK` (not `202`) with the original call's current state and `idempotencyReplay: true`. No second call is placed. |
| `POST /api/v1/messages` | Send it. A repeated key answers `200` with the original message and `idempotencyReplay: true`. Nothing is sent or charged twice. |
| `POST /api/v1/numbers` | No header needed. Buying a number the account already owns answers `200` with the existing record and `idempotencyReplay: true`. Nothing is billed twice. |

A replay of a call looks like this:

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "status": "answered",
  "idempotencyReplay": true,
  "createdAt": "2026-05-24T17:31:08.421Z"
}
```

Practice:

- Generate a new UUID for every new call or message.
- Reuse a key only to repeat the same request when no answer arrived (a timeout or a dropped connection). Sign the repeat with a fresh timestamp. The key, not the signature, is what marks it as the same request.
- Never reuse a key for a different call or message, even later.
- A replay returns the first attempt as it stands. If its `status` is `failed`, that attempt did not go through: place the call again with a new key.
- After `503 service_unavailable` on a call, use a new key as well. The attempt is recorded as a failed call under its key, so repeating that key returns the failed call instead of dialling.

## Secret rotation

When a key's secret is rotated in the dashboard, the previous secret stays valid for 24 hours. During that time requests signed with either secret are accepted, so the new secret can be deployed without downtime. After 24 hours only the new one works.

Status webhooks are another matter: verify them with the secret of the key that made the request (see [status-webhooks.md](status-webhooks.md)). While a rotation is rolling out, accept either secret on the receiving side.

## Authentication errors

| HTTP | `error` | Meaning | What to do |
| --- | --- | --- | --- |
| `401` | `missing_credentials` | One of `X-Api-Key`, `X-Timestamp`, `X-Signature` is absent. | Send all three. |
| `401` | `invalid_signature` | The signature does not match, or the key is unknown. | Read `message`, then check the list below. |
| `401` | `clock_skew` | Timestamp outside 300 seconds. | Sign again with `X-Server-Time`. |
| `401` | `api_key_revoked` | The key was revoked in the dashboard. | Use another key. |
| `403` | `account_suspended` | The account is suspended. | The account owner contacts support. Do not retry. |
| `403` | `scope_denied` | The key lacks the scope the endpoint needs (for example `outbound:call`). | Use a key with that scope. |

## Mistakes that produce invalid_signature

Read the response's `message` first:

- `Unknown API key`: the key itself was not recognised. Check `X-Api-Key`.
- `HMAC mismatch: this request was signed with your API key. Sign it with your API secret ...`: the API key was used as the signing secret. The same message with `without its cn_live_ prefix` (or `cn_test_`) means the key minus its prefix was used. Sign with the API secret.
- `HMAC mismatch` and nothing more: go through this list.

1. Signing one serialisation and sending another. Build the body string once and use that same variable for both. Passing an object to the HTTP client lets the client serialise it again.
2. Leaving out the newline, or adding the method or the path to the signed string.
3. A timestamp in milliseconds. It must be seconds. (Milliseconds are answered with `clock_skew`.)
4. Different timestamps in the header and in the signed string.
5. Uppercase hex, or base64. The signature is lowercase hex.
6. Signing `{}` or `null` for a GET. A request without a body signs an empty body.
7. A proxy, a framework or `curl -d @file` changing the body after it was signed.
8. Sending a JSON body without `Content-Type: application/json`.
9. The API key in place of the secret, whole or without its prefix (the `message` says so), or the secret of another key.
