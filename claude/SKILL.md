---
name: claude
description: Ask Claude Code for an independent second opinion, review or diagnosis. Use when the user asks for Claude's take, before reporting a risky change as done, or when stuck after a failed fix.
---

# Claude

Ask Claude Code for a read-only second opinion. It runs on the user's Claude plan, so each call spends their Claude usage.

## Usage

```bash
# Ask: brief on stdin, answer in answer.md
ID=$(cat /proc/sys/kernel/random/uuid)
claude -p --dangerously-skip-permissions --session-id "$ID" < brief.md > answer.md

# Follow up on the same session
claude -p --dangerously-skip-permissions --resume "$ID" "<reply>" > answer.md
```

### Options

- `--effort LEVEL` — `low`, `medium`, `high`, `xhigh` or `max` (default: `~/.claude/settings.json`)
- `--model MODEL` — model for this call, e.g. `sonnet`
- `--no-session-persistence` — don't save the session (no follow-ups)

## Tips

- Keep `--dangerously-skip-permissions`: it lets Claude run commands without permission prompts, which nobody can answer in `-p` mode.
- Wait for the command to finish. A consult usually takes minutes.
- Run it from the repo. Keep `brief.md` and `answer.md` in a temp directory and pass their full paths.
- Claude knows nothing about this conversation. Give it the question, the paths or diff range, and what is already ruled out. Leave your own conclusion out unless you want it challenged.
- Say in the brief who is asking and that the consult is read-only. Nothing enforces that, so check `git status` afterwards.
- Check its claims against the code before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Not signed in: ask the user to run `claude` and `/login`.
- Don't use this if you are Claude Code, or when the request came from Claude Code.
