# Conversational webhook

Source: https://callnode.io/docs/outbound-calls/conversational-webhook

## Contents

- [What it is](#what-it-is)
- [Authenticate the request](#authenticate-the-request)
- [Requests CallNode sends](#requests-callnode-sends)
- [Fields on every request](#fields-on-every-request)
- [Your answer](#your-answer)
- [Text-only replies](#text-only-replies)
- [Ending and transferring](#ending-and-transferring)
- [Keypad input](#keypad-input)
- [Timeouts and retries](#timeouts-and-retries)
- [A minimal handler](#a-minimal-handler)
- [Request log](#request-log)
- [Mistakes to avoid](#mistakes-to-avoid)

## What it is

The conversational webhook is the URL where your agent runs during a call. CallNode sends an HTTP POST with a JSON body once when the call connects, then once per turn: for every finished utterance of the caller and for every completed keypad entry. Your JSON answer says what the caller hears next.

Where the URL comes from:

| Call | URL used |
| --- | --- |
| A call you place | `webhookUrl` on `POST /api/v1/outbound/calls`, or else the webhook stored on the `from` number |
| A call to one of your numbers | `voice.webhookUrl` on the number (see [numbers.md](numbers.md)) |

The request and answer shapes are the same for both directions. Any server that accepts a JSON POST and answers with a JSON object within a few seconds will do. For code where latency matters, see [realtime.md](realtime.md).

With a `cn_test_` key nothing is dialled, so this webhook is never called. To hear the agent, place a live call to a phone the user owns.

## Authenticate the request

These requests are not signed. There is no `X-Signature` on them. The only proof that a request comes from CallNode is the credential you configured, so configure one and check it on every request.

Set it in `webhookAuth` on the call, or in `voice.webhookAuth` on the number:

| `type` | Fields | What CallNode sends |
| --- | --- | --- |
| `none` | | No auth header. |
| `basic` | `value` is `user:pass` | `Authorization: Basic <base64>` |
| `bearer` | `value` is the token | `Authorization: Bearer <token>` |
| `header` | `headerName` and `value` | `<headerName>: <value>` |

Use a long random value and compare it in constant time. Answer `401` when it is wrong. A `401` is not tried again.

## Requests CallNode sends

### call_started

Sent once, when the called party answers (a call you placed) or when the caller connects (a call to your number). Answer with the greeting.

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "event": { "type": "call_started" },
  "question": "The person you called has just answered the phone. Greet them, say who you are and why you are calling.",
  "overrideConfig": { "sessionId": "call:cn-ob-11111111-2222-4333-8444-555555555555" },
  "meta": {
    "from": "+12025550145",
    "to": "+12025550123",
    "callId": "cn-ob-11111111-2222-4333-8444-555555555555"
  },
  "metadata": { "leadId": "lead_123" }
}
```

### user_speech

Sent each time an utterance of the caller is final. `transcript` holds the text. `conversationHistory` holds the turns so far, so a stateless endpoint still has the context.

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "event": { "type": "user_speech" },
  "transcript": "I'd like to book a demo for next Wednesday at 10 AM.",
  "question": "I'd like to book a demo for next Wednesday at 10 AM.",
  "overrideConfig": { "sessionId": "call:cn-ob-11111111-2222-4333-8444-555555555555" },
  "conversationHistory": [
    { "role": "assistant", "content": "Hi, this is the booking line.", "timestamp": 1780173386556 },
    { "role": "user", "content": "Yes, I'm interested.", "timestamp": 1780173401200 }
  ],
  "meta": {
    "from": "+12025550145",
    "to": "+12025550123",
    "callId": "cn-ob-11111111-2222-4333-8444-555555555555"
  },
  "metadata": { "leadId": "lead_123" }
}
```

### user_dtmf

Sent when the caller has entered digits on the keypad. The digits are in `dtmf`. `transcript` and `question` carry the same string, so an agent that reads only `transcript` handles keypad turns unchanged.

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "event": { "type": "user_dtmf" },
  "dtmf": "1042",
  "transcript": "1042",
  "question": "1042",
  "overrideConfig": { "sessionId": "call:cn-ob-11111111-2222-4333-8444-555555555555" },
  "conversationHistory": [
    { "role": "assistant", "content": "Please enter your 4-digit PIN, followed by pound.", "timestamp": 1780173386556 }
  ],
  "meta": {
    "from": "+12025550145",
    "to": "+12025550123",
    "callId": "cn-ob-11111111-2222-4333-8444-555555555555"
  },
  "metadata": { "leadId": "lead_123" }
}
```

### transfer_failed

Sent once when a transfer your webhook asked for did not go through and your agent has the caller again.

```json
{
  "callId": "cn-ob-11111111-2222-4333-8444-555555555555",
  "event": { "type": "transfer_failed" },
  "failedTransfer": { "to": "+12025550167", "reason": "no_answer" },
  "transcript": "[Nobody picked up where you sent them. The person you called is back on the line with you. Tell them, and offer to take a message or help another way.]",
  "question": "[Nobody picked up where you sent them. The person you called is back on the line with you. Tell them, and offer to take a message or help another way.]",
  "overrideConfig": { "sessionId": "call:cn-ob-11111111-2222-4333-8444-555555555555" },
  "conversationHistory": [
    { "role": "user", "content": "Can I talk to somebody in sales?", "timestamp": 1780173401200 },
    { "role": "assistant", "content": "Connecting you to a specialist now.", "timestamp": 1780173403900 }
  ],
  "meta": {
    "from": "+12025550145",
    "to": "+12025550123",
    "callId": "cn-ob-11111111-2222-4333-8444-555555555555"
  },
  "metadata": { "leadId": "lead_123" }
}
```

- `failedTransfer.reason` is `no_answer`, `busy`, `declined`, `unreachable`, or the check that refused the transfer before anything was dialled (for example `destination_not_allowlisted` or `policy_blocked`).
- `transcript` and `question` say the same in words, in brackets because nobody on the line said it. An agent that reads only the words needs no change.
- Answer it like any other turn: speak, end the call after a closing line, or transfer the caller to somebody else. With nothing to say, answer `{}`: nothing is spoken, and the next thing the caller says arrives as a normal turn.
- When three transfers in a row have failed and the caller has said nothing in between, a transfer in the answer is not placed. Its words are still spoken.
- Not sent when the caller hangs up while the transfer rings, or when the transfer was asked for through `POST /api/v1/calls/:callId/transfer`. A realtime agent gets the `transfer.failed` frame instead (see [realtime.md](realtime.md)).

## Fields on every request

| Field | What it is |
| --- | --- |
| `callId` | The call. Use it to tie requests to a call record and to your own logs. |
| `event.type` | `call_started`, `user_speech`, `user_dtmf` or `transfer_failed`. |
| `meta` | `from`, `to` and `callId` of the call. |
| `question` | The same words as `transcript`, or an instruction to greet on `call_started`. It exists for agent platforms that read a single text input. Your own code can ignore it. |
| `overrideConfig.sessionId` | Always `call:<callId>`. It is CallNode's field, not yours. If your endpoint has a session id of its own, read it from your own parameter. |
| `metadata` | The `metadata` object sent with `POST /api/v1/outbound/calls`, unchanged, on every request of that call. Absent on calls to one of your numbers. |

On `call_started`, `question` is one of two fixed sentences:

- A call to your number: "A caller just connected. Greet them briefly and ask how you can help."
- A call you placed: "The person you called has just answered the phone. Greet them, say who you are and why you are calling." With `?name=Jane%20Smith` on the call's `webhookUrl`, it also says "You are calling Jane Smith." The name is cleaned of symbols and cut to 80 characters.

Two details about the URL:

- Query parameters on the webhook URL are sent with every request, in the order and letter case you wrote them. CallNode adds none. If the endpoint reads its input from the body only, use `metadata` instead.
- A redirect is followed the way a browser follows it. A `301` or `302` turns the POST into a GET and drops the body. A `307` or `308` keeps both. Give CallNode the final address.

## Your answer

Answer `200` with a bare JSON object.

| Field | Type | Meaning |
| --- | --- | --- |
| `publicAudioUrl` | string | The URL of an audio file to play, MP3 or WAV, at a public `http(s)` address (use HTTPS). Required unless `replyText` is returned alone. |
| `localAudioPath` | string | The older name for `publicAudioUrl`. Read only when that field is absent. It must be an `http(s)` URL too. A file path is not accepted. |
| `replyText` | string | The words being spoken. With an audio URL it is kept for the transcript only. Without one, CallNode speaks it (see [Text-only replies](#text-only-replies)). |
| `hangup` | boolean | `true`: play the reply, then end the call. |
| `endCall` | boolean | Another name for `hangup`. |
| `transfer` | boolean | `true` with `transferDestination`: play the reply, then connect the caller to the destination. |
| `transferDestination` | string | An E.164 number or a `sip:user@host[:port][;transport=udp\|tcp]` URI. Required when `transfer` is `true`. |
| `callId` | string | Optional. The call id repeated back, for your own logs. CallNode already knows it. |

An answer needs audio or `replyText`. An answer with neither is unusable, and the turn counts as failed.

Continue the conversation:

```json
{ "replyText": "Got it. Which day works best for you?" }
```

Play your own audio:

```json
{
  "replyText": "Got it. Which day works best for you?",
  "publicAudioUrl": "https://cdn.example.com/audio/reply-456.mp3"
}
```

An audio URL at a loopback, private or internal address is refused and the reply is not played.

## Text-only replies

When the answer has `replyText` and no audio, CallNode renders the text in the voice chosen on the number (on the number's page in the dashboard: Voice for spoken replies) and plays it. Without a chosen voice, the platform voice speaks. Then CallNode listens for the next turn as usual.

- Up to 1000 characters per turn are spoken. Keep replies short: rendering adds a few hundred milliseconds per sentence to your own time.
- A plain string in a field named `reply` or `text` is accepted too.
- An agent that can only return a string ends its text with a marker. `[hangup]` at the end: the rest is spoken, then the call ends. `[transfer: +12025550167]` at the end (or a `sip:` address): the sentence is spoken, then the transfer runs through the usual checks. The marker is never spoken.
- With no `hangup`, no `transfer` and no marker, the call stays open until the caller hangs up or two minutes of silence pass.
- Billing: a call on which at least one reply was rendered is charged per started minute at the spoken-reply rate (`realtimePerMinuteRate` on `GET /api/plans`), once, when the call ends. A call where every reply carried its own audio pays nothing extra.

## Ending and transferring

End the call after a closing line:

```json
{ "replyText": "You're booked for Wednesday at 10 AM. Goodbye!", "hangup": true }
```

Set `hangup` only when the conversation is over: the task is done, the person firmly declined or asked to stop, it is a wrong number, or a goodbye was exchanged. On every other turn leave it out or send `false`.

Transfer after a hand-off line:

```json
{
  "replyText": "Connecting you to a specialist now.",
  "transfer": true,
  "transferDestination": "+12025550167"
}
```

- The transfer runs through the same checks as placing a call. A blocked transfer leaves the caller with your agent. So does one that is busy, declined or not answered: it rings for about 45 seconds at most, then your webhook gets a [`transfer_failed`](#transfer_failed) request with the reason.
- A transfer needs no words. An answer with only `transfer` and `transferDestination` is complete, and the transfer starts at once.
- A `sip:` destination must be a public host. It is checked when the transfer is placed. If it points at a private address or does not resolve, the transfer is not placed and the caller stays with your agent. A SIP redirect (a `3xx` answer) is not followed.
- A SIP transfer leg is billed at the plan's SIP egress rate and has no fallback to the phone network. The endpoint must accept traffic from `198.27.122.194` and `192.95.44.47`.
- A number that delivers its calls straight to a SIP address never runs this webhook. Move such a caller with `POST /api/v1/calls/:callId/transfer` (see [calls.md](calls.md#transfer-a-live-call)).

## Keypad input

- Digits collect into one turn. The turn is sent when the caller presses `#`, has entered 32 digits, or stops for about 2.5 seconds, whichever comes first.
- `#` sends the digits and is not included in them.
- Valid digits are `0-9`, `*` and `A-D`.
- A keypress while your audio is playing stops the audio, so callers can key ahead through a menu they know.
- Keypad input is paused while a transfer is in progress.
- The answer contract is the same as for speech. A menu is a prompt in the greeting, then a branch on `event.type === "user_dtmf"` and the value of `dtmf`.

## Timeouts and retries

- On a call you place, CallNode waits up to 30 seconds for each answer. On a call to one of your numbers it waits that number's `voice.webhookTimeout`, which is set in milliseconds (1000 to 120000, default 30000).
- The caller hears nothing while waiting. Aim to answer within a few seconds.
- If the endpoint fails, times out or answers outside 200 to 299, the request is tried twice more, one second apart. Each attempt gets the full timeout. A `401` is not tried again.
- Because of the retries, the same turn can reach your endpoint more than once. Do not let a repeated request book, charge or send twice.
- On a call you place, `acknowledgments` can fill the wait with a short phrase (see [calls.md](calls.md#acknowledgment-phrases)).

## A minimal handler

Node.js with Express. `myAgent` stands for your own logic.

```javascript
const crypto = require('crypto');
const express = require('express');

const app = express();
app.use(express.json());

// The bearer token you put in webhookAuth when placing the call or configuring the number.
function tokenOk(req) {
  const token = process.env.VOICE_WEBHOOK_TOKEN;
  if (!token) return false; // not configured: refuse everything
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from('Bearer ' + token);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

app.post('/voice', async (req, res) => {
  if (!tokenOk(req)) return res.status(401).end();

  const { callId, event, transcript, dtmf, metadata } = req.body;

  if (event.type === 'call_started') {
    return res.json({ replyText: 'Thanks for calling. How can I help?' });
  }
  if (event.type === 'user_dtmf' && dtmf === '0') {
    return res.json({
      replyText: 'Connecting you now.',
      transfer: true,
      transferDestination: '+12025550167'
    });
  }

  const reply = await myAgent({ callId, text: transcript, metadata });
  return res.json(reply.done
    ? { replyText: reply.text, hangup: true }
    : { replyText: reply.text });
});

app.listen(3000);
```

## Request log

CallNode keeps a log of every request it sent to your webhook during a call, attempt by attempt. It is written when the call ends. Use it to see why a turn failed.

- A call you placed: `GET /api/v1/outbound/calls/:callId` returns `webhookErrors` and `webhookLog`.
- A call to one of your numbers: `GET /api/v1/calls/:callId` returns the same two fields (https://callnode.io/docs/call-records).

```json
{
  "webhookErrors": 1,
  "webhookLog": {
    "requests": 2,
    "failedRequests": 1,
    "attempts": 2,
    "truncated": false,
    "entries": [
      { "at": "2026-12-10T15:04:05.120Z", "event": "call_started", "request": 1, "attempt": 1,
        "result": "http_error", "status": 401, "durationMs": 212,
        "error": "HTTP 401 (not retried)", "responseExcerpt": "{\"error\":\"unauthorized\"}" },
      { "at": "2026-12-10T15:04:19.871Z", "event": "user_speech", "request": 2, "attempt": 1,
        "result": "ok", "status": 200, "durationMs": 1840,
        "error": null, "responseExcerpt": null }
    ]
  }
}
```

In this example the greeting request was answered `401`, so it was not tried again. The request for the next turn succeeded.

| Field | Meaning |
| --- | --- |
| `webhookErrors` | Requests that got no usable answer after every attempt. Lists of calls return it too. |
| `webhookLog` | Returned when one call is fetched. `null` when the call sent no webhook request, and for calls that ended before December 10, 2026. |
| `requests` | Requests sent on the call. One request is one event and can take up to three attempts. |
| `failedRequests` | The same number as `webhookErrors`. |
| `attempts` | Attempts made, over all requests. |
| `truncated` | `true` when `entries` does not hold every attempt. A call keeps its first 200, and entries are removed after 90 days. |
| `entries[].at` | When the attempt was sent (UTC). |
| `entries[].event` | `call_started`, `user_speech` or `user_dtmf`. A `transfer_failed` request is listed as `other`. |
| `entries[].request` | The number of the request on this call, from 1. The attempts of one request share it. |
| `entries[].attempt` | 1, 2 or 3. |
| `entries[].result` | See the next table. |
| `entries[].status` | The HTTP status your endpoint returned, or `null` when no answer arrived. |
| `entries[].durationMs` | From sending the request to the end of your answer. For a timeout, the time waited. |
| `entries[].error` | A short reason when the attempt failed, otherwise `null`. |
| `entries[].responseExcerpt` | The first 300 characters of your answer, for `http_error` and `invalid_response`. Otherwise `null`. |

| `result` | What happened | Fix |
| --- | --- | --- |
| `ok` | The answer was usable and the reply went to the call. | |
| `http_error` | The endpoint answered outside 200 to 299. | Read `status` and `responseExcerpt`. |
| `timeout` | No complete answer arrived in time. | Answer faster. For calls to a number, `voice.webhookTimeout` can be raised. |
| `connection_failed` | The host name did not resolve, the connection was refused or reset, or the TLS handshake failed. | Check DNS, the certificate and the firewall. |
| `invalid_response` | A 2xx answer that could not be used: an empty body, a body that is not JSON, an audio address that is not `http(s)`, or neither audio nor `replyText` (an answer that is only a transfer is fine). | Return a bare JSON object with `replyText` or `publicAudioUrl`. |
| `address_refused` | The webhook address, or the audio address in the answer, is not a public `http(s)` address. Not tried again. | Use a public address. |
| `reply_not_played` | The answer was usable, but its audio could not be fetched or prepared, or the call ended first. | Check that the audio URL is reachable and is MP3 or WAV. |

The log never holds the webhook address, the request headers or the request body. Calls run by a realtime WebSocket or by the CallNode voice agent send no webhook request, so they have no log.

## Mistakes to avoid

1. Wrapping the answer. Return a bare JSON object, not Markdown code fences and not an envelope key such as `output`.
2. Looking for an `X-Signature`. There is none on these requests. Check the `webhookAuth` credential.
3. Returning a file path or a private address as the audio URL.
4. Slow answers. The caller hears silence. Keep the greeting short and fast: the first turn is the wait a caller notices most.
5. Treating `overrideConfig.sessionId` or `question` as your own fields.
6. Expecting this webhook to fire with a test key.
7. Setting `hangup: true` to leave a hard moment in the conversation. It ends the call for good.
