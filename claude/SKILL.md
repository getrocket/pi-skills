---
name: claude
description: Ask Claude Code for an independent review, diagnosis, or implementation. Use when the user asks for Claude's help, before reporting a risky change as done, or when stuck after a failed fix.
---

# Claude

Delegate a review, investigation, or implementation to Claude Code. It runs on the user's Claude plan, so each call spends their Claude usage.

## Access and task scope

Claude runs in the same workspace with the same environment, configured credentials, database connections, and tools available through its CLI. Give it full tool access. It can inspect code, run commands and tests, query configured databases, and edit when the assignment calls for it, subject to the same project instructions and user authorization as the caller.

Set the assignment in the brief, not by removing capabilities:

- For a review, tell Claude not to edit code or mutate application/database state. Keep shell, database, and editing tools available; it may use commands, tests, and read-only queries to establish evidence.
- For implementation, tell Claude what to change and verify. It has the same access as the caller; do not impose a review-only role or require it to return a patch instead of doing authorized work.
- Tell Claude explicitly that it has full workspace access and where relevant project instructions, skills, and database helpers are located. Access is not permission to perform unrelated work.

Use the normal full-access invocation below. Do not add tool allowlists/denylists, restricted/plan modes, safe mode, or flags disabling configured integrations merely because the task is a review. If resuming a session previously started with a limited tool list, pass `--tools default` and explicitly supersede the earlier restrictions in the follow-up.

## Usage

`scripts/claude-session.mjs` in this skill's directory runs Claude Code with session persistence enabled and guards `resume` against concurrent writers: if Claude Desktop or another `claude` process already holds the session open in this container, `resume` fails loudly with `already has an active writer` instead of branching the transcript.

Give every session a descriptive name beginning with `[<your agent> assist]`, for example `[codex assist] Agent persistence review` or `[gemini assist] Agent persistence review`. The script names the session after the brief's first line (or `--name`), and prints the session id on stderr. `-p` makes the run non-interactive, so Claude leaves it out of `claude --resume`'s picker; give the user the name and session id (`claude --resume "<name>"` opens it in the terminal, and `agentbox claude sync` on the host registers `[… assist]` sessions into Claude Desktop).

```bash
# Run from the repo. SKILL_DIR is this SKILL.md's directory.
# Ask: prints the session id on stderr and Claude's reply on stdout
"$SKILL_DIR/scripts/claude-session.mjs" start <<'BRIEF'
[gemini assist] Agent persistence review
...
BRIEF

# Follow up on the same session (fails loudly if another writer holds it)
"$SKILL_DIR/scripts/claude-session.mjs" resume <session-id> <<'BRIEF'
...
BRIEF
```

The script ends every message with a note naming the conversation you're in, read from `CODEX_THREAD_ID` or `ANTIGRAVITY_CONVERSATION_ID`, which Codex and Antigravity set for the commands they run. The note shows Claude how to read your conversation and, when the user asks, how to message it. Don't add the id yourself.

Choose the name for the actual assignment rather than copying the example verbatim. Keep the brief under 128 KiB, the Linux limit for a single command argument: point Claude at files and logs instead of pasting them.

### Options

- `--effort LEVEL` — `low`, `medium`, `high`, `xhigh` or `max` (default: `~/.claude/settings.json`)
- `--model MODEL` — model for this call, e.g. `sonnet`; honor an explicitly requested model and effort on follow-ups too.
- `--name NAME` — descriptive session name with the `[<your agent> assist]` prefix (defaults to the brief's first line on `start`).
- `--tools TOOLS` — pass `--tools default` when resuming a session previously started with a limited tool list.

## Working together

- Keep `--dangerously-skip-permissions`: it lets Claude use its tools without permission prompts that nobody can answer in a non-interactive run. It does not expand the user's task authorization or override project instructions.
- Run from the repo. Pass the brief in a quoted heredoc and read the reply from the command's output. Don't save briefs, replies or run logs to files.
- Claude knows nothing about this conversation unless you supply it. Include the full relevant context: the task, user decisions, evidence, code paths, rejected approaches, and what is still uncertain. Leave your own conclusion out unless you want it challenged.
- State who is asking and whether the assignment is review, investigation, or implementation. Mention relevant database access instead of assuming code alone supplies enough evidence. Use configured credentials without printing them.
- Wait for the command to finish; a maximum-effort review can take many minutes. Do not interrupt a healthy run merely because it is taking time.
- Check `git status` and the resulting diff afterwards. For a review, confirm it remained unchanged; for implementation, inspect Claude's changes and validation results. Account for concurrent user work.
- Verify its claims against code or data before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Not signed in: ask the user to run `claude` and `/login`.
- Don't use this if you are Claude Code. If a message you received came from a Claude Code session, don't `resume` it: Claude Desktop keeps it open. Put anything for it in your reply, or give it to the user.
