# Errors

Source: https://callnode.io/docs/errors (limits: https://callnode.io/docs/rate-limits)

## Contents

- [Error shape](#error-shape)
- [How to handle an error](#how-to-handle-an-error)
- [Every API: authentication](#every-api-authentication)
- [Every API: account, policy and limits](#every-api-account-policy-and-limits)
- [Calls API](#calls-api)
- [Messages API](#messages-api)
- [Numbers API](#numbers-api)
- [Failure codes](#failure-codes)
- [Messages that fail after being accepted](#messages-that-fail-after-being-accepted)
- [Other APIs](#other-apis)

## Error shape

Every answer outside 2xx is JSON:

```json
{
  "error": "from_number_not_owned",
  "message": "From number +12025550145 is not owned by this account",
  "retryable": false
}
```

| Field | Use |
| --- | --- |
| `error` | A stable code. Branch on this. |
| `message` | Text for a person. Show it or log it. Do not parse it. |
| `retryable` | Whether sending the same request again can succeed. |

The calls API sends `retryable` on every error. The messages and numbers APIs send `error` and `message`, sometimes with extra detail fields named below, and usually leave `retryable` out. Treat a missing `retryable` as `false` unless the table says otherwise.

## How to handle an error

1. Branch on the HTTP status and on `error`. Never on the wording of `message`.
2. Retry only what the tables mark as retryable, with a pause, and honour `Retry-After` when it is present.
3. A refusal that depends on the account, the number or the recipient (verification, registration, opt-out, do-not-call, calling hours, funds) is not fixed by code. Report it to the user with the `message`.
4. When no answer arrived at all, repeat the request with the same `X-Idempotency-Key` (calls and messages), so that it does not act twice. Then read `status` in the answer: a replayed call that is `failed` needs a new request with a new key.
5. Log `error`, `message`, the HTTP status and the `callId` or message `id`. Never log the secret or the signature inputs.

## Every API: authentication

| HTTP | `error` | Retry | Meaning and what to do |
| --- | --- | --- | --- |
| `401` | `missing_credentials` | No | `X-Api-Key`, `X-Timestamp` or `X-Signature` is missing. Send all three. |
| `401` | `invalid_signature` | No | The signature does not match, or the key is unknown. Sign the exact bytes that are sent, with the API secret. The `message` says when the API key was used instead (whole, or without its `cn_live_` / `cn_test_` prefix). Checklist in [authentication.md](authentication.md#mistakes-that-produce-invalid_signature). |
| `401` | `clock_skew` | Yes | The timestamp is more than 300 seconds off. Sign again using the `X-Server-Time` response header, then fix the clock. |
| `401` | `api_key_revoked` | No | The key was revoked in the dashboard. Use another key. |
| `403` | `scope_denied` | No | The key lacks the scope the endpoint needs. The calls API uses `outbound:call` (place, end, transfer) and `outbound:read` (read, list). Use a key that has it. |

## Every API: account, policy and limits

| HTTP | `error` | Retry | Meaning and what to do |
| --- | --- | --- | --- |
| `403` | `account_suspended` | No | CallNode has suspended the account. Keys, calls and messages stop. The owner contacts support. |
| `403` | `number_suspended` | No | CallNode has suspended this one number. Messages from it are refused, and calls from it answer `from_number_inactive`. The owner contacts support. |
| `403` | `policy_blocked` | No | A webhook, status webhook, realtime socket or SIP destination on the request (or configured on its number) points at a service CallNode identifies as fraud tooling. Nothing was placed or sent. The owner contacts support if it is a mistake. |
| `429` | `rate_limit_exceeded` | Yes | Too many requests on this key (60 a minute by default). Wait the number of seconds in `Retry-After`. Back off further if it repeats. |
| `500` | `internal_error` | Yes | A fault on CallNode's side. Try again after a pause. Report it with the `callId` if there is one. |

## Calls API

Returned by `/api/v1/outbound/calls` and by `POST /api/v1/calls/:callId/transfer`.

### The request is wrong

Fix the request. Do not retry it unchanged. `message` names the field.

| HTTP | `error` | Meaning |
| --- | --- | --- |
| `400` | `invalid_json` | The body is not JSON, or not a JSON object. |
| `400` | `missing_idempotency_key` | `X-Idempotency-Key` is required on `POST /api/v1/outbound/calls`. |
| `400` | `invalid_to_number` | `to` is not E.164 (a plus sign and 7 to 15 digits). |
| `400` | `invalid_from_number` | `from` is not E.164. |
| `400` | `invalid_metadata` | `metadata` is larger than 4 KB of JSON. |
| `400` | `invalid_max_duration` | `maxDurationSecs` must be a whole number from 5 to 7200. |
| `400` | `invalid_request` | A required field is missing or two fields conflict: `sipTrunkId` with a `sip:` `to`, or a transfer without `destination`. |
| `400` | `invalid_agent` | `agent` is not an object, `agent.instructions` is missing or longer than 2000 characters, or `agent.maxCallSecs` is not a whole number from 30 to 3600. |
| `400` | `invalid_realtime` | `realtime` must be an object with a `wss://` URL. |
| `400` | `invalid_turn_taking` | `turnTaking` has a value out of range, an unknown field, or a field of the other mode. |
| `400` | `invalid_acknowledgments` | `acknowledgments` has no phrases or more than ten, a phrase too long or repeated, an unknown field, or a `delayMs` out of range. |
| `400` | `blocked_destination` | A SIP destination, a realtime host, a webhook address or a status webhook address is not public. Private and internal addresses are refused. |
| `400` | `tcpa_override_reason_required` | `tcpaOverride: true` on a call outside calling hours, without `tcpaOverrideReason`. |

### The number, the account or the recipient

Sending the same request again at once does not help. Most of these need the account owner.

| HTTP | `error` | Retry | Meaning and what to do |
| --- | --- | --- | --- |
| `403` | `from_number_not_owned` | No | `from` is not on this account. Use a number the account owns. |
| `403` | `from_number_inactive` | No | The number exists but its status is not `active`. |
| `403` | `caller_id_not_verified` | No | `from` is not verified as a caller ID, so the call was not placed. The owner verifies it once in the dashboard: Numbers, open the number, Caller ID card. Test keys are not held to this. |
| `403` | `account_not_verified` | No | The account has not completed business verification, so outbound calling is off. The owner submits it in the dashboard under Compliance. |
| `403` | `tcpa_window_violation` | No | It is outside 8 AM to 9 PM for the called party. Call later. The alternatives (`tcpaOverride` with a reason, or the Phone Book) are the owner's decision. See [calls.md](calls.md#calling-hours-and-the-phone-book). |
| `403` | `destination_not_enabled` | No | The number is in a destination class that is off on this account (premium rate, high-cost international). The owner asks support to enable the range. From January 12, 2027, also returned for a number outside the US and Canada that has no listed rate: it cannot be called. |
| `422` | `dnc_blocked` | No | The number is on the account's do-not-call list or the platform suppression list. Cannot be overridden. |
| `429` | `redial_cap` | After `retryAt` | The account already tried this number 25 times this week (Monday to Sunday UTC, refused attempts included). `retryAt` in the body is the reset, Monday 00:00 UTC. |

### Funds and capacity

| HTTP | `error` | Retry | Meaning and what to do |
| --- | --- | --- | --- |
| `402` | `insufficient_balance` | No | The wallet is below the $0.10 pre-authorisation floor, or, from January 12, 2027, for a call to a number outside the US and Canada, below the hold plus one minute at the destination's rate (the message gives the amount). A call with a realtime agent needs $0.10 of balance also while included minutes are left. The owner adds funds. |
| `402` | `agent_unfunded` | No | The call asked for the CallNode voice agent and the wallet is below what that call needs to start. `message` gives both amounts. |
| `409` | `concurrency_limit_reached` | Yes | The account has as many calls in progress as the key's cap. `Retry-After: 5`. Try again when a call has ended. |

### SIP destinations and trunks

| HTTP | `error` | Meaning and what to do |
| --- | --- | --- |
| `400` | `invalid_sip_uri` | `to` starts with `sip:` but is not a valid SIP address. |
| `400` | `sip_egress_disabled` | SIP destinations are not enabled for this account. |
| `403` | `trunk_disabled` | The trunk named by `sipTrunkId` is disabled or has no destination configured. |
| `404` | `trunk_not_found` | Unknown `sipTrunkId`. |
| `409` | `trunk_not_registered` | The trunk has no registered endpoint right now. Check that the PBX is registered. |

### Reading, ending and transferring

| HTTP | `error` | Retry | Meaning and what to do |
| --- | --- | --- | --- |
| `404` | `not_found` | No | No call with that id on this account. |
| `400` | `invalid_destination` | No | Transfer: `destination` must be an E.164 number or a `sip:` URI. |
| `400` | `transfer_failed` | No | Transfer: the call could not be transferred. `message` gives the reason. |
| `403` | `transfer_disabled` | No | Transfer: not enabled for this account or this call. |
| `404` | `call_not_found` | No | Transfer: no active call with that id on this account. |
| `409` | `call_already_bridged` | No | Transfer: the call is already connected to another endpoint. |
| `502` | `transfer_unavailable` | Yes | Transfer: the call service could not be reached. Try again. |

### The service

| HTTP | `error` | Retry | Meaning and what to do |
| --- | --- | --- | --- |
| `503` | `service_unavailable` | Yes, with a new key | The call service is temporarily unavailable and the call did not go out. Wait the `Retry-After` seconds (30), then place the call again with a new `X-Idempotency-Key`. The attempt is recorded as a failed call under the old key, and repeating that key returns the failed call. |
| `503` | `agent_unavailable` | Yes | The CallNode voice agent could not be started. Try again, or pass `webhookUrl` and run the conversation yourself. |

## Messages API

Returned by `POST /api/v1/messages`, in addition to the tables for every API.

| HTTP | `error` | Meaning and what to do |
| --- | --- | --- |
| `400` | `invalid_request` | `from` and `to` are required, and a message needs a `body` or `media`. |
| `400` | `invalid_media` | An inline media file is of an unsupported type or too large. `message` says which. |
| `400` | `blocked_destination` | `statusWebhookUrl` is not a public address. The message was not sent. |
| `402` | `insufficient_balance` | The wallet is below the message cost. The body carries `required` and `current`. The owner adds funds. |
| `403` | `from_not_owned` | `from` is not on this account, or messaging is not enabled on it (`messaging.enabled` is `false` on the number). |
| `403` | `recipient_opted_out` | The recipient texted STOP to this number. Cannot be overridden. A START from them lifts it. Do not retry. |
| `403` | `tcpa_window_violation` | Outside 8 AM to 9 PM for the recipient. Send later. `tcpaOverride` is the owner's decision. |
| `403` | `tollfree_not_verified` | The toll-free `from` number has not passed toll-free verification. The body carries `tfvStatus`. The owner follows it in the dashboard. |
| `403` | `campaign_not_registered` | The local `from` number is not on an approved 10DLC campaign. `message` says where the registration stands. Cannot be overridden. |
| `403` | `campaign_past_due` | The monthly fee of the number's texting campaign is overdue. Sending is paused until the owner adds funds. |
| `404` | `not_found` | `GET`: no message with that id for this key. |
| `502` | `media_store_failed` | The inline media could not be stored. Nothing was sent. Try again. |
| `502` | `carrier_error` | The message was refused when it was submitted. `message` carries the reason. |

Accounts on the wholesale product can also receive `mms_not_available`, `wholesale_not_active`, `destination_not_available` and `no_contract_rate`. See the source page.

## Numbers API

Returned by `/api/v1/numbers`, in addition to the tables for every API.

| HTTP | `error` | Meaning and what to do |
| --- | --- | --- |
| `400` | `validation_error` | A malformed number, a bad webhook URL or auth block, a private webhook address, a missing `areaCode` and so on. `message` says exactly what to fix. A request for Premium Voice where it is not offered is reported here, with `premium_not_available` in the message. |
| `402` | `insufficient_balance` | The wallet cannot cover the purchase. The body carries `required`, `current` and `needed`. Nothing was ordered. |
| `403` | `number_limit_reached` | Purchase: the account has not completed business verification and already holds the 5 numbers it may have. The body carries `limit` and `current`. Nothing was ordered or billed. |
| `403` | `number_daily_limit_reached` | Purchase: the account added 10 new numbers in 24 hours. The body carries `limit`, `current`, `nextAt` and `retryAfterSeconds`. Try again after `nextAt`. |
| `403` | `phone_system_access_required` | Purchase or update with a new `voice.sipUri`: the account does not have phone-system access yet. The owner asks for it on the Compliance page of the dashboard. Nothing was ordered, billed or changed. |
| `404` | `not_found` | No number with that id, or that E.164 number, on this account. |
| `409` | `number_unavailable` | Already owned by another account, or reserved. Search again and pick another. |
| `409` | `number_suspended` | Release: CallNode has suspended this number, so it cannot be released. The owner contacts support. |
| `502` | `search_failed` | The search failed. Nothing was billed. Try again. |
| `502` | `provider_error` | The order or the activation could not be completed. Nothing was billed. Try again or pick another number. |

## Failure codes

A call that was accepted (`202`) and then did not complete ends with `status: "failed"` and a `failureCode`. The same code is in the `call.failed` status event.

| `failureCode` | Meaning | What to do |
| --- | --- | --- |
| `no_answer` | It rang for 45 seconds or more without being picked up. | Try later, within the weekly redial cap. |
| `busy` | The called party was busy. | Try later. |
| `carrier_rejected` | The phone network refused the call. | Check the number. Do not loop on it. |
| `invalid_number` | The number does not exist or is not in service. | Stop calling it. |
| `cancelled` | The call was ended with `DELETE` before it was answered. | Nothing. |
| `max_duration_exceeded` | The call reached `maxDurationSecs` and was hung up. | Raise the limit if calls need longer. |
| `httapi_unreachable` | A fault on CallNode's side during the call. The pre-authorisation hold is released and no charge is recorded. | Place the call again. |
| `reconciler_timeout` | The call was stuck without a final state and was closed as failed by a background check. | Place the call again. |
| `internal_error` | A fault on CallNode's side. | Place the call again. Report it if it repeats. |

Calls to a SIP destination can also end with:

| `failureCode` | Meaning |
| --- | --- |
| `invalid_destination` | The endpoint reported that the user or route does not exist, or that the address format is invalid. |
| `endpoint_unreachable` | The endpoint did not respond, or reported that it is out of service or temporarily unavailable. |
| `endpoint_rejected` | The endpoint refused the call, or the call failed for any other reason. With `"srtp": true`, an endpoint that cannot do SRTP ends here. |

For these, the `call.failed` event also carries the endpoint's raw cause as `sipCause`.

Two notes for code:

- Treat a `failureCode` that is not in these tables as a plain failed call. New codes can appear.
- A call ended with `DELETE` has the status `canceled`, spelled with one L. The failure code in the table above is spelled `cancelled`, with two. To detect a call that was ended on request, compare `status` with `canceled`.

## Messages that fail after being accepted

A message that was accepted (`202`) and then fails does not produce an HTTP error. Its `status` becomes `failed`, and `errorCode` (with `errorMessage` on the record) holds the carrier's code. The `message.failed` event carries the same `errorCode`.

The two codes that test mode produces on purpose:

| `errorCode` | Meaning |
| --- | --- |
| `4720` | An invalid destination: a number that does not exist, or one that cannot receive texts, such as a landline. |
| `4406` | A valid North American number that is not assigned to a carrier yet, so the message cannot be delivered. |

## Other APIs

SIP trunks, fax, email and the MCP server keep their error tables on their own pages: https://callnode.io/docs/sip-trunking, https://callnode.io/docs/fax, https://callnode.io/docs/email and https://callnode.io/docs/mcp.
