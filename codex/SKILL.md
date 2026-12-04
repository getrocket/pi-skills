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

Use the normal full-access invocation below. Do not add a sandbox mode, `--approve-for-me`, or flags disabling configured integrations merely because the task is a review. Codex's sandbox cannot start in this container, so a sandboxed run fails every command.

## Usage

Give every thread a descriptive name beginning with `[<your agent> assist]`, for example `[claude assist] Agent persistence review` or `[gemini assist] Agent persistence review`. `codex exec` has no name flag, so make the name the first line of the brief, and keep the thread saved so the user can identify and resume the conversation. Codex leaves `codex exec` threads out of its resume list by default, so give the user the thread id: `codex resume <thread-id>` opens it, and `codex resume --include-non-interactive` lists it.

```bash
# Ask: brief on stdin, answer in answer.md
codex exec --dangerously-bypass-approvals-and-sandbox --json -o answer.md - < brief.md > events.jsonl
head -1 events.jsonl | jq -r .thread_id

# Follow up on the same thread
codex exec resume --dangerously-bypass-approvals-and-sandbox -o answer.md <thread-id> - < follow-up.md
```

Choose the name for the actual assignment rather than copying the example verbatim. Do not use `--ephemeral` for delegated work.

### Options

- `-c model_reasoning_effort='"high"'` — `low`, `medium`, `high`, `xhigh` or `max` (default: `~/.codex/config.toml`)
- `-m MODEL` — model for this call; honor an explicitly requested model and effort on follow-ups too.

## Working together

- Keep `--dangerously-bypass-approvals-and-sandbox`: Codex's sandbox can't start in this container, and without the flag every command Codex runs fails. It does not expand the user's task authorization or override project instructions.
- Run from the repo. Keep briefs, answers and `events.jsonl` in a temp directory and pass their full paths.
- Codex knows nothing about this conversation unless you supply it. Include the full relevant context: the task, user decisions, evidence, code paths, rejected approaches, and what is still uncertain. Leave your own conclusion out unless you want it challenged.
- State who is asking and whether the assignment is review, investigation, or implementation. Mention relevant database access instead of assuming code alone supplies enough evidence. Use configured credentials without printing them.
- Run it in the background and wait for it to finish; a maximum-effort review can take many minutes. Do not interrupt a healthy run merely because it is taking time.
- A thread has one writer at a time: a follow-up fails with `already has an active writer` while the user has the thread open.
- Check `git status` and the resulting diff afterwards. For a review, confirm it remained unchanged; for implementation, inspect Codex's changes and validation results. Account for concurrent user work.
- Verify its claims against code or data before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Not signed in: ask the user to run `codex login`. Logins are per checkout.
- Don't use this if you are Codex, or when the request came from Codex.
