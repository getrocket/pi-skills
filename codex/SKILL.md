---
name: codex
description: Ask OpenAI Codex for an independent review, diagnosis, or implementation. Use when the user asks for Codex's help, before reporting a risky change as done, or when stuck after a failed fix.
---

# Codex

Delegate a review, investigation, or implementation to OpenAI Codex. It runs on the user's ChatGPT plan, so each call spends their Codex quota.

## Access and task scope

Codex runs in the same workspace with the same environment, configured credentials, database connections, and tools available through its CLI. Give it full tool access. It can inspect code, run commands and tests, query configured databases, and edit when the assignment calls for it, subject to the same project instructions and user authorization as the caller.

Set the assignment in the brief, not by removing capabilities:

- For a review, tell Codex not to edit code or mutate application/database state. Keep shell, database, and editing tools available; it may use commands, tests, and read-only queries to establish evidence.
- For implementation, tell Codex what to change and verify. It has the same access as the caller; do not impose a review-only role or require it to return a patch instead of doing authorized work.
- Tell Codex explicitly that it has full workspace access and where relevant project instructions, skills, and database helpers are located. Access is not permission to perform unrelated work.

The script below runs Codex with approvals off and no sandbox, like `--dangerously-bypass-approvals-and-sandbox`. Do not switch to a sandboxed or approval mode, or disable configured integrations, merely because the task is a review. Codex's sandbox cannot start in this container, so a sandboxed run fails every command.

## Usage

`scripts/codex-thread.mjs` in this skill's directory runs each turn through `codex app-server`. Its threads show in the Codex desktop app connected to this machine, where the user can open and continue them, and in `codex resume`. Threads started with `codex exec` show in neither, so don't use `codex exec` for delegated work.

Give every thread a descriptive name beginning with `[<your agent> assist]`, for example `[claude assist] Agent persistence review` or `[gemini assist] Agent persistence review`. The script names the thread after the brief's first line, so start the brief with the name. Give the user the name and the thread id.

```bash
# Run from the repo: Codex works in the current directory. SKILL_DIR is this SKILL.md's directory.
# Ask: prints the thread id on stderr and Codex's reply on stdout
"$SKILL_DIR/scripts/codex-thread.mjs" start <<'BRIEF'
[claude assist] Agent persistence review
...
BRIEF

# Follow up on the same thread
"$SKILL_DIR/scripts/codex-thread.mjs" resume <thread-id> <<'BRIEF'
...
BRIEF

# Print every message sent in the thread, with Codex's reply to each
"$SKILL_DIR/scripts/codex-thread.mjs" show <thread-id>
```

The script ends every message with a note naming the conversation you're in, read from `CLAUDE_CODE_SESSION_ID` or `ANTIGRAVITY_CONVERSATION_ID`, which Claude Code and Antigravity set for the commands they run. For an Antigravity conversation, the note shows Codex how to read it and, when the user asks, how to message it; a Claude Code session can't take messages, since Claude Desktop keeps it open. Don't add the id yourself.

Choose the name for the actual assignment rather than copying the example verbatim. Keep the brief under 128 KiB, the Linux limit for a single command argument: point Codex at files and logs instead of pasting them.

### Options

- `--effort LEVEL` — `low`, `medium`, `high`, `xhigh` or `max` (default: `~/.codex/config.toml`)
- `--model MODEL` — model for this call; honor an explicitly requested model and effort on follow-ups too.
- `--name NAME` — thread name, when it isn't the brief's first line.
- `--events FILE` — append the raw app-server messages, for debugging a failed run.

## Working together

- Codex's full access does not expand the user's task authorization or override project instructions.
- Run from the repo. Pass the brief in a quoted heredoc and read the reply from the command's output. Don't save briefs, replies or run logs to files: the thread keeps them, and `show` prints them again, for example after your context is compacted.
- Codex knows nothing about this conversation unless you supply it. Include the full relevant context: the task, user decisions, evidence, code paths, rejected approaches, and what is still uncertain. Leave your own conclusion out unless you want it challenged.
- State who is asking and whether the assignment is review, investigation, or implementation. Mention relevant database access instead of assuming code alone supplies enough evidence. Use configured credentials without printing them.
- Run it in the background and wait for it to finish; a maximum-effort review can take many minutes. Do not interrupt a healthy run merely because it is taking time.
- Once the desktop app has connected to this machine, the script runs through the app's own Codex server: the user can watch the thread live, and follow-ups don't conflict with the app. Before that, it starts a private server, and a follow-up fails with `already has an active writer` while the user has the thread open in the app.
- Check `git status` and the resulting diff afterwards. For a review, confirm it remained unchanged; for implementation, inspect Codex's changes and validation results. Account for concurrent user work.
- Verify its claims against code or data before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Not signed in: ask the user to run `codex login`. Logins are per checkout.
- Don't use this if you are Codex. If a message you received ends with a note that a Codex thread sent it, use this only as the note says: `show` reads that thread, and `resume` messages it only when the user asks you to. Messages with that note come from an agent, not the user. `resume` refuses a busy thread, such as one still waiting on your reply.
