# CallNode Skills

An Agent Skill that teaches AI coding assistants to build on the [CallNode](https://callnode.io) API: signing requests, placing calls, answering the voice webhook, sending SMS and MMS, buying and configuring phone numbers, verifying status webhooks and running a realtime WebSocket agent.

It is written for Claude Code first. Everything in it is plain Markdown and four small scripts with no dependencies, so it also works as reading material for Cursor, Codex and other assistants.

## Install in Claude Code

The skill is the `callnode` folder. Copy it into a skills directory and keep its name.

For one project, shared with everyone who works in the repository:

```bash
git clone https://github.com/cnchg/callnode-skills
mkdir -p .claude/skills
cp -r callnode-skills/callnode .claude/skills/
```

For yourself, in every project:

```bash
git clone https://github.com/cnchg/callnode-skills
mkdir -p ~/.claude/skills
cp -r callnode-skills/callnode ~/.claude/skills/
```

On Windows PowerShell:

```powershell
git clone https://github.com/cnchg/callnode-skills
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
Copy-Item -Recurse callnode-skills\callnode "$HOME\.claude\skills\"
```

The result must look like `.claude/skills/callnode/SKILL.md`. Start a new Claude Code session afterwards. Claude loads the skill when a task matches it, for example "send a text with CallNode" or "why do I get invalid_signature".

No git? Download `callnode-skill.zip` from [callnode.io/docs/skills](https://callnode.io/docs/skills). It holds the same folder.

## What is inside

- [`callnode/SKILL.md`](callnode/SKILL.md): start here. The model, a checklist, short recipes, and the rules that trip integrations.
- [`callnode/references/`](callnode/references): one file per topic (authentication, calls, the conversational webhook, status webhooks, messaging, numbers, realtime, errors, test mode).
- [`callnode/scripts/`](callnode/scripts): sign a request and verify a status webhook, in Node.js and Python.
- [`callnode/README.md`](callnode/README.md): the full guide, including use with other assistants and how the scripts treat your secret.

## Before you let an assistant loose

- Give it a `cn_test_` key. Outbound calls and texts are then simulated and free.
- Buying a phone number costs money with any key. The skill tells the assistant to ask you first.
- Keep the key and the secret in environment variables or a secret store, never in a repository or a prompt.

## Source of truth

The content comes from the CallNode docs at [callnode.io/docs](https://callnode.io/docs), and each reference file names the page it is built from. When this skill and the docs disagree, the docs win.

Questions about the API: support@callnode.io.

## License

MIT, see [LICENSE](LICENSE). It covers this skill (its text and scripts), not the CallNode service, which is governed by the CallNode terms.
