# Phone numbers

Source: https://callnode.io/docs/numbers (error codes: https://callnode.io/docs/errors)

## Contents

- [Endpoints](#endpoints)
- [Real with any key](#real-with-any-key)
- [Search](#search)
- [Buy](#buy)
- [Purchase rules](#purchase-rules)
- [Voice and messaging settings](#voice-and-messaging-settings)
- [List, read and update](#list-read-and-update)
- [Release](#release)
- [Errors](#errors)
- [A safe flow for an assistant](#a-safe-flow-for-an-assistant)

## Endpoints

Signed as described in [authentication.md](authentication.md). GET and DELETE sign an empty body: the timestamp and the newline. No `X-Idempotency-Key` is needed on this API.

| Method and path | Purpose | Success |
| --- | --- | --- |
| `GET /api/v1/numbers/available` | Search numbers that can be bought now | `200` |
| `POST /api/v1/numbers` | Buy a number, optionally with its webhooks | `201` (`200` when the account already owns it) |
| `GET /api/v1/numbers` | List the account's numbers | `200` |
| `GET /api/v1/numbers/:id` | Read one number | `200` |
| `PATCH /api/v1/numbers/:id` | Change webhooks, auth, name or tags | `200` |
| `DELETE /api/v1/numbers/:id` | Release a number | `200` |
| `GET /api/v1/numbers/voices` | List the voice ids for spoken replies | `200` |

`:id` is the record id or the number itself in E.164 with the plus sign URL-encoded, for example `%2B12025550145`.

## Real with any key

Test mode simulates outbound calls and outbound messages. It does not cover this API. A purchase made with a `cn_test_` key orders a real number and bills the wallet, and a release made with one releases a real number.

So, for an assistant:

- Searching is safe. It changes nothing.
- Never buy or release a number unless the user asked for that exact action. Show the number and `pricing.totalDueNow` first and wait for a yes.
- Do not put a purchase in a test suite, a loop or a retry wrapper.

## Search

`GET /api/v1/numbers/available`

| Query parameter | Notes |
| --- | --- |
| `type` | `local` (default) or `tollfree`. |
| `areaCode` | Three digits. Required when `type=local`. |
| `prefix` | Toll-free only: a toll-free prefix from `800` to `888`. 800 and 822 are usually out of stock. 833 to 888 have stock. |
| `vanity` | Toll-free only: a word of 4 to 7 letters or digits, for example `NEWCAR`. Wins over `prefix`. Matches are rare. |
| `quantity` | How many candidates to return, 1 to 25. Default 10. |

```
GET https://api.callnode.io/api/v1/numbers/available?type=local&areaCode=202
```

```json
{
  "numbers": [
    {
      "phoneNumber": "+12025550145",
      "type": "local",
      "city": "WASHINGTON",
      "region": "DC",
      "rateCenter": "WASHINGTON"
    }
  ],
  "count": 1,
  "pricing": {
    "setupFee": 2,
    "monthlyFee": 1.99,
    "perMinuteRate": 0.02,
    "totalDueNow": 3.99,
    "includedInSubscription": false
  }
}
```

- The amounts above are an example. The `pricing` block in a real answer is specific to the account and is the authority: `totalDueNow` is exactly what a purchase would take from the wallet at that moment.
- `setupFee` is the one-time fee for a new number. It is 0 for a number the plan includes, and it is not charged when a released number is restored.
- An empty `numbers` array means no stock in that area. Try a neighbouring area code or another toll-free prefix.

## Buy

`POST /api/v1/numbers` bills the wallet for the one-time setup fee and the first month.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `phoneNumber` | string | Yes | E.164. A number returned by the search. |
| `type` | string | No | `local` or `tollfree`. Worked out from the number when left out. |
| `friendlyName` | string | No | A label, up to 100 characters. |
| `tags` | string[] | No | Up to 10 labels of 1 to 24 characters each: letters, digits, spaces, dots, underscores, hyphens. |
| `voice` | object | No | See [Voice and messaging settings](#voice-and-messaging-settings). |
| `messaging` | object | No | See [Voice and messaging settings](#voice-and-messaging-settings). |

```json
{
  "phoneNumber": "+12025550145",
  "friendlyName": "Support line",
  "tags": ["support"],
  "voice": {
    "webhookUrl": "https://agent.example.com/voice",
    "webhookAuth": { "type": "bearer", "value": "token-your-endpoint-checks" }
  },
  "messaging": {
    "webhookUrl": "https://agent.example.com/sms",
    "webhookAuth": { "type": "bearer", "value": "token-your-endpoint-checks" },
    "enabled": true
  }
}
```

Answer, `201 Created` (amounts are an example):

```json
{
  "number": {
    "id": "cmexamplenumber0000000001",
    "phoneNumber": "+12025550145",
    "type": "local",
    "friendlyName": "Support line",
    "status": "active",
    "purchaseSource": "api",
    "tags": ["support"],
    "voice": {
      "webhookUrl": "https://agent.example.com/voice",
      "webhookAuth": { "type": "bearer", "valueSet": true },
      "webhookTimeout": 30000
    },
    "messaging": {
      "webhookUrl": "https://agent.example.com/sms",
      "webhookAuth": { "type": "bearer", "valueSet": true },
      "enabled": true,
      "ready": false
    },
    "monthlyRate": 1.99,
    "perMinuteRate": 0.02,
    "includedInSubscription": false,
    "createdAt": "2026-07-12T22:10:04.000Z",
    "updatedAt": "2026-07-12T22:10:04.000Z"
  },
  "charged": 3.99,
  "breakdown": { "setupFee": 2, "monthlyFee": 1.99, "total": 3.99 },
  "wallet": { "previousBalance": 25.00, "newBalance": 21.01 },
  "includedInSubscription": false,
  "idempotencyReplay": false
}
```

The balance is checked before anything is ordered. An insufficient balance answers `402` and nothing happens. A failed order answers `502` and nothing is billed. The webhook settings are validated before the purchase too, so a bad address costs nothing.

## Purchase rules

- **Buying a number twice is safe.** If the account already owns the number, the answer is `200` with the existing record and `idempotencyReplay: true`. Nothing is billed again. This makes a retry after a timeout safe.
- **A released number can be bought back.** Buying a number the account released restores it, with fresh billing, for at least 30 days after the release (90 days for a toll-free number).
- **Unverified accounts hold at most 5 numbers.** Past that: `403 number_limit_reached`, with `limit` and `current` in the body. A number bought in the last 30 days still counts after it is released. The owner completes business verification in the dashboard (Compliance) to lift the limit.
- **10 new numbers in any 24 hours, for every account.** The count covers the dashboard, this API and wholesale orders together. Past that: `403 number_daily_limit_reached`, with `limit`, `current`, `nextAt` and `retryAfterSeconds`. Restoring a number does not count.
- **Calls work at once. Texting does not.** The number can take calls as soon as it is `active`. Registration for texting finishes in the background. Poll `messaging.ready` on the number and send texts only when it is `true` (see [messaging.md](messaging.md)).
- **Calling out needs one more step.** Before a live outbound call can use the number as `from`, the number must be verified as a caller ID in the dashboard (Numbers, open the number, Caller ID card). See [calls.md](calls.md).

## Voice and messaging settings

The same `voice` and `messaging` objects are accepted when buying and by `PATCH /api/v1/numbers/:id`. Send only the fields to change.

| Field | Type | Meaning |
| --- | --- | --- |
| `voice.webhookUrl` | string | The conversational webhook for calls to this number (see [conversational-webhook.md](conversational-webhook.md)). An empty string disconnects it. |
| `voice.webhookAuth` | object | What CallNode sends to that webhook. See the table below. |
| `voice.webhookTimeout` | integer | How long each turn may take on calls to this number, in milliseconds. 1000 to 120000. Default 30000. |
| `voice.realtime` | object | Realtime WebSocket mode: `{ "url": "wss://...", "auth": { ... }, "voice": "...", "tier": "standard" }`. `null` turns it off. The webhook stays as the fallback. `tier` is `standard` or `premium`; Premium is accepted only where it is offered on the account, otherwise `400 validation_error` naming `premium_not_available`. See [realtime.md](realtime.md). |
| `voice.trunkId` | string | Deliver calls to one of the account's SIP trunks instead of an agent. Setting it clears `voice.sipUri`. |
| `voice.sipUri` | string | Deliver calls straight to `sip:user@host[:port][;transport=udp\|tcp\|tls]`. Setting it clears `voice.trunkId`. A new address needs phone-system access on the account, or the answer is `403 phone_system_access_required`. |
| `voice.srtp` | boolean | Encrypt the audio of that delivery. Accepted only with a `voice.sipUri` ending in `;transport=tls`. Default `false`. |
| `messaging.webhookUrl` | string | Where each incoming SMS or MMS for this number is POSTed. |
| `messaging.webhookAuth` | object | Same shape as `voice.webhookAuth`. |
| `messaging.enabled` | boolean | The switch for forwarding incoming messages. Default `true`. |

Every address must be public. A loopback, private or internal address is refused with `400 validation_error`.

| `webhookAuth.type` | Fields | What CallNode sends |
| --- | --- | --- |
| `none` | | No auth header. |
| `basic` | `value` is `user:pass` | `Authorization: Basic <base64>` |
| `bearer` | `value` is the token | `Authorization: Bearer <token>` |
| `header` | `headerName` and `value` | `<headerName>: <value>` |

Auth values are write-only. An answer describes stored auth as `{ "type": "bearer", "valueSet": true }` and never returns the value. To rotate it, PATCH a new `value`.

## List, read and update

`GET /api/v1/numbers` returns `{ "numbers": [ ... ], "count": n }`, newest first. Each entry has the shape of the `number` object above. Filters, applied on the server and combinable:

| Query parameter | Matches |
| --- | --- |
| `status` | For example `active`. |
| `type` | `local` or `tollfree`. |
| `purchaseSource` | `web` or `api`. |
| `tag` | One tag, exactly. |
| `q` | Text found in the number's digits, the friendly name or a tag. |

`GET /api/v1/numbers/:id` returns `{ "number": { ... } }`.

`PATCH /api/v1/numbers/:id` changes the voice webhook, the messaging webhook, their auth, the friendly name and the tags, and returns `200` with `{ "number": { ... } }`. Only the fields sent change. `tags` is replaced as a whole list, and `[]` clears it. A change applies from the next call or message.

```json
{
  "voice": {
    "webhookUrl": "https://agent.example.com/voice",
    "webhookAuth": { "type": "bearer", "value": "a-new-token" }
  }
}
```

`GET /api/v1/numbers/voices` lists the voice ids that `voice.realtime.voice` accepts. Add `?tier=premium` for the Premium Voice list.

## Release

`DELETE /api/v1/numbers/:id` releases the number and stops its billing. Incoming calls and messages stop at once.

```json
{
  "id": "cmexamplenumber0000000001",
  "phoneNumber": "+12025550145",
  "released": true,
  "restorable": true
}
```

When `restorable` is `true`, buying the same number again restores it for at least 30 days after the release (90 days for a toll-free number). After that the number may be gone for good.

A number CallNode has suspended cannot be released: `409 number_suspended`.

## Errors

In addition to the shared codes in [errors.md](errors.md).

| HTTP | `error` | Meaning | What to do |
| --- | --- | --- | --- |
| `400` | `validation_error` | A malformed number, a bad webhook URL or auth block, a missing `areaCode` and so on. | `message` says exactly what to fix. |
| `402` | `insufficient_balance` | The wallet cannot cover the purchase. The body carries `required`, `current` and `needed`. Nothing was ordered. | The owner adds funds. |
| `403` | `number_limit_reached` | Purchase: the unverified account has its 5 numbers. | The owner completes business verification. |
| `403` | `number_daily_limit_reached` | Purchase: 10 new numbers were added in 24 hours. | Try again after `nextAt`. |
| `403` | `phone_system_access_required` | A new `voice.sipUri` on an account without phone-system access. Nothing was ordered or changed. | The owner asks for access on the Compliance page of the dashboard. |
| `404` | `not_found` | No number with that id or E.164 number on this account. | Check the id. |
| `409` | `number_unavailable` | Already owned by another account, or reserved. | Search again and pick another. |
| `409` | `number_suspended` | Release: CallNode has suspended this number. | The owner contacts support. |
| `502` | `search_failed` | The search failed. Nothing was billed. | Try again. |
| `502` | `provider_error` | The order or the activation could not be completed. Nothing was billed. | Try again, or pick another number. |

## A safe flow for an assistant

1. Search, and show the user the candidates with `pricing.totalDueNow`.
2. Wait for the user to choose a number and agree to the charge.
3. Buy it, with the `voice` and `messaging` settings in the same request.
4. Read `charged` and `wallet.newBalance` from the answer and report them.
5. Tell the user what is still theirs to do in the dashboard: verify the number as a caller ID before calling out from it, and follow the texting registration (a 10DLC campaign for a local number, toll-free verification for a toll-free one) before sending texts.
6. Before the first text, read the number and check `messaging.ready`.
