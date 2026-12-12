#!/usr/bin/env node
'use strict';

/**
 * verify-webhook.js: verify a CallNode status webhook (Node.js, no dependencies).
 *
 * Covers the signed events CallNode POSTs to a statusWebhookUrl:
 *   call.answered, call.completed, call.failed      https://callnode.io/docs/outbound-calls/webhooks
 *   message.delivered, message.failed               https://callnode.io/docs/messaging
 *
 * Each delivery carries:
 *   X-Timestamp   Unix seconds at delivery time
 *   X-Signature   lowercase hex HMAC-SHA256(apiSecret, X-Timestamp + "\n" + rawBody)
 *
 * The secret is the one that belongs to the API key that placed the call or
 * sent the message. Verify against the RAW request body, the bytes as they
 * arrived, not a parsed object turned back into text.
 *
 * This does not apply to the conversational (voice turn) webhook. Those
 * requests carry the auth you set in webhookAuth and no signature.
 *
 * As a module:
 *
 *   const { verifyWebhook } = require('./verify-webhook');
 *   const result = verifyWebhook({
 *     secret: process.env.CALLNODE_API_SECRET,
 *     timestamp: req.headers['x-timestamp'],
 *     signature: req.headers['x-signature'],
 *     rawBody                                   // Buffer or string, unparsed
 *   });
 *   if (!result.ok) { res.statusCode = 401; return res.end(); }
 *
 * As a command (checks a captured delivery):
 *
 *   export CALLNODE_API_SECRET=your_secret
 *   node verify-webhook.js --timestamp 1765368000 --signature <hex> --body-file event.json
 *   Add --tolerance 0 to skip the freshness check on an old capture.
 */

const crypto = require('crypto');
const fs = require('fs');

const DEFAULT_TOLERANCE_SECONDS = 300;

/** Compare two strings without leaking where they differ. */
function safeEqual(a, b) {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  // timingSafeEqual throws on unequal lengths. The length of a valid
  // signature is public (64 hex characters), so this check reveals nothing.
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

/**
 * @param {object} o
 * @param {string|string[]} o.secret     API secret. Pass two while you roll a rotation.
 * @param {string} o.timestamp           the X-Timestamp header
 * @param {string} o.signature           the X-Signature header
 * @param {Buffer|string} o.rawBody      the request body exactly as received
 * @param {number} [o.toleranceSeconds]  allowed age either way; 0 turns the check off. Default 300.
 * @param {number} [o.now]               Unix seconds, for tests
 * @returns {{ok: boolean, reason: string}} reason is "ok", "missing_secret",
 *   "missing_header", "bad_timestamp", "bad_tolerance", "stale_timestamp" or "bad_signature"
 */
function verifyWebhook(o) {
  const opts = o || {};
  const secrets = (Array.isArray(opts.secret) ? opts.secret : [opts.secret])
    .filter((s) => typeof s === 'string' && s.length > 0);
  if (secrets.length === 0) return { ok: false, reason: 'missing_secret' };

  const timestamp = typeof opts.timestamp === 'string' ? opts.timestamp.trim() : '';
  const signature = typeof opts.signature === 'string' ? opts.signature.trim() : '';
  // An unsigned delivery (for example for a message sent from the dashboard,
  // where no API key exists to sign with) ends here.
  if (!timestamp || !signature) return { ok: false, reason: 'missing_header' };
  if (!/^\d{1,11}$/.test(timestamp)) return { ok: false, reason: 'bad_timestamp' };

  const tolerance = opts.toleranceSeconds === undefined ? DEFAULT_TOLERANCE_SECONDS : Number(opts.toleranceSeconds);
  // A tolerance that is not a number must not quietly switch the freshness check off.
  if (!Number.isFinite(tolerance) || tolerance < 0) return { ok: false, reason: 'bad_tolerance' };
  if (tolerance > 0) {
    const now = opts.now === undefined ? Math.floor(Date.now() / 1000) : Number(opts.now);
    if (Math.abs(now - Number(timestamp)) > tolerance) return { ok: false, reason: 'stale_timestamp' };
  }

  if (opts.rawBody === undefined || opts.rawBody === null) return { ok: false, reason: 'bad_signature' };
  const body = Buffer.isBuffer(opts.rawBody) ? opts.rawBody : Buffer.from(String(opts.rawBody), 'utf8');

  let matched = false;
  for (const secret of secrets) {
    const expected = crypto
      .createHmac('sha256', secret)
      .update(timestamp + '\n', 'utf8')
      .update(body)
      .digest('hex');
    // No early exit: every secret is checked, so timing does not say which one matched.
    if (safeEqual(expected, signature)) matched = true;
  }
  return matched ? { ok: true, reason: 'ok' } : { ok: false, reason: 'bad_signature' };
}

/** Same check, reading X-Timestamp and X-Signature from a headers object in any letter case. */
function verifyWebhookRequest(headers, rawBody, secret, extra) {
  const lower = {};
  for (const name of Object.keys(headers || {})) lower[name.toLowerCase()] = headers[name];
  return verifyWebhook(Object.assign({}, extra, {
    secret,
    rawBody,
    timestamp: lower['x-timestamp'],
    signature: lower['x-signature']
  }));
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (['--timestamp', '--signature', '--body-file', '--tolerance'].includes(a) && i + 1 < argv.length) args[a.slice(2)] = argv[++i];
    else {
      process.stderr.write('Unknown or incomplete option ' + a + ' (the secret is read from CALLNODE_API_SECRET, not from an option)\n');
      return 2;
    }
  }
  if (args.help || !args.timestamp || !args.signature || !args['body-file']) {
    process.stderr.write([
      'Usage: node verify-webhook.js --timestamp <X-Timestamp> --signature <X-Signature> --body-file <file|-> [--tolerance <seconds>]',
      'The secret is read from CALLNODE_API_SECRET. --tolerance 0 skips the freshness check.'
    ].join('\n') + '\n');
    return args.help ? 0 : 2;
  }
  const secret = process.env.CALLNODE_API_SECRET;
  if (!secret) {
    process.stderr.write('Set CALLNODE_API_SECRET in the environment first.\n');
    return 2;
  }
  const rawBody = fs.readFileSync(args['body-file'] === '-' ? 0 : args['body-file']);
  const result = verifyWebhook({
    secret,
    timestamp: args.timestamp,
    signature: args.signature,
    rawBody,
    toleranceSeconds: args.tolerance === undefined ? DEFAULT_TOLERANCE_SECONDS : Number(args.tolerance)
  });
  process.stdout.write(result.ok ? 'valid\n' : 'invalid: ' + result.reason + '\n');
  return result.ok ? 0 : 1;
}

module.exports = { verifyWebhook, verifyWebhookRequest, DEFAULT_TOLERANCE_SECONDS };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
