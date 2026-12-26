# Realtime WebSocket mode

Source: https://callnode.io/docs/realtime

## Contents

- [When to use it](#when-to-use-it)
- [Turn it on](#turn-it-on)
- [The connection](#the-connection)
- [Frames CallNode sends](#frames-callnode-sends)
- [Frames you send](#frames-you-send)
- [Speaking with say](#speaking-with-say)
- [Audio formats](#audio-formats)
- [Behaviour and limits](#behaviour-and-limits)
- [Billing](#billing)
- [A minimal server](#a-minimal-server)
- [Mistakes to avoid](#mistakes-to-avoid)

## When to use it

The conversational webhook asks your endpoint for a reply once per turn. It works with anything that can answer an HTTP request and it is the default.

Realtime mode is for code. CallNode opens one WebSocket to your server when the call starts and keeps it open until the call ends. You receive transcripts while the caller speaks, the settled utterance as a `turn`, keypad digits and, if you ask for it, the caller's audio. You send text or audio back at any moment, ask for a transfer, or hang up.

- No HTTP round trip per turn and no audio files to host. A reply starts playing as soon as its first frame arrives.
- Your server must be reachable from the internet over TLS (`wss://`) and hold one socket per live call.
- CallNode opens the socket. Your side is a WebSocket server, not a client.
- Speech recognition is done by CallNode in both modes.

## Turn it on

| Where | How |
| --- | --- |
| On a number (calls to it then use the socket) | `PATCH /api/v1/numbers/:id` with `{ "voice": { "realtime": { "url": "wss://agent.example.com/rt", "auth": { "type": "bearer", "value": "token-your-server-checks" } } } }`. `"realtime": null` turns it off. |
| When buying a number | The same `voice.realtime` block on `POST /api/v1/numbers`. |
| On one outbound call | `"realtime": { "url": "wss://...", "auth": { ... } }` on `POST /api/v1/outbound/calls`. It overrides the setting of the `from` number for that call. |

- `auth` has the same shapes as webhook auth: `bearer` (sent as `Authorization: Bearer`), `basic` (`user:password`) or `header` (a header name and a value). The value is write-only. Reads show `valueSet: true`.
- The URL must be `wss://` on a public hostname or IP. Private and internal addresses are refused. The host is checked when it is saved or the call is placed, and again each time a socket is opened. A host that points at a private address at that moment gets no socket, and the call takes the fallback path.
- On a call, a bad `realtime` object answers `400 invalid_realtime` and a refused host answers `400 blocked_destination`. On the numbers API both are reported as `400 validation_error`.
- Keep a webhook configured as well. It is the fallback when the socket cannot be opened or is lost.

## The connection

CallNode connects once per call with these request headers:

| Header | Value |
| --- | --- |
| `X-CallNode-Call-Id` | The call id, the same one the API and the call records use. |
| `User-Agent` | `CallNode-Realtime/1` |
| Your auth header | As configured in `auth`. |

- Accept the upgrade within 15 seconds, or the call falls back.
- Check the auth header on every connection. These connections carry no signature, so it is the only proof that one comes from CallNode.
- Every frame, in both directions, is a JSON text message with a `type` field. Binary frames are not used.
- Ignore frame types and fields you do not know. New ones can be added.
- A frame type CallNode does not know gets an `error` frame back and is otherwise ignored.

## Frames CallNode sends

| `type` | Fields | When |
| --- | --- | --- |
| `session.start` | `callId`, `direction`, `from`, `to`, `number`, `metadata`, `audioIn { encoding, sampleRate, channels, optIn }`, `audioOut { accepts, rawEncoding, defaultSampleRate }`, `say { enabled, maxChars, maxQueued }`, `at` | The first frame. The call is already answered. `number` is the CallNode number whose voice settings apply. |
| `transcript.partial` | `text`, `at` | Interim text while the caller speaks, at most every 150 ms. Replaced by the next partial or final. |
| `transcript.final` | `text`, `speechFinal`, `at` | A final fragment. `speechFinal` marks the recogniser's guess that the utterance ended. |
| `turn` | `text`, `at` | The settled utterance, joined from finals after the same wait the webhook mode uses. Most servers act on this frame only. On outbound calls the wait is set per call with `turnTaking` (see [calls.md](calls.md#turn-taking)). |
| `audio.in` | `audioData` (base64) | Caller audio, only after you opt in with `session.options`. |
| `dtmf` | `digit`, `at` | One keypad digit (`0-9`, `*`, `#`, `A-D`). There is no buffering and no terminator in this mode. |
| `say.started` | `id`, `durationMs`, `at`, and for streamed speech `streamed`, `estimated` | A `say` is on its way to the caller. For streamed speech `durationMs` is an estimate. |
| `say.done` | `id`, `durationMs`, `at` | The speech of a streamed `say` is complete. `durationMs` is the real length. Use this frame, not the estimate, to know the caller heard the whole sentence. |
| `playback.started` | `at`, `queued` | Your first audio of the call was queued. It starts within about half a second. |
| `playback.interrupted` | `text`, `at` | The caller spoke or pressed a key while your audio was playing or queued. CallNode stopped it and dropped the rest of the queue. |
| `transfer.pending` | `to`, `at` | Your transfer was accepted for dialling. The transfer checks still run. Until the transfer is decided, what the caller says is not sent to you as a `turn`. Keep the socket open: the caller may come back to you. |
| `transfer.failed` | `to`, `reason`, `at` | Your transfer did not go through and you have the caller again. `reason` is `no_answer`, `busy`, `declined`, `unreachable`, or the check that refused it before anything was dialled (such as `destination_not_allowlisted`, `policy_blocked` or `private_address`). Audio and `say` frames you sent while the transfer was pending are dropped, so tell the caller what happens next. |
| `error` | `code`, `message`, `id` | Something you sent was invalid or failed. `id` names the `say` it refers to. Codes: `unknown_frame`, `unsupported_audio`, `invalid_transfer_destination`, `invalid_text`, `text_too_long`, `say_queue_full`, `tts_failed`. |
| `pong` | `at` | The answer to your `ping`. |
| `session.end` | `reason`, `durationSecs`, `sayChars`, `sayCount`, `at` | The last frame. The socket closes right after. |

## Frames you send

| `type` | Fields | Effect |
| --- | --- | --- |
| `session.options` | `audioIn` (boolean) | Opt in to `audio.in` frames. Off by default. Transcripts arrive either way. |
| `say` | `text` (1000 characters at most), `id` (optional) | Speak text to the caller in the voice set on the number. |
| `audio.out` | `data { audioDataType, sampleRate, audioData }`, `id` (optional) | Play your own audio. `audioDataType` is `raw`, `wav`, `mp3` or `ogg`. `audioData` is base64, up to 2 MB per frame. |
| `clear` | | Stop playback and drop everything queued, queued `say` frames included. Use it to interrupt yourself. Caller interruptions are handled for you. |
| `transfer` | `to` (E.164 or a `sip:` URI) | Hand the caller to a phone number or a SIP endpoint. Same checks and billing as a webhook transfer. You receive `transfer.pending`. If the transfer is refused or not answered (it rings for about 45 seconds at most) you receive `transfer.failed` and have the caller again. If the other side answers, the socket stays open and `session.end` follows when the call ends. |
| `hangup` | `drainMs` (optional, default 1500) | End the call once queued `say` frames have played, plus `drainMs` for any `audio.out` still playing. |
| `metadata` | `data` (object) | Merge into the call's metadata, which appears in call records and status webhooks. |
| `ping` | | Answered with `pong`. A standard WebSocket ping works too. |

A goodbye is a `say` followed by a `hangup`: the call ends after the sentence has played.

## Speaking with say

A `say` frame is rendered by CallNode in the voice chosen on the number and played to the caller. Without a chosen voice the platform default speaks.

- Up to 1000 characters per frame, and up to 8 frames queued per call. Past that: `error` with `text_too_long` or `say_queue_full`.
- Frames play in the order sent and never overlap.
- Speech is streamed. The caller hears the first words a few hundred milliseconds after the frame arrives. Send the first sentence as soon as you have it, not a whole paragraph at the end.
- A caller interruption, your own `clear` or a `transfer` drops queued `say` frames as well as the audio playing.
- `say` and `audio.out` can be mixed.
- The voice: `voice.realtime.voice` on the number, with an id from `GET /api/v1/numbers/voices`. The tier: `voice.realtime.tier`, `"standard"` or `"premium"`. Premium ids come from `GET /api/v1/numbers/voices?tier=premium`. Asking for Premium where it is not offered on the account answers `400 validation_error` with `premium_not_available` in the message. Switching tier resets the voice to that tier's default.

## Audio formats

| Direction | Format |
| --- | --- |
| To you (`audio.in`) | 16-bit signed PCM, little-endian, 16 kHz, mono, base64 in JSON, one frame per about 20 ms. |
| From you (`audio.out`) | `raw`: 16-bit PCM with `sampleRate` stated, 8000 or 16000. Or a complete `wav`, `mp3` or `ogg` file. |

- Each `audio.out` frame is one playback unit. Send a sentence or a whole reply per frame, not 20 ms slices, and keep each frame under 2 MB.
- 8 kHz mono WAV or raw audio plays as it is. Anything else is converted first.
- If your socket falls more than 256 kB behind on `audio.in`, frames are dropped, not queued. A slow reader loses audio, never the call.
- If you only need text in and speech out, ignore `audio.in` and use `say`.

## Behaviour and limits

- **Interruptions.** A final transcript or a keypress while your audio is playing or queued stops it and sends `playback.interrupted`. What the caller said still arrives as transcripts and a `turn`.
- **Fallback.** If the connection fails or is refused, or the socket closes before the call ends, the number's webhook takes over from the greeting. With no webhook the caller hears a busy tone and the call ends with the reason `realtime_unavailable` or `realtime_lost`.
- **Transfers** pass the same checks as webhook transfers and are billed the same way. A `sip:` destination is billed as SIP egress. A transfer that is refused, busy, declined or not answered brings the caller back to you with `transfer.failed`. When the transferred party hangs up, the call ends.
- **One socket per call**, opened by CallNode. There is no shared control socket. Use the HTTP API for anything outside a live call.
- **Where it works.** Inbound calls, outbound calls and Web Voice. Not on calls a number delivers straight to a SIP address.
- **Acknowledgment phrases** do not apply. Your server decides when to speak: send a `say` as soon as the `turn` arrives.
- **Test keys.** A test call dials nothing, so no socket is opened.

## Billing

The call itself is billed as usual. Realtime mode adds a charge per started minute of socket time, taken from the wallet and never from included minutes. The rate is `realtimePerMinuteRate` on `GET /api/plans`, and it covers the speech rendered for `say` frames: there is no charge per character. A call your realtime agent takes, incoming or outgoing, needs a balance of at least $0.10, also while included minutes are left. A call that fell back to the webhook before the socket connected pays nothing extra. When the other side answers a transfer, this time stops counting although the socket stays open; it counts again only if your agent gets the caller back. While the transfer rings, it still counts. With Premium Voice chosen on the number, the rate is `realtimePremiumPerMinuteRate`, applied only when every `say` on the call was rendered by the Premium voice set.

## A minimal server

Node.js with the `ws` package. `myAgent` stands for your own logic. Put TLS in front of it: the URL given to CallNode must be `wss://`.

```javascript
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

function tokenOk(req) {
  const token = process.env.REALTIME_TOKEN;
  if (!token) return false; // not configured: refuse everything
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from('Bearer ' + token);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

const wss = new WebSocketServer({ port: 8765 });

wss.on('connection', (ws, req) => {
  if (!tokenOk(req)) return ws.close();

  const callId = req.headers['x-callnode-call-id'];
  const send = (frame) => ws.send(JSON.stringify(frame));

  ws.on('message', async (raw) => {
    const frame = JSON.parse(raw);

    if (frame.type === 'session.start') {
      send({ type: 'say', id: 'greeting', text: 'Hi, how can I help?' });
    }
    if (frame.type === 'turn') {
      const reply = await myAgent(callId, frame.text);
      send({ type: 'say', text: reply });
    }
    if (frame.type === 'dtmf' && frame.digit === '9') {
      send({ type: 'say', text: 'Goodbye.' });
      send({ type: 'hangup' }); // waits for the goodbye to finish
    }
  });
});
```

A complete reference server is published with the docs: https://callnode.io/api/downloads/callnode-realtime-echo.js

## Mistakes to avoid

1. Writing a WebSocket client. CallNode connects to you.
2. Sending binary frames. Everything is JSON text, and audio is base64 inside it.
3. Acting on `transcript.partial` or `transcript.final` as if it were a finished turn. Wait for `turn`.
4. Slicing `audio.out` into tiny frames. One frame is one playback unit.
5. Closing the socket to end the call. That triggers the fallback. Send `hangup`.
6. No webhook behind the socket. Without a fallback, a lost socket ends the call with a busy tone.
7. A `ws://` or private address. It is refused.
