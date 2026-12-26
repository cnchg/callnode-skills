---
name: callnode
description: Builds integrations on the CallNode telephony API (phone numbers, voice calls driven by a conversational webhook or a realtime WebSocket, SMS and MMS, status webhooks, SIP). Use when the user mentions CallNode, api.callnode.io or a cn_live_ or cn_test_ key, or wants to use the CallNode phone number API to buy or configure a number, place a call, send SMS or MMS, answer a voice webhook, do request signing (HMAC, X-Signature, X-Timestamp), verify a status webhook, run a realtime WebSocket voice agent, connect a SIP trunk, or debug errors such as invalid_signature, clock_skew or tcpa_window_violation.
---

# CallNode API

CallNode is a telephony platform with an HTTP API: phone numbers, voice calls that your code drives through a conversational webhook or a realtime WebSocket, SMS and MMS, SIP trunking and a hosted MCP server. There is no SDK to install. Every request is plain HTTPS with three signed headers.

This skill holds the signing recipe, the contracts and the rules that most often break a first integration. The public docs at https://callnode.io/docs are the source. Each reference file names the page it comes from. When a detail is not in this skill, read that page (add `.md` to a docs URL for plain Markdown, for example https://callnode.io/docs/messaging.md) instead of guessing.

## When to use this skill

- Writing or reviewing code that calls `https://api.callnode.io`.
- Signing requests, or debugging `invalid_signature` and `clock_skew`.
- Building the endpoint that answers a call turn by turn (the conversational webhook), or a realtime WebSocket server.
- Receiving and verifying status webhooks for calls and messages.
- Searching, buying and configuring phone numbers from code.

## Mental model

**One host.** Every endpoint is under `https://api.callnode.io/api/v1/`.

**Two credentials.** An API key (`cn_live_...` or `cn_test_...`) and an API secret. The secret is shown once, when the key is created or rotated. It is never sent. It only signs.

**Three headers on every request.**

| Header | Value |
| --- | --- |
| `X-Api-Key` | The API key. |
| `X-Timestamp` | Unix time in seconds, as a string. Accepted within 300 seconds of the server clock. |
| `X-Signature` | Lowercase hex `HMAC-SHA256(secret, X-Timestamp + "\n" + body)`. |

`body` is the exact bytes that go on the wire. A request without a body (GET, DELETE) signs the timestamp and the newline, nothing more. The method, the path and the query string are not part of the signed string. A request with a body also sends `Content-Type: application/json`. `POST /api/v1/outbound/calls` also requires `X-Idempotency-Key` (a UUID).

**Test keys and live keys.** With a `cn_test_` key an outbound call or message is simulated: the API answers as it would live, the validation checks run, nothing is charged, and signed status webhooks arrive on a short schedule. With a `cn_live_` key a phone rings, a text is delivered and the wallet is billed. Test mode covers outbound calls and outbound messages only. Buying or releasing a number is real with either kind of key.

**Three ways to run the conversation on a call.**

1. Conversational webhook: CallNode POSTs each turn to your URL and you answer with text or an audio URL. Works with anything that can answer an HTTP request.
2. Realtime WebSocket: CallNode opens one socket to your server per call. For code, when latency matters.
3. The CallNode voice agent: pass `agent.instructions` on the call and run no endpoint at all.

**Two kinds of webhook. Do not confuse them.**

| | Conversational webhook | Status webhook |
| --- | --- | --- |
| Purpose | Runs the call: one request per turn, your JSON answer is spoken | Tells you what happened: `call.answered`, `call.completed`, `call.failed`, `message.delivered`, `message.failed` |
| Set with | `webhookUrl` on the call, or `voice.webhookUrl` on the number | `statusWebhookUrl` on the call or the message |
| Proof it is CallNode | The auth you configured in `webhookAuth` (basic, bearer or a custom header). No signature. | `X-Signature`, made with your API secret |
| Your answer | A JSON reply, within a few seconds | Any 2xx |

## Do this first

Settle these before writing code. Ask the user when the project does not already answer them.

1. **Language and HTTP client.** Use what the project uses. `scripts/` has dependency-free helpers for Node.js and Python to copy or port.
2. **Where the secret lives.** Read `CALLNODE_API_KEY` and `CALLNODE_API_SECRET` from the environment or the project's secret store. Never hard-code them, commit them, log them, print them, or put the secret in a URL, a command-line argument or browser code. Signing happens on a server.
3. **Start with a test key.** Build with `cn_test_` until requests, error handling and webhook handlers work. Switch to `cn_live_` only when the user asks. A live call rings a real phone and a live text reaches a real person: confirm the destination number with the user before sending either. Never buy or release a number without the user's explicit go-ahead: that is real with any key.
4. **Exact bytes.** Serialise the JSON body once, sign that string, send that string. On the receiving side, keep the raw body of a status webhook before any JSON parser touches it.
5. **Public addresses.** Webhook, status webhook and realtime addresses must be reachable from the internet. `localhost`, private and internal addresses are refused. For local development the user needs a public tunnel or a deployed endpoint.
6. **Conversation mode.** Webhook, realtime WebSocket or the built-in voice agent (see above).
7. **Clock.** The machine that signs needs a correct clock. On `401 clock_skew`, read the `X-Server-Time` response header and sign again with it.

## Recipes

### Sign a request

```javascript
const crypto = require('crypto');

// body: the exact JSON string you will send, or '' for GET and DELETE
function callnodeHeaders(body) {
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = crypto.createHmac('sha256', process.env.CALLNODE_API_SECRET)
    .update(ts + '\n' + body)
    .digest('hex');
  return { 'X-Api-Key': process.env.CALLNODE_API_KEY, 'X-Timestamp': ts, 'X-Signature': sig };
}
```

Complete helpers: `scripts/sign-request.js` and `scripts/sign_request.py`. Run either one to print a signed curl command without sending anything:

```bash
node scripts/sign-request.js GET 'https://api.callnode.io/api/v1/numbers?status=active'
```

Details, a worked example to check an implementation against, and the common mistakes: [references/authentication.md](references/authentication.md).

### Place a call with a webhook agent

`POST /api/v1/outbound/calls`, with the three headers, `Content-Type: application/json` and a fresh `X-Idempotency-Key`.

```json
{
  "to": "+12025550123",
  "from": "+12025550145",
  "webhookUrl": "https://agent.example.com/voice",
  "webhookAuth": { "type": "bearer", "value": "token-your-endpoint-checks" },
  "statusWebhookUrl": "https://agent.example.com/callnode/status",
  "metadata": { "orderId": "A-1001" }
}
```

The answer is `202` with `callId`, `status` and `createdAt`. Then:

- `from` must be an active number on the account. For a live call to a phone number it must also be verified as a caller ID, or the answer is `403 caller_id_not_verified`.
- Without `webhookUrl`, the webhook stored on the `from` number runs the call.
- `metadata` (4 KB at most) comes back on status webhooks, on the call record and on every conversational webhook request of the call.
- Follow the call with the status webhook or `GET /api/v1/outbound/calls/:callId`. End it with `DELETE` on the same path.
- With a test key nothing is dialled and the conversational webhook is never called. Only the status webhooks fire.

Fields, call states, cancel, transfer, turn-taking and SIP destinations: [references/calls.md](references/calls.md).

### Answer the voice webhook

CallNode POSTs JSON when the call connects (`event.type` is `call_started`) and then once per turn (`user_speech` with `transcript`, or `user_dtmf` with `dtmf`). `transfer_failed` tells you that a transfer you asked for did not go through; its `transcript` says so in words. Answer with a bare JSON object:

```json
{ "replyText": "Thanks for calling. How can I help?" }
```

- `replyText` alone: CallNode speaks it in the voice set on the number (a spoken-reply charge applies). Or return `publicAudioUrl` (MP3 or WAV at a public URL) to play your own audio.
- `"hangup": true` ends the call after the reply has played.
- `"transfer": true` with `"transferDestination": "+12025550167"` hands the caller on after the reply.
- Answer within a few seconds: the caller hears nothing while waiting. A failed attempt is tried twice more, one second apart. An HTTP 401 is not tried again.
- Check the credential you set in `webhookAuth` on every request. These requests carry no `X-Signature`.

Full request and answer contract, keypad input, text-only markers, audio rules and the request log: [references/conversational-webhook.md](references/conversational-webhook.md).

### Send a text

`POST /api/v1/messages`, signed the same way. Send `X-Idempotency-Key` so a retry cannot send twice.

```json
{
  "to": "+12025550123",
  "from": "+12025550145",
  "body": "Your table is ready.",
  "statusWebhookUrl": "https://agent.example.com/callnode/status"
}
```

The answer is `202` with `id`, `status` (`sent`), `cost` and `segments`. Add `media` (public URLs or base64 data URLs) to make it an MMS. The `from` number must be enabled for messaging and registered for texting, or the send is refused. Gates, statuses and media rules: [references/messaging.md](references/messaging.md).

### Buy and configure a number

1. `GET /api/v1/numbers/available?type=local&areaCode=202` returns candidates and a `pricing` block with `totalDueNow`.
2. `POST /api/v1/numbers` with `phoneNumber` and, optionally, `voice` and `messaging` webhook settings. It answers `201` and bills the wallet. Show the user the price and get a yes first.
3. `PATCH /api/v1/numbers/:id` changes the webhooks later. `:id` is the record id or the URL-encoded number (`%2B12025550145`).

```json
{
  "phoneNumber": "+12025550145",
  "voice": {
    "webhookUrl": "https://agent.example.com/voice",
    "webhookAuth": { "type": "bearer", "value": "token-your-endpoint-checks" }
  },
  "messaging": { "webhookUrl": "https://agent.example.com/sms", "enabled": true }
}
```

Search options, purchase limits, release and restore: [references/numbers.md](references/numbers.md).

### Verify a status webhook

```javascript
const { verifyWebhook } = require('./scripts/verify-webhook');

const result = verifyWebhook({
  secret: process.env.CALLNODE_API_SECRET,
  timestamp: req.headers['x-timestamp'],
  signature: req.headers['x-signature'],
  rawBody // Buffer or string, exactly as received
});
if (!result.ok) return res.status(401).end();
```

The signature is the request recipe in reverse: `HMAC-SHA256(secret, X-Timestamp + "\n" + rawBody)`, compared in constant time. Deduplicate on `callId` plus `event`: call events are delivered at least once. Python: `scripts/verify_webhook.py`. Events, retries and the unsigned case: [references/status-webhooks.md](references/status-webhooks.md).

## Rules that trip integrations

- **Calling hours.** A call or text to a phone number outside 8 AM to 9 PM at the recipient's local time is refused with `403 tcpa_window_violation`. For a transactional or existing-relationship contact, a call may pass `tcpaOverride: true` with a `tcpaOverrideReason` (without the reason: `400 tcpa_override_reason_required`), and a message may pass `tcpaOverride: true`. Do not set the override by default. It is the user's legal call, so ask.
- **Opt-outs and do-not-call.** A recipient who texted STOP gets `403 recipient_opted_out`. A number on a do-not-call list gets `422 dnc_blocked`. Neither can be overridden. Do not retry them.
- **Texting needs registration.** A local `from` number must be on an approved 10DLC campaign (`403 campaign_not_registered`). A toll-free one must be verified (`403 tollfree_not_verified`). A new number can take calls at once, but poll `messaging.ready` before sending texts from it.
- **Public addresses only.** A private or loopback `webhookUrl`, `statusWebhookUrl` or realtime host is refused with `400 blocked_destination` (`400 validation_error` on the numbers API). The same rule applies to `publicAudioUrl` in a webhook answer.
- **Idempotency keys.** Required on `POST /api/v1/outbound/calls` (`400 missing_idempotency_key`). A repeat within 5 minutes answers `200` with `idempotencyReplay: true` instead of dialling again. Use a new UUID for every new call or message. Reuse a key only to repeat the same request after a timeout.
- **A `202` is not a connected call.** Read `status` in the answer, then follow the status webhook or poll. A call that does not connect ends as `failed` with a `failureCode`.
- **Rate limits and concurrency.** 60 requests a minute per key by default: `429 rate_limit_exceeded` with `Retry-After`. Outbound calls in progress are capped (default 10, counted across the account): `409 concurrency_limit_reached` with `Retry-After: 5`. One number can be tried 25 times a week: `429 redial_cap` with `retryAt`.
- **Blocked destination classes.** Premium-rate and high-cost ranges are off by default: `403 destination_not_enabled`.
- **Unverified accounts.** Outbound calling needs business verification (`403 account_not_verified`), and an unverified account can hold 5 numbers (`403 number_limit_reached`).
- **Spelling.** A call ended with `DELETE` has the status `canceled`, with one L. The failure code listed for the same case is `cancelled`, with two. To detect it, compare `status`.

### What is retryable

| Answer | What to do |
| --- | --- |
| `401 clock_skew` | Sign again using the `X-Server-Time` header, send again. |
| `409 concurrency_limit_reached` | Wait for a call to end (`Retry-After: 5`), then try again. |
| `429 rate_limit_exceeded` | Wait the `Retry-After` seconds. Back off exponentially on repeats. |
| `429 redial_cap` | Not before `retryAt`. |
| `500 internal_error`, `502 transfer_unavailable`, `503 service_unavailable`, `503 agent_unavailable` | Try again with backoff. Honour `Retry-After`. |
| No answer at all (timeout, dropped connection) | Send the same request again with the same `X-Idempotency-Key`. |
| Any other `4xx` | Do not retry. Fix the request, the account state or the number named in `message`. |

On the calls API every error body carries `retryable`. The messages and numbers APIs may leave it out. Every code with what to do: [references/errors.md](references/errors.md).

## Reference files

Load only the file the task needs.

| File | Read it when |
| --- | --- |
| [references/authentication.md](references/authentication.md) | Signing requests, a worked example, idempotency, key rotation, signature errors |
| [references/calls.md](references/calls.md) | Placing, reading, listing, cancelling or transferring calls |
| [references/conversational-webhook.md](references/conversational-webhook.md) | Building the endpoint that answers call turns |
| [references/status-webhooks.md](references/status-webhooks.md) | Receiving and verifying call and message events |
| [references/messaging.md](references/messaging.md) | Sending SMS and MMS, delivery states, compliance gates |
| [references/numbers.md](references/numbers.md) | Searching, buying, configuring and releasing numbers |
| [references/realtime.md](references/realtime.md) | Driving a call over a WebSocket |
| [references/errors.md](references/errors.md) | An error code or a failed call needs explaining |
| [references/test-mode.md](references/test-mode.md) | Building and testing without real calls, texts or charges |

## Scripts

| Script | Use |
| --- | --- |
| `scripts/sign-request.js`, `scripts/sign_request.py` | `signRequest` / `sign_request` build the signed headers. Run as a command, each prints a curl command with the secret read from `CALLNODE_API_SECRET` and never shown. |
| `scripts/verify-webhook.js`, `scripts/verify_webhook.py` | `verifyWebhook` / `verify_webhook` check a status webhook in constant time. Run as a command, each checks a captured delivery. |

All four use only the standard library. Copy them into the project or port them to its language.

## Other surfaces

Not covered in depth here. Read the page before working on one.

- SIP trunking (calls to and from your own SIP endpoint, saved trunks, `sip:` destinations): https://callnode.io/docs/sip-trunking
- MCP server for AI assistants, at `https://mcp.callnode.io/mcp`: https://callnode.io/docs/mcp
- Call records for inbound and outbound calls (`GET /api/v1/calls`): https://callnode.io/docs/call-records
- Fax and email APIs, signed the same way: https://callnode.io/docs/fax and https://callnode.io/docs/email
- The OpenAPI file: https://callnode.io/downloads/callnode-openapi.yaml
- The index of every docs page: https://callnode.io/llms.txt
