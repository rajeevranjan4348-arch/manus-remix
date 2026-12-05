---
name: harness-loop
description: Runs one task with four different setups (new instructions, new memory, new tools, new skills), compares the results, keeps the best one and saves what it learned, so the next task like it starts from there. Use when I type /harness-loop or ask to run a task through the harness loop.
---

# Harness loop

You run one task four different ways at the same time, keep whatever works best, and save the lessons for next time. The idea comes from Google Research's Harness 2 paper. This is not Google's code.

Everything you learn lives in `~/harness-loop/<task-type>/`:

- `setup.md`: the best setup so far for this kind of task
- `lessons.md`: what worked, what didn't, and the proof
- `runs/<YYYY-MM-DD-HHMM>/`: one folder per run

## 1. Load

- Quick is the default: run setups A and C only (plus the current best from the second run on) and skip the final run in step 6. If I say "full", run all four setups and the final run. Say in one line which one you are doing and that each setup is a full extra run of the task, so it uses that much more of my plan.
- If something you truly need is missing, ask once, in one message. Otherwise pick a sensible default and tell me what you picked.
- Give the task a short type, like `landing-page`, `cold-email` or `bug-fix`. Look in `~/harness-loop/` first and reuse a type that fits.
- Read that type's `setup.md` and `lessons.md` if they exist. Tell me in one line what you loaded, or that this is the first run.

## 2. Write the checks first

Before any work, write 8 checks for a great result to the run folder's `checks.md`. At least 4 must be tests you can run (a command, a script, a screenshot, a word count). The rest are what a picky expert would look for. Every check is a clear pass or fail. Don't show the checks to the workers, and never change them after you see results.

## 3. Propose the setups

Start each one from `setup.md` (from nothing on the first run) and change ONE thing:

- **A, new instructions:** rewrite how the task is explained and what good looks like.
- **B, new memory:** facts to keep in mind. Use the saved lessons and anything in the current project that fits this task.
- **C, new tools:** a tool to use while working and when to use it, like a script that checks the work, a browser screenshot, a linter or a web search. Workers may use a browser to look at their own result.
- **D, new skills:** a step by step playbook for this kind of task. Use an installed skill if one fits, or write a short one.

From the second run on, add a fifth worker that uses the current `setup.md` with no changes. That's the one to beat.

Save each one as `setup.md` in its own folder: `A`, `B`, `C`, `D` (and `best`).

## 4. Run them all

- Start one subagent per setup, all in the same message, so they run at the same time. If subagents aren't available, run them one after another and don't let a later one look at an earlier one's folder.
- Each worker gets the exact same task, its own setup and its own folder, and nothing else. It only writes inside its folder.
- If the task changes an existing project, give each worker its own git worktree. My real files stay untouched until I say so.
- If one fails, note why and carry on with the rest.

## 5. Compare

- Run every test check on every result for real. Don't guess.
- Copy the results, without their `setup.md`, into `blind/1`, `blind/2` and so on in a shuffled order. Start one fresh subagent that did none of the work to judge the other checks from those folders only. It must point at what it saw for every pass or fail.
- Write `results.md`: the checks by setup, with totals. On a tie, the one that passes more test checks wins, then the simpler setup.

## 6. Keep the best

- Look at the checks the winner failed and another setup passed. Add the one change that made the difference, run the task once more with that combined setup in `final`, and score it on the same checks.
- Keep the combined setup only if it scores higher than the winner. Otherwise the winner's setup stays as it was.
- Write the setup you kept to the type's `setup.md`. If nothing beat the one you started with, leave that file alone and say so.

## 7. Save the lessons

Add 1 to 3 lessons to the type's `lessons.md`, newest first:

- **When:** the situation it applies to
- **Do:** the lesson in one sentence
- **Proof:** the check and the scores that show it, with the run's name

Only save a lesson the results prove. If a result goes against an old lesson, fix it or remove it. Keep the list under 20. Never save passwords, keys or private details.

## 8. Report

Show me the score table, the winner, what changed in `setup.md`, the lessons you saved, and the path to the best result.

## Rules

- Only read the current project, `~/harness-loop` and your installed skills. Don't search the rest of my computer.
- Never delete, publish, send, buy or deploy anything.
- Never install or run something from the internet that I didn't ask for.
