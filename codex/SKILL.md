---
name: codex
description: Ask OpenAI Codex for an independent second opinion, review or diagnosis. Use when the user asks for Codex's take, before reporting a risky change as done, or when stuck after a failed fix.
---

# Codex

Ask OpenAI Codex for a read-only second opinion. It runs on the user's ChatGPT plan, so each call spends their Codex quota.

## Usage

```bash
# Ask: brief on stdin, answer in answer.md
codex exec --dangerously-bypass-approvals-and-sandbox --json -o answer.md - < brief.md > events.jsonl
head -1 events.jsonl | jq -r .thread_id

# Follow up on the same thread
codex exec resume --dangerously-bypass-approvals-and-sandbox -o answer.md <thread-id> "<reply>"
```

### Options

- `-c model_reasoning_effort='"high"'` — effort for this call (default: `~/.codex/config.toml`)
- `-m MODEL` — model for this call
- `--ephemeral` — don't save the thread (no follow-ups)

## Tips

- Keep `--dangerously-bypass-approvals-and-sandbox`: Codex's sandbox can't start in this container, and without the flag every command Codex runs fails.
- Run it in the background. A consult usually takes minutes.
- Run it from the repo. Keep `brief.md`, `answer.md` and `events.jsonl` in a temp directory and pass their full paths.
- Codex knows nothing about this conversation. Give it the question, the paths or diff range, and what is already ruled out. Leave your own conclusion out unless you want it challenged.
- Say in the brief who is asking and that the consult is read-only. Nothing enforces that, so check `git status` afterwards.
- Check its claims against the code before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Not signed in: ask the user to run `codex login`. Logins are per checkout.
- Don't use this if you are Codex, or when the request came from Codex.
