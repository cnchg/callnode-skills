#!/usr/bin/env node
'use strict';

/**
 * sign-request.js: sign a CallNode API request (Node.js, no dependencies).
 *
 * The recipe, from https://callnode.io/docs/authentication:
 *
 *   X-Signature = lowercase hex HMAC-SHA256(apiSecret, X-Timestamp + "\n" + body)
 *
 *   - X-Timestamp is Unix time in SECONDS, as a string. The server accepts it
 *     within 300 seconds of its own clock.
 *   - body is the exact bytes you send. A request without a body (GET, DELETE)
 *     signs the timestamp followed by the newline and nothing else.
 *   - The method, the path and the query string are not part of the signed
 *     string. They are taken here only to build the URL and the curl command.
 *
 * As a module:
 *
 *   const { signRequest } = require('./sign-request');
 *   const signed = signRequest({
 *     method: 'POST',
 *     path: '/api/v1/messages',
 *     body: { to: '+12025550123', from: '+12025550145', body: 'Hello' },
 *     apiKey: process.env.CALLNODE_API_KEY,
 *     apiSecret: process.env.CALLNODE_API_SECRET,
 *     idempotencyKey: true
 *   });
 *   await fetch(signed.url, { method: signed.method, headers: signed.headers, body: signed.body });
 *
 *   Send signed.body, never your original object: serialising it a second
 *   time can change the bytes and break the signature.
 *
 * As a command (prints a curl command for a POSIX shell; nothing is sent):
 *
 *   export CALLNODE_API_KEY=cn_test_your_key
 *   export CALLNODE_API_SECRET=your_secret
 *   node sign-request.js GET '/api/v1/numbers?status=active'
 *   node sign-request.js POST /api/v1/messages --body '{"to":"+12025550123","from":"+12025550145","body":"Hello"}'
 *   node sign-request.js POST /api/v1/outbound/calls --body-file call.json
 *
 *   The secret is read from CALLNODE_API_SECRET only. There is no option to
 *   pass it as an argument, and it is never printed. The key is not printed
 *   either: the command refers to it as $CALLNODE_API_KEY.
 *
 *   Git Bash on Windows rewrites an argument that starts with "/" into a
 *   Windows path. There, give the full URL instead of the path:
 *   node sign-request.js GET 'https://api.callnode.io/api/v1/numbers?status=active'
 */

const crypto = require('crypto');
const fs = require('fs');

const DEFAULT_BASE_URL = 'https://api.callnode.io';
const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];

/** Turn whatever the caller gave us into the exact bytes that will be sent. */
function bodyToBuffer(body) {
  if (body === undefined || body === null || body === '') return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (typeof body === 'object') return Buffer.from(JSON.stringify(body), 'utf8');
  throw new TypeError('body must be a string, a Buffer, a plain object or empty');
}

/** Lowercase hex HMAC-SHA256 of `timestamp + "\n" + body`. */
function computeSignature(apiSecret, timestamp, bodyBuffer) {
  return crypto
    .createHmac('sha256', apiSecret)
    .update(String(timestamp) + '\n', 'utf8')
    .update(bodyBuffer)
    .digest('hex');
}

/**
 * Build the signed headers for one request.
 *
 * @param {object} o
 * @param {string} o.method           GET, POST, PATCH, PUT or DELETE
 * @param {string} o.path             path with optional query string, starting with "/"
 * @param {string|Buffer|object} [o.body]  an object is serialised once, here
 * @param {string} o.apiKey
 * @param {string} o.apiSecret
 * @param {number|string} [o.timestamp]    Unix seconds; defaults to now
 * @param {string|boolean} [o.idempotencyKey]  a UUID, or true to generate one
 * @param {string} [o.baseUrl]
 * @returns {{method: string, url: string, headers: object, body: (string|undefined), timestamp: string}}
 */
function signRequest(o) {
  const opts = o || {};
  const method = String(opts.method || '').toUpperCase();
  if (!METHODS.includes(method)) throw new Error('method must be one of ' + METHODS.join(', '));
  if (typeof opts.path !== 'string' || !opts.path.startsWith('/')) throw new Error('path must start with "/"');
  if (typeof opts.apiKey !== 'string' || !opts.apiKey) throw new Error('apiKey is required');
  if (typeof opts.apiSecret !== 'string' || !opts.apiSecret) throw new Error('apiSecret is required');

  const timestamp = opts.timestamp === undefined || opts.timestamp === null
    ? String(Math.floor(Date.now() / 1000))
    : String(opts.timestamp);
  if (!/^\d{1,11}$/.test(timestamp)) throw new Error('timestamp must be Unix time in whole seconds');

  const bodyBuffer = bodyToBuffer(opts.body);
  const headers = {
    'X-Api-Key': opts.apiKey,
    'X-Timestamp': timestamp,
    'X-Signature': computeSignature(opts.apiSecret, timestamp, bodyBuffer)
  };
  if (bodyBuffer.length > 0) headers['Content-Type'] = 'application/json';
  if (opts.idempotencyKey) {
    headers['X-Idempotency-Key'] = opts.idempotencyKey === true ? crypto.randomUUID() : String(opts.idempotencyKey);
  }

  const baseUrl = String(opts.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  return {
    method,
    url: baseUrl + opts.path,
    headers,
    body: bodyBuffer.length > 0 ? bodyBuffer.toString('utf8') : undefined,
    timestamp
  };
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

/** Quote a value for a POSIX shell: wrap in single quotes, escape single quotes. */
function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

/**
 * The command takes a path ("/api/v1/numbers") or a full URL. A full URL is
 * split as typed, without normalising it, into the base URL and the path.
 */
function splitTarget(target, baseUrl) {
  const full = String(target).match(/^(https?:\/\/[^/?#]+)(.*)$/i);
  if (full) return { baseUrl: full[1], path: full[2] || '/' };
  if (/^[A-Za-z]:[\\/]/.test(target)) {
    throw new Error('The path arrived as "' + target + '". Git Bash on Windows rewrites an argument that starts with "/". ' +
      'Give the full URL instead, for example https://api.callnode.io/api/v1/numbers');
  }
  return { baseUrl, path: target };
}

function usage() {
  return [
    'Usage: node sign-request.js <METHOD> <PATH or URL> [options]',
    '',
    'Prints a signed curl command. Nothing is sent.',
    '',
    '  PATH  for example /api/v1/numbers?status=active',
    '  URL   for example https://api.callnode.io/api/v1/numbers?status=active',
    '',
    'Options:',
    '  --body <json>             request body, given inline',
    '  --body-file <file>        request body read from a file ("-" reads standard input)',
    '  --idempotency-key <uuid>  reuse a key, for example to retry the same request',
    '  --no-idempotency-key      do not add X-Idempotency-Key to a POST',
    '  --base-url <url>          used with a PATH; default ' + DEFAULT_BASE_URL,
    '',
    'Environment:',
    '  CALLNODE_API_KEY          your API key (cn_test_... or cn_live_...)',
    '  CALLNODE_API_SECRET       your API secret (never taken from an argument, never printed)'
  ].join('\n');
}

function parseArgs(argv) {
  const out = { positional: [], idempotency: 'auto' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error('Missing value for ' + a);
      return argv[++i];
    };
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--body') out.body = next();
    else if (a === '--body-file') out.bodyFile = next();
    else if (a === '--idempotency-key') out.idempotency = next();
    else if (a === '--no-idempotency-key') out.idempotency = 'none';
    else if (a === '--base-url') out.baseUrl = next();
    else if (a.startsWith('--')) throw new Error('Unknown option ' + a + ' (the secret is read from CALLNODE_API_SECRET, not from an option)');
    else out.positional.push(a);
  }
  return out;
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(err.message + '\n\n' + usage() + '\n');
    return 2;
  }
  if (args.help || args.positional.length !== 2) {
    process.stderr.write(usage() + '\n');
    return args.help ? 0 : 2;
  }
  const method = args.positional[0];
  let target;
  try {
    target = splitTarget(args.positional[1], args.baseUrl);
  } catch (err) {
    process.stderr.write(err.message + '\n');
    return 2;
  }
  const path = target.path;

  const apiKey = process.env.CALLNODE_API_KEY;
  const apiSecret = process.env.CALLNODE_API_SECRET;
  if (!apiKey || !apiSecret) {
    process.stderr.write('Set CALLNODE_API_KEY and CALLNODE_API_SECRET in the environment first.\n');
    return 2;
  }
  if (args.body !== undefined && args.bodyFile !== undefined) {
    process.stderr.write('Give --body or --body-file, not both.\n');
    return 2;
  }

  let body;
  if (args.bodyFile !== undefined) body = fs.readFileSync(args.bodyFile === '-' ? 0 : args.bodyFile);
  else if (args.body !== undefined) body = args.body;

  if (body !== undefined && body.length > 0) {
    try {
      JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : body);
    } catch (err) {
      process.stderr.write('The body is not valid JSON: ' + err.message + '\n');
      return 2;
    }
  }

  const isPost = String(method).toUpperCase() === 'POST';
  let idempotencyKey;
  if (args.idempotency === 'auto') idempotencyKey = isPost ? true : undefined;
  else if (args.idempotency !== 'none') idempotencyKey = args.idempotency;

  let signed;
  try {
    signed = signRequest({ method, path, body, apiKey, apiSecret, idempotencyKey, baseUrl: target.baseUrl });
  } catch (err) {
    process.stderr.write(err.message + '\n');
    return 2;
  }

  const lines = ['curl -sS -X ' + signed.method + ' ' + shellQuote(signed.url)];
  // The key stays in the environment: the shell expands it when the command runs.
  lines.push('-H "X-Api-Key: $CALLNODE_API_KEY"');
  for (const name of ['X-Timestamp', 'X-Signature', 'Content-Type', 'X-Idempotency-Key']) {
    if (signed.headers[name] !== undefined) lines.push('-H ' + shellQuote(name + ': ' + signed.headers[name]));
  }
  if (signed.body !== undefined) {
    // --data-binary sends the bytes unchanged; -d would strip newlines.
    if (args.bodyFile !== undefined && args.bodyFile !== '-') lines.push('--data-binary @' + shellQuote(args.bodyFile));
    else lines.push('--data-binary ' + shellQuote(signed.body));
  }

  process.stdout.write(lines.join(' \\\n  ') + '\n');
  process.stderr.write(
    'Signed for X-Timestamp ' + signed.timestamp + '. Run it within 5 minutes, in a shell where CALLNODE_API_KEY is set.\n');
  return 0;
}

module.exports = { signRequest, computeSignature, bodyToBuffer, DEFAULT_BASE_URL };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
