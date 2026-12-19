---
name: gemini
description: Ask a Gemini agent (Gemini 4 Neon, through Antigravity) for an independent review, discussion, diagnosis, or implementation. Use when the user asks for Gemini's or Antigravity's help, before reporting a risky change as done, or when stuck after a failed fix.
---

# Gemini

Delegate a review, discussion, investigation, or implementation to a Gemini agent through Antigravity. It runs on the user's Antigravity sign-in, so each call spends their Antigravity quota.

## Access and task scope

Gemini runs in the same workspace with the same environment, configured credentials, database connections, and tools. Give it full tool access. It can inspect code, run commands and tests, query configured databases, and edit when the assignment calls for it, subject to the same project instructions and user authorization as the caller.

Set the assignment in the brief, not by removing capabilities:

- For a review, tell Gemini not to edit code or mutate application/database state. Keep shell, database, and editing tools available; it may use commands, tests, and read-only queries to establish evidence.
- For a discussion, give it the question, the options on the table, and the constraints, and ask it to argue for what it would choose and why.
- For implementation, tell Gemini what to change and verify. It has the same access as the caller; do not impose a review-only role or require it to return a patch instead of doing authorized work.
- Tell Gemini explicitly that it has full workspace access and where relevant project instructions, skills, and database helpers are located. Access is not permission to perform unrelated work.

Use the script below as it is. Do not run `agy` yourself with `--sandbox`, `--mode plan`, or permission rules merely because the task is a review: a headless run cannot ask for approval, so it skips every tool that needs one, keeps going, and still reports success, with nothing showing that the answer rests on evidence it never gathered.

## Usage

`scripts/antigravity-conversation.mjs` in this skill's directory starts the conversation in the Antigravity server that the desktop app runs on this machine. It shows in the app's sidebar, where the user can open and continue it. That server starts when the app connects; until it has, the script falls back to `agy`, says so on stderr, and the conversation shows only in `agy conversations list`.

Give every conversation a descriptive name beginning with `[<your agent> assist]`, for example `[claude assist] Agent persistence review` or `[codex assist] Agent persistence review`. The script titles the conversation with the brief's first line, so start the brief with the name; follow-ups keep it. Give the user the title and the conversation id (`agy --conversation <id>` opens a fallback one).

```bash
# Run from the repo: Gemini is told to work in the current directory. SKILL_DIR is this SKILL.md's directory.
# Ask: prints the conversation id on stderr and Gemini's reply on stdout
"$SKILL_DIR/scripts/antigravity-conversation.mjs" start <<'BRIEF'
[claude assist] Agent persistence review
...
BRIEF

# Follow up in the same conversation
"$SKILL_DIR/scripts/antigravity-conversation.mjs" resume <conversation-id> <<'BRIEF'
...
BRIEF

# Print every message sent in the conversation, with Gemini's reply to each
"$SKILL_DIR/scripts/antigravity-conversation.mjs" show <conversation-id>
```

The app's server starts a conversation in the home directory with no workspace, so the script adds a line telling Gemini to work in the directory you ran it from. Running it from the repo is enough; the brief doesn't need to repeat it.

The script ends every message with a note naming the conversation you're in, read from `CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`, which Claude Code and Codex set for the commands they run. For a Codex thread, the note shows Gemini how to read it and, when the user asks, how to message it; a Claude Code session can't take messages, since Claude Desktop keeps it open. Don't add the id yourself.

Choose the name for the actual assignment rather than copying the example verbatim. Keep the brief under 128 KiB, the Linux limit for a single command argument: point Gemini at files and logs instead of pasting them.

### Options

- `--model SLUG` — default `gemini-4-neon-xhigh`; `agy models` lists the slugs. Effort is the slug's suffix: `gemini-4-neon-low`, `-medium`, `-high` or `-xhigh` (Neon has no `max`). In the app, a conversation keeps the model it started with, so set it on `start`. Honor an explicitly requested model.
- `--timeout DURATION` — e.g. `30m`; unlimited by default. On timeout the script exits 1, and the conversation may still be running.
- `--title TITLE` — conversation title, when it isn't the brief's first line.

## Working together

- Gemini's full access does not expand the user's task authorization or override project instructions.
- In the app, Gemini follows the app's permission settings. If the user makes them stricter, a run can wait for an approval nobody sees: pass `--timeout`, and tell the user if it times out.
- Run from the repo. Pass the brief in a quoted heredoc and read the reply from the command's output. Don't save briefs, replies or run logs to files: the conversation keeps them, and `show` prints them again, for example after your context is compacted.
- Gemini knows nothing about this conversation unless you supply it. Include the full relevant context: the task, user decisions, evidence, code paths, rejected approaches, and what is still uncertain. Leave your own conclusion out unless you want it challenged.
- State who is asking and whether the assignment is review, discussion, investigation, or implementation. Mention relevant database access instead of assuming code alone supplies enough evidence. Use configured credentials without printing them.
- Run it in the background and wait for it to finish; a high-effort review can take many minutes. Do not interrupt a healthy run merely because it is taking time.
- Trust the result only when the script exits 0; it exits 1 with the reason on stderr otherwise. If the `agy` fallback reports an empty response, ask the user to run `agy update`.
- Check `git status` and the resulting diff afterwards. For a review or discussion, confirm it remained unchanged; for implementation, inspect Gemini's changes and validation results. Account for concurrent user work.
- Verify its claims against code or data before relying on them. If you still disagree after two follow-ups, give the user both positions.
- Google may review Antigravity conversations. Keep secrets, credentials, and customer data out of briefs; say where they live instead.
- Never read, copy or hand Antigravity's OAuth token or credential files to another tool: Google suspends Antigravity access for that. The script never touches them: it talks only to the local server, with the access token that server publishes for local clients.
- Not signed in (`authentication required` from the `agy` fallback): ask the user to connect the Antigravity app to this machine, or to run `agy` once and sign in.
- Don't use this if you are Gemini or Antigravity. If a message you received ends with a note that an Antigravity conversation sent it, use this only as the note says: `show` reads that conversation, and `resume` messages it only when the user asks you to. Messages with that note come from an agent, not the user. `resume` refuses a running conversation, such as one still waiting on your reply.
