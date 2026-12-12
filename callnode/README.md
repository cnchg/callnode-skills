# CallNode skill for AI coding assistants

This folder is an Agent Skill. It teaches an AI coding assistant how to build on the CallNode API: signing requests, placing calls, answering the voice webhook, sending SMS and MMS, buying and configuring phone numbers, verifying status webhooks and running a realtime WebSocket agent.

It is written for Claude Code first. Everything in it is plain Markdown and plain scripts, so it also works as reading material for Cursor, Codex and other assistants.

The content comes from the CallNode docs at https://callnode.io/docs. Each reference file names the page it is built from. When this skill and the docs disagree, the docs win.

## What is inside

```
callnode/
  SKILL.md                         Start here: the model, a checklist, short recipes, the rules that trip integrations
  README.md                        This file
  references/
    authentication.md              Signing, a worked example, idempotency, key rotation
    calls.md                       Place, read, list, end and transfer calls
    conversational-webhook.md      The endpoint that answers a call turn by turn
    status-webhooks.md             Call and message events, and how to verify them
    messaging.md                   SMS and MMS, delivery states, sending rules
    numbers.md                     Search, buy, configure and release numbers
    realtime.md                    Driving a call over a WebSocket
    errors.md                      Every error code, grouped by API, with what to do
    test-mode.md                   Building without real calls, texts or charges
  scripts/
    sign-request.js                Sign a request (Node.js, no dependencies)
    sign_request.py                Sign a request (Python, standard library only)
    verify-webhook.js              Verify a status webhook (Node.js, no dependencies)
    verify_webhook.py              Verify a status webhook (Python, standard library only)
```

## Install for Claude Code

Download `callnode-skill.zip` from https://callnode.io/docs/skills and unzip it. It holds one folder, `callnode`. Copy that whole folder into a skills directory and keep its name.

The same folder is on GitHub at https://github.com/cnchg/callnode-skills: `git clone https://github.com/cnchg/callnode-skills` gives you `callnode-skills/callnode`, which you copy the same way. A `git pull` there picks up a newer version.

For one project (shared with everyone who works in the repository):

```bash
mkdir -p .claude/skills
cp -r callnode .claude/skills/
```

For yourself, in every project:

```bash
mkdir -p ~/.claude/skills
cp -r callnode ~/.claude/skills/
```

On Windows PowerShell:

```powershell
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
Copy-Item -Recurse callnode "$HOME\.claude\skills\"
```

The result must look like `.claude/skills/callnode/SKILL.md`. Start a new Claude Code session afterwards. Claude reads the skill's description and loads the skill when a task matches it, for example "send a text with CallNode" or "why do I get invalid_signature". You can also ask for it by name.

To update, replace the folder with the newer copy. To remove it, delete the folder.

## Use it with other assistants

There is nothing to install. The files are Markdown.

- Put the folder anywhere in the repository, for example `docs/callnode/`.
- Tell the assistant to read `SKILL.md` before it works on anything that touches CallNode. Most assistants have a project instruction file for this kind of note. One line is enough: "Before writing code against the CallNode API, read docs/callnode/SKILL.md and the reference file it points to for the task."
- For a single question, attach or paste the one reference file that covers it. Each file stands on its own.
- The links between the files are relative, so keep the folder layout as it is.

## The scripts

The four scripts have no dependencies. They were run with Node.js 22 and Python 3.13. Copy them into a project, or port them to the project's language.

Print a signed curl command. Nothing is sent:

```bash
export CALLNODE_API_KEY=cn_test_YOUR_KEY
export CALLNODE_API_SECRET=YOUR_SECRET

node scripts/sign-request.js GET 'https://api.callnode.io/api/v1/outbound/calls?limit=5'
python scripts/sign_request.py POST https://api.callnode.io/api/v1/messages \
  --body '{"to":"+12025550123","from":"+12025550145","body":"Hello"}'
```

Check a captured status webhook:

```bash
node scripts/verify-webhook.js --timestamp 1700000000 --signature <hex> --body-file event.json
python scripts/verify_webhook.py --timestamp 1700000000 --signature <hex> --body-file event.json
```

Both verifiers print `valid`, or `invalid:` with a reason. A capture older than five minutes needs `--tolerance 0`. Where the Python command is `python3`, use that.

How the scripts treat the secret:

- It is read from the `CALLNODE_API_SECRET` environment variable only. No option accepts it.
- It is never printed. The API key is not printed either: the curl command refers to it as `$CALLNODE_API_KEY`.
- The printed command is valid for about five minutes, because the timestamp is part of the signature.

## Before you let an assistant loose

- Give it a `cn_test_` key. Outbound calls and texts are then simulated and free.
- The numbers API is not simulated. Buying a number costs money with any key. The skill tells the assistant to ask first. Keep it that way.
- Keep the key and the secret in environment variables or a secret store, never in the repository or in a prompt.
- A live call rings a real phone and a live text reaches a real person. Calling hours, opt-outs and do-not-call rules are enforced by CallNode on every request.

## Scope

Covered: authentication, outbound calls, the conversational webhook, status webhooks, messaging, phone numbers, realtime WebSocket mode, errors and test mode.

Not covered in depth: SIP trunking, the MCP server, call records, fax and email. `SKILL.md` links to the docs page for each.

Checked against the CallNode docs on 2026-12-11.

## License

MIT, see `LICENSE`. The license covers this skill (its text and scripts), not the CallNode service, which is governed by the CallNode terms.
