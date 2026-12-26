# Outbound calls

Source: https://callnode.io/docs/outbound-calls (limits: https://callnode.io/docs/rate-limits)

## Contents

- [Endpoints](#endpoints)
- [Place a call](#place-a-call)
- [Who runs the conversation](#who-runs-the-conversation)
- [Read a call](#read-a-call)
- [List calls](#list-calls)
- [End a call](#end-a-call)
- [Transfer a live call](#transfer-a-live-call)
- [Checks every call passes](#checks-every-call-passes)
- [Calling hours and the Phone Book](#calling-hours-and-the-phone-book)
- [Turn-taking](#turn-taking)
- [Acknowledgment phrases](#acknowledgment-phrases)
- [SIP destinations](#sip-destinations)

## Endpoints

All are signed as described in [authentication.md](authentication.md).

| Method and path | Purpose | Success |
| --- | --- | --- |
| `POST /api/v1/outbound/calls` | Place a call | `202` (`200` on an idempotency replay) |
| `GET /api/v1/outbound/calls/:callId` | Read one call | `200` |
| `GET /api/v1/outbound/calls` | List calls | `200` |
| `DELETE /api/v1/outbound/calls/:callId` | End a call | `202` |
| `POST /api/v1/calls/:callId/transfer` | Move the caller to another destination | `202` |

Placing, ending and transferring need the key scope `outbound:call`. Reading and listing need `outbound:read`. A key without the scope gets `403 scope_denied`.

## Place a call

`POST /api/v1/outbound/calls` with the three authentication headers, `Content-Type: application/json` and `X-Idempotency-Key` (a UUID, required).

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `to` | string | Yes | An E.164 number (a plus sign and 7 to 15 digits), a `sip:` URI, or, with `sipTrunkId`, an E.164 number or an extension. |
| `from` | string | Yes | E.164. An `active` number on the account. It is the caller ID. For a live call to a phone number it must be verified as a caller ID, or the answer is `403 caller_id_not_verified`. |
| `webhookUrl` | string | No | The conversational webhook for this call. Overrides the one stored on the `from` number. A public `http://` or `https://` address. |
| `webhookAuth` | object | No | What CallNode sends to that webhook: `type` is `none`, `basic`, `bearer` or `header`, with `value` and, for `header`, `headerName`. |
| `realtime` | object | No | Run the call over a WebSocket instead: `{ "url": "wss://...", "auth": { ... } }`. Overrides the setting of the `from` number. See [realtime.md](realtime.md). |
| `agent` | object | No | Let the CallNode voice agent run the conversation: `{ "instructions": "..." }` (1 to 2000 characters) and an optional `maxCallSecs` (30 to 3600). |
| `statusWebhookUrl` | string | No | Where lifecycle events are POSTed. A public address. See [status-webhooks.md](status-webhooks.md). |
| `metadata` | object | No | Your own JSON, 4 KB at most. Returned on status webhooks, on the call record and on every conversational webhook request of the call. |
| `maxDurationSecs` | integer | No | Hard limit on the call length. Default `1800`. Range 5 to 7200. |
| `turnTaking` | object | No | How long to wait before the caller's turn is treated as finished. See [Turn-taking](#turn-taking). |
| `acknowledgments` | object | No | Short phrases spoken while your webhook prepares a reply. See [Acknowledgment phrases](#acknowledgment-phrases). |
| `tcpaOverride` | boolean | No | Place the call outside 8 AM to 9 PM at the called party's local time. For transactional or existing-relationship calls only. |
| `tcpaOverrideReason` | string | With `tcpaOverride` | The basis for the override, at least 3 characters. It is recorded against the call. |
| `sipTrunkId` | string | No | The id of a saved SIP trunk. Cannot be combined with a `sip:` `to`. |
| `srtp` | boolean | No | Encrypt the audio of a call to a SIP destination reached over TLS. |

```json
{
  "to": "+12025550123",
  "from": "+12025550145",
  "webhookUrl": "https://agent.example.com/voice",
  "webhookAuth": { "type": "header", "headerName": "X-Agent-Token", "value": "token-your-endpoint-checks" },
  "statusWebhookUrl": "https://agent.example.com/callnode/status",
  "metadata": { "leadId": "lead_123" },
  "maxDurationSecs": 600
}
```

Answer, `202 Accepted`:

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "status": "originating",
  "createdAt": "2026-05-24T17:31:08.421Z"
}
```

What the answer means:

- `202` says the call was accepted for dialling. It does not say anyone answered. Follow the call with the status webhook or with `GET`.
- Read `status` in the `202`. It is normally `originating`. It is `failed` when the destination refused the call at once. The call record then holds the `failureCode` and a `call.failed` event is sent.
- A repeated `X-Idempotency-Key` answers `200` with the first call's `callId`, its current `status`, `createdAt` and `idempotencyReplay: true`. No second call is placed. The replayed call can be one that failed, so read `status` there too.
- `503 service_unavailable` (with `Retry-After: 30`) means the call did not go out. Wait, then place it again with a new `X-Idempotency-Key`. The attempt is recorded as a failed call under the old key, and repeating that key returns the failed call instead of dialling.
- A validation error names the field in `message`. Codes are in [errors.md](errors.md).

## Who runs the conversation

Pick one per call.

| You send | What happens when the call is answered |
| --- | --- |
| `webhookUrl` (or nothing, with a webhook stored on the `from` number) | CallNode POSTs each turn to that URL. See [conversational-webhook.md](conversational-webhook.md). |
| `realtime` (or nothing, with a realtime URL stored on the `from` number) | CallNode opens a WebSocket to your server. The webhook stays as the fallback. See [realtime.md](realtime.md). |
| `agent` | The CallNode voice agent follows `agent.instructions`. It introduces itself as an AI assistant calling on behalf of your business and says the call is transcribed. The summary and transcript are stored with the call. |

The voice agent is billed per started minute on top of the call itself (rates: https://callnode.io/pricing). The wallet must cover at least one minute, or the answer is `402 agent_unfunded`. If the agent cannot start, the answer is `503 agent_unavailable`.

## Read a call

`GET /api/v1/outbound/calls/:callId`

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "status": "completed",
  "from": "+12025550145",
  "to": "+12025550123",
  "createdAt": "2026-05-24T17:31:08.421Z",
  "originatedAt": "2026-05-24T17:31:08.812Z",
  "answeredAt": "2026-05-24T17:31:14.105Z",
  "endedAt": "2026-05-24T17:32:48.992Z",
  "durationSecs": 94,
  "costUsd": "0.04",
  "failureCode": null,
  "sipTrunkId": null,
  "sipUri": null,
  "phoneBookExempt": false,
  "webhookErrors": 0,
  "webhookLog": null,
  "metadata": { "leadId": "lead_123" }
}
```

| Field | Notes |
| --- | --- |
| `costUsd` | A string, not a number. |
| `failureCode` | Set when `status` is `failed`. The codes are in [errors.md](errors.md#failure-codes). |
| `sipTrunkId`, `sipUri` | `null` for calls to the phone network. |
| `phoneBookExempt` | `true` when the call went out outside calling hours to a number in the Phone Book. |
| `webhookErrors`, `webhookLog` | What your conversational webhook answered during the call. Filled in when the call ends. See [conversational-webhook.md](conversational-webhook.md#request-log). |

A call id that does not exist, or belongs to another account, answers `404 not_found`.

Call states:

| `status` | Final | Meaning |
| --- | --- | --- |
| `queued` | No | Reserved. Not used. |
| `originating` | No | Accepted and dialling. |
| `ringing` | No | The called party's phone is ringing. |
| `answered` | No | Picked up. The conversation is running. |
| `completed` | Yes | Ended normally. |
| `failed` | Yes | Did not complete. See `failureCode`. |
| `canceled` | Yes | Ended by `DELETE`. |

## List calls

`GET /api/v1/outbound/calls`

| Query parameter | Notes |
| --- | --- |
| `status` | Filter by state. Repeat it to match several: `?status=answered&status=completed`. |
| `limit` | Default 50, at most 200. |
| `cursor` | The `nextCursor` of the previous page. |

The answer is `{ "calls": [ ... ], "nextCursor": "..." }`. `nextCursor` is `null` on the last page. Each entry has the same fields as a single call, except that `webhookLog` is returned only when one call is fetched. Filter with `status` on the server. Do not fetch large pages to filter them in code.

When a GET has a query string, sign it like any other GET: the timestamp and the newline. The query string is not signed.

## End a call

`DELETE /api/v1/outbound/calls/:callId` answers `202` at once with `{ "callId": "...", "status": "canceled" }`. The call is torn down within about a second.

It is safe to repeat. On a call that already ended (`completed`, `failed`, `canceled`) it answers `202` with the existing status and changes nothing.

## Transfer a live call

`POST /api/v1/calls/:callId/transfer` (note the path: `/api/v1/calls`, not `/api/v1/outbound/calls`).

```json
{ "destination": "+12025550167" }
```

Answer, `202 Accepted`:

```json
{
  "callId": "11111111-2222-4333-8444-555555555555",
  "destination": "+12025550167",
  "status": "transferring"
}
```

- `destination` is an E.164 number or a `sip:` URI pointing at your own endpoint.
- `callId` is the id of the call the caller is on, the same id CallNode sends in the conversational webhook. On a call that is already bridged to your own endpoint, it is the caller's leg, not the leg your endpoint sees.
- The caller is moved, and whatever they were connected to is hung up.
- The endpoint acts on calls to your numbers. On a call you placed through the API, transfer from inside the conversation instead: answer `transfer: true` from the webhook, or send a `transfer` frame in realtime mode.
- `202` means accepted, not connected. The caller is bridged right after.
- A transfer dials a new leg for the account, so it passes the same checks as placing a call: business verification, do-not-call lists and destination classes. If a check blocks it, the caller goes back to the agent instead of being hung up on. The same happens when the destination is busy, declines or does not answer within about 45 seconds.
- The transferred leg gets its own call record and is billed.
- A webhook agent can also transfer from inside the conversation by answering `transfer: true`. See [conversational-webhook.md](conversational-webhook.md).

| HTTP | `error` | Meaning |
| --- | --- | --- |
| `400` | `invalid_request` | `destination` is missing. |
| `400` | `invalid_destination` | `destination` is neither E.164 nor a `sip:` URI. |
| `400` | `blocked_destination` | The SIP host is not a public address. |
| `400` | `transfer_failed` | The call could not be transferred. `message` gives the reason. |
| `403` | `transfer_disabled` | Transfers are not enabled for this account or this call. |
| `404` | `call_not_found` | No active call with that id on this account. |
| `409` | `call_already_bridged` | The call is already connected to another endpoint. |
| `502` | `transfer_unavailable` | The call service could not be reached. Try again. |

## Checks every call passes

A refused request places nothing and charges nothing. None of these is fixed by retrying the same request, except where noted.

| Check | Refusal |
| --- | --- |
| `from` is on the account and `active` | `403 from_number_not_owned`, `403 from_number_inactive` |
| The account is in good standing and has completed business verification | `403 account_suspended`, `403 account_not_verified` |
| `to` is not on your do-not-call list or the platform suppression list | `422 dnc_blocked`. Cannot be overridden. |
| The destination class is enabled. Premium-rate numbers (900, 976), satellite ranges and Caribbean `+1` area codes such as 809, 242 and 876 are off by default. | `403 destination_not_enabled`. Support can enable a range. |
| From January 12, 2027: a number outside the US and Canada has a listed rate | `403 destination_not_enabled` |
| No address on the call points at a service CallNode identifies as fraud tooling | `403 policy_blocked` |
| The same number has not been tried 25 times this week (Monday to Sunday UTC, refused attempts included) | `429 redial_cap`, with `retryAt` in the body. Test keys are not counted. |
| `from` is verified as a caller ID (live calls to phone numbers) | `403 caller_id_not_verified`. Verify the number once in the dashboard: Numbers, open the number, Caller ID card. It is automatic and takes about a minute. |
| Calling hours at the called party | `403 tcpa_window_violation`. See the next section. |
| Calls in progress are under the concurrency cap (default 10, counted across the account) | `409 concurrency_limit_reached` with `Retry-After: 5`. Try again when a call has ended. |
| The wallet holds the $0.10 pre-authorisation floor (from January 12, 2027, for a number outside the US and Canada: the hold plus one minute at its rate). A call with a realtime agent needs $0.10 of balance also while included minutes are left. | `402 insufficient_balance` |
| Every address (`webhookUrl`, `statusWebhookUrl`, the realtime host, a SIP host) is public | `400 blocked_destination` |

The per-key request limit is 60 a minute by default: `429 rate_limit_exceeded` with a `Retry-After` header in seconds. A verified account can raise the concurrency cap of a key to 25 on the API Keys page of the dashboard. Higher limits are set by support.

## Calling hours and the Phone Book

A call to a phone number outside 8 AM to 9 PM at the called party's local time is refused with `403 tcpa_window_violation`. The local time is worked out from the number's area code and exchange.

There are two ways through, and both belong to the account owner, not to the code:

1. **Override, per call.** For a transactional or existing-relationship call, send `tcpaOverride: true` with a `tcpaOverrideReason`. Without the reason the answer is `400 tcpa_override_reason_required`. Never set this by default.
2. **Phone Book, per number.** For the account's own lines (an office, a home, a family member), the owner adds the number once in the dashboard under Phone Book and certifies the right to call it at any hour. Calls and texts to it are then not held to the window and need no override. A Phone Book holds up to 10 numbers and needs a verified account. Entries are added in the dashboard.

The Phone Book changes nothing else. Do-not-call lists, STOP replies, verification, destination classes and the concurrency cap still apply.

A `sip:` destination or an extension has no area code, so the window is not applied to it.

## Turn-taking

CallNode decides when the caller has finished speaking and then sends the turn. Without `turnTaking`, a turn ends about one second after the caller stops, and about two seconds when the sentence sounds unfinished. That suits quick question-and-answer calls. For interviews and other calls where people pause to think:

```json
{ "turnTaking": { "preset": "patient" } }
```

It applies to that call only, and works the same with a webhook, a realtime WebSocket and the voice agent. Calls to your numbers, and outbound calls without `turnTaking`, use the standard timing.

| Field | Values | Meaning |
| --- | --- | --- |
| `preset` | `standard` (default) or `patient` | `patient` waits 3 seconds of silence after a sentence that sounds finished and 5.5 seconds after one that does not. A field you set yourself wins over the preset. |
| `mode` | `silence` (default) or `semantic` | `silence`: a turn ends after a length of silence. `semantic`: a speech model decides when the caller has finished. |
| `endpointingMs` | 100 to 3000, default 400 | Silence mode. The silence that closes a spoken segment. |
| `settleMs` | 0 to 10000, default 350 (0 in semantic mode) | The wait after that before the turn is sent. If the caller starts again, the wait is cancelled and the new words join the same turn. |
| `unfinishedSettleMs` | 0 to 15000, default 1500 | Silence mode. The same wait when the sentence sounds unfinished. Never shorter than `settleMs`. |
| `eotThreshold` | 0.5 to 0.95, default 0.7 | Semantic mode. How sure the model must be that the caller has finished. Higher waits longer. |
| `eotTimeoutMs` | 1000 to 30000, default 5000 | Semantic mode. The silence that ends the turn whatever the model thinks. |

- In silence mode the turn is sent after `endpointingMs + settleMs` of silence (`endpointingMs + unfinishedSettleMs` after an unfinished sentence). A longer wait is also a longer gap before the agent answers.
- With `"mode": "semantic"`, the `patient` preset uses a threshold of 0.9, a limit of 8 seconds and a wait of 1.5 seconds. If semantic mode is not available when a call starts, the call is still placed and runs in silence mode with the same preset.
- A value out of range, a misspelt field, or a field of the other mode answers `400 invalid_turn_taking` and no call is placed.

## Acknowledgment phrases

While a webhook prepares a reply the caller hears nothing. With `acknowledgments`, CallNode speaks one of your phrases when the reply takes longer than a delay you set.

```json
{
  "acknowledgments": {
    "phrases": ["Okay, let me make a note of that.", "Understood. Give me just a moment."],
    "delayMs": 1500
  }
}
```

| Field | Rule |
| --- | --- |
| `phrases` | Required. 1 to 10 phrases, each 2 to 120 characters, all different. One is picked at random each time, never the one picked last. |
| `delayMs` | 0 to 15000, default 1500. Counted from the moment the turn is sent to your webhook. A reply that arrives sooner gets no phrase. |

- Phrases are spoken in the voice set on the `from` number, the same voice that speaks a `replyText` reply.
- The reply plays after the phrase. A phrase plays to its end: the caller cannot cut it off, so keep phrases short.
- Nothing is spoken before the greeting, during a transfer, or when the caller has already started speaking again.
- It applies to webhook replies on calls you place. It does not apply in realtime mode, to the voice agent, or to calls to your numbers.
- A call on which at least one phrase was spoken is billed like a call with a spoken reply (see [conversational-webhook.md](conversational-webhook.md#text-only-replies)).
- A bad list or an out-of-range `delayMs` answers `400 invalid_acknowledgments` and no call is placed.

## SIP destinations

A call can go to your own SIP endpoint instead of the phone network. The three forms are mutually exclusive. The full guide is at https://callnode.io/docs/sip-trunking.

| Form | Request |
| --- | --- |
| Phone network | `to` is E.164. |
| Direct SIP URI | `to` is `sip:user@host[:port][;transport=udp\|tcp\|tls]`. The transport defaults to udp. The port defaults to 5060, or 5061 with TLS. |
| Saved trunk | `sipTrunkId` is the id of a trunk created in the dashboard, and `to` is an E.164 number or an extension the trunk's host understands. |

- `from` is still required and must be a number on the account. It is the caller ID the endpoint sees.
- The host must be public. A hostname is looked up each time a call is placed: every address it has at that moment must be public, and it needs at least one IPv4 address. A host that points at a private or internal address, or does not resolve, is refused with `400 blocked_destination`. A redirect from the endpoint (a SIP `3xx`) is not followed: the call ends as `failed`.
- The endpoint must accept traffic from `198.27.122.194` and `192.95.44.47`. A call may leave from either. Audio is G.711 (PCMU or PCMA) at 8 kHz. DTMF is RFC 2833.
- `"srtp": true` encrypts the audio and is accepted only on a TLS destination (`;transport=tls`, or a trunk reached over TLS). Anywhere else it answers `400 invalid_request`. An endpoint that cannot answer SRTP refuses the call, which ends as `failed` with `endpoint_rejected`. There is no fallback to unencrypted audio.
- Business verification applies to every form. Do-not-call lists and calling hours apply whenever `to` is E.164, including through a trunk.
- SIP destinations are billed at the plan's SIP egress rate and do not draw included minutes.
- From January 12, 2027, calls to numbers outside the US and Canada (Caribbean and Atlantic `+1` numbers included) are billed at the destination's per-minute rate, never less than the plan rate, and do not draw included minutes. Until then they bill at the plan rate like any other call. Each country's rates: https://callnode.io/pricing#wholesale-coverage. The call is hung up when the minutes the balance covered at the start are used.
- A failed SIP call ends with `busy`, `no_answer`, `invalid_destination`, `endpoint_unreachable` or `endpoint_rejected`. The `call.failed` event then also carries the raw cause as `sipCause`. There is no fallback to the phone network.
- Other answers: `400 invalid_sip_uri`, `400 sip_egress_disabled`, `404 trunk_not_found`, `403 trunk_disabled`, `409 trunk_not_registered`.
