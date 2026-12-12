# Status webhooks

Sources: https://callnode.io/docs/outbound-calls/webhooks (calls) and https://callnode.io/docs/messaging (messages)

## Contents

- [What they are](#what-they-are)
- [Call events](#call-events)
- [Message events](#message-events)
- [Headers on a signed delivery](#headers-on-a-signed-delivery)
- [Verify the signature](#verify-the-signature)
- [Worked example](#worked-example)
- [Delivery and retries](#delivery-and-retries)
- [Unsigned deliveries](#unsigned-deliveries)
- [Handler checklist](#handler-checklist)

## What they are

A status webhook is a one-way notice of what happened to a call or a message. CallNode POSTs a JSON event to the `statusWebhookUrl` you sent with `POST /api/v1/outbound/calls` or `POST /api/v1/messages`. Answer with any 2xx status. The body of your answer is ignored.

This is not the conversational webhook. That one runs the call turn by turn, expects a JSON reply and is not signed (see [conversational-webhook.md](conversational-webhook.md)).

`statusWebhookUrl` must be a public `http://` or `https://` address. A loopback, private or internal address is refused with `400 blocked_destination`, and the call is not placed or the message is not sent.

## Call events

Three events, each for the call named by `callId`.

`call.answered`: the called party picked up.

```json
{
  "event": "call.answered",
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "timestamp": "2026-05-24T17:31:14.105Z",
  "metadata": { "leadId": "lead_123" }
}
```

`call.completed`: the call ended normally.

```json
{
  "event": "call.completed",
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "timestamp": "2026-05-24T17:32:48.992Z",
  "metadata": { "leadId": "lead_123" },
  "durationSecs": 94,
  "costUsd": "0.04"
}
```

`call.failed`: the call did not complete.

```json
{
  "event": "call.failed",
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "timestamp": "2026-05-24T17:31:11.500Z",
  "metadata": { "leadId": "lead_123" },
  "failureCode": "no_answer"
}
```

- `metadata` is the object sent when the call was placed, or `null` when none was sent.
- `costUsd` is a string.
- `failureCode` values are listed in [errors.md](errors.md#failure-codes). For a call to a SIP destination, `call.failed` also carries the raw cause as `sipCause`.
- Read fields by name and ignore the ones you do not know. Do not depend on the order of the keys.

## Message events

Sent when a message reaches a final state. `sent` is not final, so it produces no event.

`message.delivered`:

```json
{
  "event": "message.delivered",
  "id": "cmexamplemessage000000001",
  "messageId": "1785606116131examplecarrierid",
  "to": "+12025550123",
  "from": "+12025550145",
  "status": "delivered",
  "timestamp": "2026-05-31T18:04:11.221Z",
  "errorCode": null,
  "deliveredAt": "2026-05-31T18:04:11.221Z",
  "metadata": { "leadId": "lead_123" }
}
```

`message.failed`:

```json
{
  "event": "message.failed",
  "id": "cmexamplemessage000000001",
  "messageId": "1785606116131examplecarrierid",
  "to": "+12025550123",
  "from": "+12025550145",
  "status": "failed",
  "timestamp": "2026-05-31T18:04:12.880Z",
  "errorCode": "4406",
  "deliveredAt": null,
  "metadata": { "leadId": "lead_123" }
}
```

- `id` is the CallNode id returned by the send. Use it with `GET /api/v1/messages/:id`.
- `messageId` is the carrier's id.
- `errorCode` is the carrier's code for the failure, as a string.

## Headers on a signed delivery

Every call event is signed. A message event is signed unless the message was sent from the dashboard, or the key that sent it was deleted before the event went out (see [Unsigned deliveries](#unsigned-deliveries)).

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `X-Timestamp` | Unix seconds at the time of this delivery attempt. |
| `X-Signature` | Lowercase hex `HMAC-SHA256(secret, X-Timestamp + "\n" + body)`. |
| `X-Event-Source` | Always `callnode-outbound`, for call events and message events alike. |

The secret is the API secret of the key that placed the call or sent the message. It is the same secret that signs your requests.

## Verify the signature

1. Keep the raw request body, the bytes as they arrived. Do not parse the JSON and serialise it again: the result may differ by a byte and the signature will not match.
2. Compute lowercase hex `HMAC-SHA256(secret, X-Timestamp + "\n" + rawBody)`.
3. Compare it with `X-Signature` in constant time. Check that the two have the same length first: some constant-time functions throw on a length mismatch (Node's `crypto.timingSafeEqual` does).
4. Optional but recommended: refuse a delivery whose `X-Timestamp` is more than 300 seconds from your clock. Every retry is signed afresh with its own timestamp, so the check also passes on retries.
5. Only then parse the body and act on it.

`scripts/verify-webhook.js` and `scripts/verify_webhook.py` do steps 2 to 4.

Node.js with Express:

```javascript
const express = require('express');
const { verifyWebhook } = require('./scripts/verify-webhook');

const app = express();

// express.raw keeps the body as a Buffer for this route.
app.post('/callnode/status', express.raw({ type: 'application/json' }), (req, res) => {
  const result = verifyWebhook({
    secret: process.env.CALLNODE_API_SECRET,
    timestamp: req.headers['x-timestamp'],
    signature: req.headers['x-signature'],
    rawBody: req.body
  });
  if (!result.ok) return res.status(401).end();

  const event = JSON.parse(req.body.toString('utf8'));
  res.status(200).end();
  handleEvent(event); // your own function; make it safe to run twice
});
```

Python, any framework that gives the raw body as bytes:

```python
import os
from verify_webhook import verify_webhook

ok, reason = verify_webhook(
    secret=os.environ["CALLNODE_API_SECRET"],
    timestamp=headers.get("X-Timestamp"),
    signature=headers.get("X-Signature"),
    raw_body=raw_body,
)
if not ok:
    return 401
```

Without the helper, the check is four lines:

```javascript
const expected = crypto.createHmac('sha256', secret).update(timestamp + '\n').update(rawBody).digest('hex');
const a = Buffer.from(expected);
const b = Buffer.from(String(signature || ''));
const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
```

```python
expected = hmac.new(secret.encode(), (timestamp or "").encode() + b"\n" + raw_body, hashlib.sha256).hexdigest()
ok = hmac.compare_digest(expected.encode(), (signature or "").encode())
```

Which secret:

- One endpoint that receives events for several API keys must try the secret of each key.
- An event is signed with the key's current secret. After a rotation, deliveries are signed with the new secret at once. Pass both secrets to the helper (`secret: [newSecret, oldSecret]`) while the rotation is rolling out.
- With a `cn_test_` key, the simulated events are signed with that test key's secret.

## Worked example

Check a verifier against these values. The secret is a placeholder.

| Input | Value |
| --- | --- |
| Secret | `example_secret_do_not_use` |
| `X-Timestamp` | `1700000000` |
| Raw body (187 bytes, one line, no trailing newline) | see below |

```
{"event":"call.completed","callId":"cn-ob-11111111-2222-4333-8444-555555555555","timestamp":"2023-11-14T22:13:20.000Z","metadata":{"leadId":"lead_123"},"durationSecs":94,"costUsd":"0.04"}
```

Expected `X-Signature`:

```
e1640da424e9bfd61597763ec7ddea9fa62533e456b157e60081e140b2204a9d
```

From a shell, with the body saved in `event.json` without a trailing newline:

```bash
export CALLNODE_API_SECRET='example_secret_do_not_use'
node scripts/verify-webhook.js --timestamp 1700000000 \
  --signature e1640da424e9bfd61597763ec7ddea9fa62533e456b157e60081e140b2204a9d \
  --body-file event.json --tolerance 0
```

It prints `valid`. `--tolerance 0` turns the freshness check off, which an old capture needs. Change one character of the body and it prints `invalid: bad_signature`.

## Delivery and retries

Call events are delivered at least once. If the endpoint answers outside 2xx, or does not answer within 15 seconds, the event is sent again:

| Attempt | Sent |
| --- | --- |
| 1 | At once |
| 2 | 5 seconds later |
| 3 | 30 seconds after that |
| 4 | 5 minutes after that |
| 5 | 30 minutes after that |
| 6 | 2 hours after that |
| 7 | 6 hours after that. Then the event is dropped. |

- The body is the same on every attempt. `X-Timestamp` and `X-Signature` are new on every attempt.
- The same event can arrive more than once. Deduplicate on `callId` plus `event`.
- Delivery to one `statusWebhookUrl` is capped at 10 events a second. Events over the cap are queued.
- A URL that turns out not to be a public address is not tried again.

Message events are sent once, when the message becomes `delivered` or `failed`. Do not count on a second attempt: if a delivery is missed, read the state with `GET /api/v1/messages/:id`.

A webhook is a convenience, not the record. The call or message itself is always readable with `GET`.

## Unsigned deliveries

A message sent from the dashboard, not through the API, has no API key to sign with. Its status event arrives without `X-Timestamp`, `X-Signature` and `X-Event-Source`. The same happens when the key that sent a message is deleted before its status event goes out. The helpers answer `missing_header` for such an event. If the endpoint must refuse unsigned requests, send through the API and delete a key only after its messages have settled.

## Handler checklist

1. Read the raw body before any JSON parser.
2. Verify with the right secret, in constant time, with a length check.
3. Answer 2xx quickly, within 15 seconds at most. Do slow work after answering.
4. Make the handler safe to run twice for the same event.
5. Branch on `event`. Ignore event names you do not know.
6. Never log the secret. Never put it in the webhook URL.
