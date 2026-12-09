---
name: code-review
description: Review a change with two other agents for regressions, needless complexity, useless abstractions and pointless future-proofing, and fix what holds up until a round finds nothing. Then exercise the change end to end, in the host browser with screenshots or with test scripts for backend and infra, and give the user steps to validate it. Use when the user asks for a code review or for reviews from other agents.
---

# Code review

Get two independent reviews of a change, fix the findings that hold up, and repeat until a round produces no fixes. Then exercise the change end to end. Report to the user once, at the end.

## Scope

Review what the user names. Otherwise review the uncommitted changes if there are any, else the current branch against its base (`git diff <base>...HEAD`). Give the reviewers the exact diff command, what the change is for, and the user's decisions behind it.

## Reviewers

Use the reviewers the user names. Otherwise use two with separate context:

- one of your own subagents, at high effort, with a fresh context;
- one other agent through its skill (`claude` or `gemini` - each with their highest capable model - `fable` or `neon`), never your own.

If you can't start subagents, use two other agents through their skills. Keep each reviewer's conversation for the whole review: later rounds are follow-ups in it.

## The brief

Tell each reviewer it is reviewing only: no edits, no commits, no changes to application or database state. It may run tests and commands and read logs and data to gather evidence.

Review lens:

- **Regressions**: does the new code break behavior that worked before?
- **Simplicity**: is it the simplest code that does the job?
- **Useless abstractions**: layers, helpers, options or types that earn nothing.
- **Pointless future-proofing**: generality, configuration or extension points for needs nobody has.

Guardrails:

- **No defense in depth.** Don't ask for extra validation, fallbacks, retries, default values or catch-and-continue for cases that are handled elsewhere or haven't happened. Failures should be loud so they get looked at and fixed. Code that swallows, masks or quietly recovers from an error is itself a finding.
- **No invented scenarios.** Each finding needs evidence that the problem happens or would happen on a real path: a code path traced from a real entry point, a failing test or command, or application logs or data. Reviewers may read previous application logs (for example through the `betterstack` or `bugsnag` skills). "What if" without evidence gets dropped.

Ask for each finding as: file and line, the problem, the evidence, and the smallest fix. Ask for "no findings" when there are none.

## Review loop

1. Send the brief to both reviewers in parallel.
2. Check every finding yourself against the code, logs or data before acting on it. Apply the same lens and guardrails: a reviewer's confidence is not evidence. Drop what doesn't pass, and note why.
3. Make the smallest fix for each finding you keep, then run the relevant tests, linters and typechecks.
4. Send each reviewer a follow-up in its conversation: what you fixed, what you dropped and why, and a request to review the updated change with the same lens.
5. Stop when a round leaves nothing that passes the bars. If a reviewer still disputes a dropped finding after two follow-ups, stop arguing and give the user both positions.

## Exercise the change

Once the review loop is clean, use the change the way it will be used. Cover the flows the change touches: the main path, plus empty, error or permission states only where the change touches them.

- **Anything a user can reach in the browser:** use it in the user's host Chrome through the `browser-tools` skill. Read that skill first. If Chrome can't be reached, stop and report the failing stage; don't install a browser in the container.
  - Use the app's dev server and its development login, with test accounts and data.
  - Use one Node script and one connection per flow, in a new tab. Close only the tabs you opened, and `disconnect()` rather than `close()`.
  - For each step: act, wait for the result, and check it in the DOM. Then take a screenshot with `page.screenshot({ path })`. The DOM check decides pass or fail; the screenshot is the user's evidence.
  - Record console errors, failed requests, and responses with status 400 or above.
  - Look at every screenshot before citing it. A spinner, a blank page or an error page shows nothing.
- **Backend or infrastructure only:** write test scripts that exercise the change end to end. Call the endpoints, run the jobs or commands, and check the results in the responses, logs or data. Run them against local or development environments only; anything that would touch production or shared infrastructure goes in the user's validation steps instead.

When a change has both, use the browser for what a user can reach and scripts for the rest.

Keep screenshots and scripts where the user can open and rerun them: in the repo's git-ignored temp folder (the one project instructions name, such as `.dev/tmp`), under `e2e/<feature>/`. Name screenshots `<NN>-<step>.png`. Confirm the folder is ignored with `git check-ignore`; a box's `/tmp` isn't visible on the host. On a re-run, replace the folder rather than adding to it.

A failure here is a finding with evidence. Fix it, put the fix through a review round, and exercise the change again.

Leave committing and pushing to the user unless they asked for it.

## Report

Once everything is done, tell the user:

- the fixes, each with the finding it came from;
- the findings you dropped, with a short reason for each;
- any disagreements still open, with both positions;
- the tests and checks you ran and their results;
- each browser flow or test script, pass or fail, with its screenshots or output: the path and a line on what each shows, plus any console errors or failed requests;
- **Validate it yourself:** numbered steps, starting with setup (URL, account, data, flags). Give what to click, type or run and what the user should see at each step, matching the screenshots or script output. Include how to reach the error case when the change handles one;
- what you didn't exercise, and why;
- how many rounds it took, and each reviewer's conversation name and id.
