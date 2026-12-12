# Test mode

Source: https://callnode.io/docs/test-mode

## Contents

- [What a test key does](#what-a-test-key-does)
- [What it does not cover](#what-it-does-not-cover)
- [Test calls](#test-calls)
- [Test messages](#test-messages)
- [A test plan for an integration](#a-test-plan-for-an-integration)
- [Going live](#going-live)

## What a test key does

An API key that starts with `cn_test_` simulates outbound calls and outbound messages. The API answers as it would live, and the lifecycle is played out so that the integration receives the same signed status webhooks.

| | With a `cn_test_` key |
| --- | --- |
| Phones | Nothing is dialled and nothing is delivered. |
| Wallet | No hold, no balance check, no charge, nothing in the billing history. A test key works on an empty wallet. |
| Usage | Test messages do not count against the plan's included messages and do not appear in the message history or usage totals. |
| Validation | Every real check still runs. Errors such as `tcpa_window_violation`, `from_number_not_owned` (calls), `from_not_owned` and `campaign_not_registered` (messages) fire exactly as they would live. |
| Status webhooks | Sent, and signed with the test key's secret. |
| Signing | The same as live. A test key has its own secret. |

A test key and a live key can exist on the same account. Use the test key in local development and CI, and the live key only in production.

## What it does not cover

- **The numbers API.** Searching, buying, updating and releasing numbers are not simulated. A purchase with a test key orders a real number and bills the wallet. See [numbers.md](numbers.md#real-with-any-key).
- **The conversational webhook.** Nothing is dialled and nobody speaks, so a test call never reaches the call's `webhookUrl`. There is no `call_started` and no `user_speech` request. The same goes for a realtime WebSocket: no socket is opened.
- **Caller ID verification.** A test call is not refused with `caller_id_not_verified` when the `from` number is unverified. A live call is. Verify the number before switching keys.
- **The weekly redial cap.** Test calls are not counted towards `redial_cap`.
- **Media.** MMS `media` URLs are recorded as given and are not downloaded.

To hear an agent answer, a live call is needed: place one with a live key to a phone the user owns, with the user's go-ahead.

## Test calls

`POST /api/v1/outbound/calls` with a test key answers `202` with a normal `callId` and `status: "originating"`. Then:

| About | What happens |
| --- | --- |
| 0 s | The `202` answer. |
| 2 s | The call becomes `answered`. `call.answered` is sent to `statusWebhookUrl`. |
| 5 s | The call becomes `completed`. `call.completed` is sent with `durationSecs: 3` and `costUsd: "0.00"`. |

While a test call is in flight it counts towards the concurrency cap like any other call. `GET /api/v1/outbound/calls/:callId` shows the same states.

To force a failure, call one of these destinations with a test key. About two seconds after the request the call becomes `failed` and `call.failed` is sent:

| `to` | `failureCode` |
| --- | --- |
| `+15005550001` | `no_answer` |
| `+15005550002` | `carrier_rejected` |
| `sip:reject@test.invalid` | `endpoint_rejected` (a SIP destination, with `sipCause` on the event) |

## Test messages

`POST /api/v1/messages` with a test key answers the same `202` as a live send, with `cost: 0`. Nothing is sent to the recipient.

| About | What happens |
| --- | --- |
| 0 s | The `202` answer, with `id`, `status: "sent"` and `cost: 0`. |
| 2 s | `message.delivered` is sent to `statusWebhookUrl`, if one was given. Its `messageId` starts with `cn-msg-test-`. |

To force a failure, send to one of these numbers. `message.failed` is sent in place of `message.delivered`:

| `to` | `errorCode` | Stands for |
| --- | --- | --- |
| `+15005550001` | `4720` | An invalid destination: a number that does not exist, or one that cannot receive texts, such as a landline. |
| `+15005550002` | `4406` | A valid North American number that is not assigned to a carrier yet. |

- `GET /api/v1/messages/:id` with a test key finds only test messages. A live key finds only live ones.
- Idempotency works the same way: a repeated `X-Idempotency-Key` answers `200` with the original test message.

## A test plan for an integration

All of this runs with a test key, with no charge and no phone ringing. The checks are the live ones, so the `from` number must be a real number on the account that would pass them: an active number on a verified account for calls, and a number registered for texting for messages. The one check a test call skips is caller ID verification.

1. **Signing.** `GET /api/v1/outbound/calls?limit=1` answers `200`. Then break the signature on purpose and expect `401 invalid_signature`.
2. **Clock handling.** Sign with a timestamp 10 minutes old and expect `401 clock_skew` with an `X-Server-Time` header. Check that the client signs again with it.
3. **A call that succeeds.** Place a call to an ordinary number. Expect `202`, then `call.answered` and `call.completed` at the status endpoint, both passing signature verification.
4. **A call that fails.** Call `+15005550001`. Expect `call.failed` with `failureCode: "no_answer"`.
5. **Idempotency.** Send the same call twice with one `X-Idempotency-Key`. Expect `202`, then `200` with `idempotencyReplay: true` and the same `callId`.
6. **A text that is delivered and one that fails.** Send to an ordinary number, then to `+15005550002`. Expect `message.delivered`, then `message.failed` with `errorCode: "4406"`.
7. **A refusal.** Use a `from` number the account does not own and expect `403 from_number_not_owned` (calls) or `403 from_not_owned` (messages). Check that the code reports it and does not retry.
8. **A tampered webhook.** Replay a captured status event with one byte of the body changed. The handler must answer `401`.

Calling hours are checked in test mode too. A test call or text to a number where it is night can answer `403 tcpa_window_violation`. That is the real rule, not a fault in the test.

## Going live

1. Swap in the `cn_live_` key and its secret. Nothing else in the code changes.
2. The owner verifies each `from` number as a caller ID in the dashboard.
3. The owner checks that the account has completed business verification and that numbers used for texting are registered.
4. The wallet needs funds.
5. Make the first live call to a phone the user owns, with their go-ahead.
6. The conversational webhook or realtime server gets its first real traffic now. Watch `webhookErrors` on the first calls (see [conversational-webhook.md](conversational-webhook.md#request-log)).
