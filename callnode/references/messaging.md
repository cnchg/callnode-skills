# Messaging: SMS and MMS

Source: https://callnode.io/docs/messaging (error codes: https://callnode.io/docs/errors)

## Contents

- [Endpoints](#endpoints)
- [Send a message](#send-a-message)
- [Idempotency](#idempotency)
- [Read a message](#read-a-message)
- [What the sending number needs](#what-the-sending-number-needs)
- [Rules enforced on every send](#rules-enforced-on-every-send)
- [Media](#media)
- [Status events](#status-events)
- [Errors](#errors)
- [Test mode](#test-mode)
- [Incoming texts](#incoming-texts)

## Endpoints

Signed as described in [authentication.md](authentication.md). The same API key works for calls, messages and numbers.

| Method and path | Purpose | Success |
| --- | --- | --- |
| `POST /api/v1/messages` | Send an SMS or MMS | `202` (`200` on an idempotency replay) |
| `GET /api/v1/messages/:id` | Read one message | `200` |

## Send a message

`POST /api/v1/messages` with the three authentication headers, `Content-Type: application/json` and an `X-Idempotency-Key`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `to` | string | Yes | The recipient, E.164: a plus sign and 7 to 15 digits. |
| `from` | string | Yes | E.164. A number on the account that is enabled for messaging and registered for texting. |
| `body` | string | Unless `media` is sent | The text. Billed per segment: 160 characters for plain (GSM-7) text, 70 when the text needs Unicode. |
| `media` | string[] | No | Makes the message an MMS. See [Media](#media). |
| `statusWebhookUrl` | string | No | Where `message.delivered` or `message.failed` is POSTed. A public `http://` or `https://` address. |
| `tcpaOverride` | boolean | No | Send outside 8 AM to 9 PM at the recipient's local time. For transactional or existing-relationship messages only. |
| `metadata` | object | No | Your own JSON. Returned when the message is read and on status events. |

```json
{
  "to": "+12025550123",
  "from": "+12025550145",
  "body": "Your demo is confirmed for Wednesday at 10 AM.",
  "statusWebhookUrl": "https://agent.example.com/callnode/status",
  "metadata": { "leadId": "lead_123" }
}
```

Answer, `202 Accepted`:

```json
{
  "id": "cmexamplemessage000000001",
  "status": "sent",
  "cost": 0.01,
  "segments": 1,
  "idempotencyReplay": false
}
```

- `202` means the message was handed on for delivery. It does not mean it reached the phone. Follow it with the status event or with `GET`.
- Keep `id`. It reads the message later and appears on the status events.
- `cost` and `segments` are example values here. The real cost depends on the plan and on the length of the text.

## Idempotency

Send an `X-Idempotency-Key` (a UUID) with every send. A repeated key answers `200` with the original message and `idempotencyReplay: true`. Nothing is sent or charged a second time.

- Use a new UUID for each new message.
- Reuse a key only to repeat the same send after a timeout or a dropped connection.
- A loop that sends many messages must generate the key inside the loop. One shared key delivers only the first message.

## Read a message

`GET /api/v1/messages/:id`

```json
{
  "id": "cmexamplemessage000000001",
  "status": "delivered",
  "from": "+12025550145",
  "to": "+12025550123",
  "messageType": "sms",
  "segments": 1,
  "cost": 0.01,
  "errorCode": null,
  "errorMessage": null,
  "deliveredAt": "2026-05-31T18:04:11.221Z",
  "createdAt": "2026-05-31T18:04:08.004Z",
  "metadata": { "leadId": "lead_123" }
}
```

| `status` | Final | Meaning |
| --- | --- | --- |
| `sent` | No | Accepted for delivery. Waiting for a delivery receipt. |
| `delivered` | Yes | Delivery to the handset was confirmed. |
| `failed` | Yes | Delivery failed. See `errorCode` and `errorMessage`. |

An unknown id answers `404 not_found`. A test key finds only test messages and a live key finds only live ones.

## What the sending number needs

A number can take calls as soon as it is active. Texting takes longer.

| `from` number | Needs | Otherwise |
| --- | --- | --- |
| Any | To be on the account, with `messaging.enabled` not set to `false` on the number (it is `true` by default) | `403 from_not_owned` |
| Local | To be on an approved 10DLC campaign | `403 campaign_not_registered`. The `message` says whether the campaign is in review, the number is still being added, or registration has not been done. |
| Toll-free | To have passed toll-free verification | `403 tollfree_not_verified`. The body carries `tfvStatus`. |

Registration is not part of the send API. The account owner follows it in the dashboard (for a toll-free number: Numbers, then the number's Messaging tab). For a number bought through the API, registration completes in the background: poll `messaging.ready` on the number (see [numbers.md](numbers.md)) and send only when it is `true`.

## Rules enforced on every send

These run on the server for every send. A test key runs them too, except the balance check.

| Rule | Refusal | Can it be overridden? |
| --- | --- | --- |
| Opt-out. A recipient who texted `STOP` (or `UNSUBSCRIBE`, `CANCEL`, `END`, `QUIT`) to the number is suppressed. `START` from them lifts it. | `403 recipient_opted_out` | No |
| Quiet hours. No messages outside 8 AM to 9 PM at the recipient's local time. | `403 tcpa_window_violation` | `tcpaOverride: true`, for a permissible transactional message. Numbers in the account's Phone Book are not held to the window. |
| Registration. See the table above. | `403 campaign_not_registered`, `403 tollfree_not_verified` | No |
| Campaign fee. The monthly fee of the number's texting campaign is overdue. | `403 campaign_past_due` | No. The owner adds funds. |
| Balance. The wallet must cover the message. | `402 insufficient_balance`, with `required` and `current` | No. The owner adds funds. |

Do not write code that retries these refusals, and do not set `tcpaOverride` by default. Whether a message is transactional is the account owner's decision. Ask.

The account is the sender of record, and these checks cannot be switched off. Do not write code that works around an opt-out, for example by sending from another number.

## Media

Each entry of `media` is one of:

- A public URL of the file.
- The file itself as a base64 data URL, for example `data:image/png;base64,...`.

Accepted types: JPG, PNG, GIF, WebP, MP4 and PDF. Up to 5 MB each. CallNode stores a copy and delivers from its own URL, so a short-lived link works, and so does a file that has no public URL at all.

| HTTP | `error` | Meaning |
| --- | --- | --- |
| `400` | `invalid_media` | An inline file is of an unsupported type or too large. `message` says which. |
| `502` | `media_store_failed` | The inline media could not be stored. Nothing was sent. Try again. |

A message needs `body`, `media` or both.

## Status events

With `statusWebhookUrl` set, CallNode POSTs one signed event when the message becomes `delivered` or `failed`. `metadata` comes back unchanged.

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

`id` is the CallNode id returned by the send. `messageId` is the carrier's id.

Verification, headers and delivery behaviour are in [status-webhooks.md](status-webhooks.md). Two points matter most for messages:

- The event is sent once. If the endpoint misses it, read the message with `GET`.
- A message sent from the dashboard produces an unsigned event.

## Errors

In addition to the shared codes in [errors.md](errors.md).

| HTTP | `error` | Meaning | What to do |
| --- | --- | --- | --- |
| `400` | `invalid_request` | `from` and `to` are required, and a message needs a `body` or `media`. | Fix the request. |
| `400` | `invalid_media` | See [Media](#media). | Fix the file. |
| `400` | `blocked_destination` | `statusWebhookUrl` is not a public address. The message is not sent. | Use a public address. |
| `402` | `insufficient_balance` | The wallet is below the message cost. | The owner adds funds. |
| `403` | `from_not_owned` | `from` is not on this account, or messaging is not enabled on it. | Use a number the account owns, with `messaging.enabled` set to `true`. |
| `403` | `recipient_opted_out` | The recipient texted STOP. | Stop. Do not retry. |
| `403` | `tcpa_window_violation` | Outside 8 AM to 9 PM for the recipient. | Send later, or see the rules above. |
| `403` | `tollfree_not_verified` | The toll-free number is not verified for texting. | The owner completes verification. |
| `403` | `campaign_not_registered` | The local number is not on an approved 10DLC campaign. | The owner completes registration. |
| `403` | `campaign_past_due` | The campaign's monthly fee is overdue. | The owner adds funds. |
| `403` | `number_suspended` | CallNode has suspended this number. | The owner contacts support. |
| `404` | `not_found` | No message with that id for this key. | Check the id and whether the key is test or live. |
| `429` | `rate_limit_exceeded` | Too many requests on this key. | Wait the `Retry-After` seconds. |
| `502` | `media_store_failed` | Inline media could not be stored. Nothing was sent. | Try again. |
| `502` | `carrier_error` | The message was refused when it was submitted. `message` carries the reason. | Read the reason before trying again. |

A message that is accepted (`202`) and fails later does not produce an HTTP error. It ends as `failed`, with an `errorCode` on the record and in the `message.failed` event.

Accounts on the wholesale product have a few codes of their own. They are listed at https://callnode.io/docs/errors.

## Test mode

With a `cn_test_` key the send answers the same `202`, with `cost: 0`, and nothing reaches the recipient. About two seconds later a signed `message.delivered` event is sent, if `statusWebhookUrl` was set. Every rule above still runs, except the balance check. Sending to `+15005550001` or `+15005550002` produces `message.failed`. Details: [test-mode.md](test-mode.md).

## Incoming texts

A text sent to one of the account's numbers is POSTed to that number's `messaging.webhookUrl` (set it with the numbers API, see [numbers.md](numbers.md)). The pages this skill is built from do not describe that payload, so this file does not either. Do not guess its fields. Capture a real delivery, or ask the user for the format, before writing a parser.
