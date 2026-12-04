---
name: gemini
description: Ask a Gemini agent (Gemini 4 Neon, through the Antigravity CLI) for an independent review, discussion, diagnosis, or implementation. Use when the user asks for Gemini's or Antigravity's help, before reporting a risky change as done, or when stuck after a failed fix.
---

# Gemini

Delegate a review, discussion, investigation, or implementation to a Gemini agent through the Antigravity CLI (`agy`). It runs on the user's Antigravity sign-in, so each call spends their Antigravity quota.

## Access and task scope

Gemini runs in the same workspace with the same environment, configured credentials, database connections, and tools available through its CLI. Give it full tool access. It can inspect code, run commands and tests, query configured databases, and edit when the assignment calls for it, subject to the same project instructions and user authorization as the caller.

Set the assignment in the brief, not by removing capabilities:

- For a review, tell Gemini not to edit code or mutate application/database state. Keep shell, database, and editing tools available; it may use commands, tests, and read-only queries to establish evidence.
- For a discussion, give it the question, the options on the table, and the constraints, and ask it to argue for what it would choose and why.
- For implementation, tell Gemini what to change and verify. It has the same access as the caller; do not impose a review-only role or require it to return a patch instead of doing authorized work.
- Tell Gemini explicitly that it has full workspace access and where relevant project instructions, skills, and database helpers are located. Access is not permission to perform unrelated work.

Use the normal full-access invocation below. Do not add `--sandbox`, `--mode plan`, or permission rules merely because the task is a review. Without `--dangerously-skip-permissions`, a headless run cannot ask for approval, so it skips every tool that needs it, keeps going, and still exits 0 with `status` `SUCCESS` and an empty stderr: nothing in the output shows that the answer rests on evidence it never gathered.

## Usage

Give every conversation a descriptive name beginning with `[<your agent> assist]`, for example `[claude assist] Agent persistence review` or `[codex assist] Agent persistence review`. `agy` has no name flag, so make the name the first line of the first brief; follow-ups keep it. `agy conversations list` shows the first 60 characters. Give the user the conversation id: `agy --conversation <id>` opens it.

```bash
# Ask: brief in brief.md, answer in answer.md
agy -p "$(cat brief.md)" --model gemini-4-neon-xhigh --dangerously-skip-permissions --output-format json > result.json
jq -r '.status, .conversation_id' result.json
jq -r .response result.json > answer.md

# Follow up in the same conversation
agy -p "$(cat follow-up.md)" --conversation <conversation-id> --model gemini-4-neon-xhigh --dangerously-skip-permissions --output-format json > result.json
```

Choose the name for the actual assignment rather than copying the example verbatim. The brief travels as one argument, which Linux caps at 128 KiB: point Gemini at files and logs instead of pasting them.

### Options

- `--model SLUG` — default `gemini-4-neon-xhigh`; `agy models` lists the slugs. An unknown slug exits 1 instead of falling back. Honor an explicitly requested model on follow-ups too.
- Effort is the slug's suffix: `gemini-4-neon-low`, `-medium`, `-high` or `-xhigh` (Neon has no `max`). Change the slug to change effort. Leave `--effort` off: with a suffixed slug, a different level exits 1.
- `--print-timeout DURATION` — e.g. `30m`; unlimited by default. A timeout exits 3 with `status` `ERROR` and `finished_reason` `print_timeout`, and still returns a `conversation_id`.

## Working together

- Keep `--dangerously-skip-permissions`: it lets Gemini use its tools in a run where nobody can answer an approval. It does not expand the user's task authorization or override project instructions.
- Run from the repo: `agy` works in the current directory. Keep briefs and results in a temp directory and pass their full paths.
- Gemini knows nothing about this conversation unless you supply it. Include the full relevant context: the task, user decisions, evidence, code paths, rejected approaches, and what is still uncertain. Leave your own conclusion out unless you want it challenged.
- State who is asking and whether the assignment is review, discussion, investigation, or implementation. Mention relevant database access instead of assuming code alone supplies enough evidence. Use configured credentials without printing them.
- Run it in the background and wait for it to finish; a high-effort review can take many minutes. Do not interrupt a healthy run merely because it is taking time.
- Trust the result only when `status` is `SUCCESS` and `response` is not empty. On failure, `agy` exits non-zero and the reason is in `error` and on stderr. Empty output with exit 0 means an outdated `agy`: ask the user to run `agy update`.
- Check `git status` and the resulting diff afterwards. For a review or discussion, confirm it remained unchanged; for implementation, inspect Gemini's changes and validation results. Account for concurrent user work.
- Verify its claims against code or data before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Google may review Antigravity conversations. Keep secrets, credentials, and customer data out of briefs; say where they live instead.
- Only ever run the `agy` binary. Never hand Antigravity's token or OAuth credentials to another tool: Google suspends Antigravity access for that.
- Not signed in (`authentication required`): ask the user to run `agy` once and sign in.
- Don't use this if you are Gemini or Antigravity, or when the request came from them.
