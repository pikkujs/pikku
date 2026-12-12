---
type: decision
title: Project questions live in the changes queue, only unrecommended ones block, and only a person answers
description: Questions are a top-level array in pikku-changes.json that changes wait on by id; a change is held back only by an open question with no recommended answer, and answerQuestion accepts only a person session
tags: changes, questions, queue, studio
---

# Project questions live in the changes queue, only unrecommended ones block, and only a person answers

Questions only the site owner can answer (payment provider, who reads sensitive answers, whether
to build a member area) are structured records in the queue store, so Studio and the AI use the
same tool. They replaced the "Open question: ..." lines in change bodies, which are still written
by the website intake's evidence check (`@pikku/harness/intakes/website`), which now names unsupported
evidence as findings to the planner at the intake; dropping the "Open question" convention is a follow-up.

**Shape.** `Store.questions` in `src/lib/changes-local.ts` holds
`{ id, text, recommended?, options?, answer?, answeredBy?, answeredAt?, createdAt }`, `id` a short
kebab slug. A change has `waitsOn?: string[]` of question ids, carried like `dependsOn` (filing,
`--plan`, `updateChange`). A store written before questions existed has no `questions`; `migrate`
fills in `[]`. The RPC methods are `askQuestion`, `listQuestions` and `answerQuestion`
(`src/lib/types.ts`). `askQuestion` refuses an existing id and a near-duplicate text: after
dropping punctuation and one- or two-letter words, the same words or at least 80% of the union's
words shared (`nearDuplicate` in `src/lib/questions.ts`).

**Why the queue and not files in git.** A changeset worktree branches from develop when it is
claimed, so a question committed to develop afterwards is invisible to a builder already running.
The queue file lives in git's common dir and is shared live by every worktree, and an answer is
visible to them at once, with no commit per answer.

**Blocking.** `blocks` in `src/lib/questions.ts` is the one statement of the rule: a question holds
back the changes that wait on it only while it is open and has no `recommended` answer. A question
with a recommended answer never blocks; builders proceed on it and cite its id in
`done --note`. The local `claimChanges` refuses a named blocked change (409) and leaves blocked
changes out of an unnamed claim; `next` and `wait` skip them.

**Only a person answers.** `answerQuestion` accepts an answer only when `answeredBy` is
`person:<name>`, which a Studio person session sets when Studio calls the RPC directly. The CLI
does not expose answering: `pikku changes question answer` only prints that answers come from a
person in Studio, and there is no `--person` flag. This is a convention between Studio and the
local handler, not authentication: anything that can call the RPC can write that prefix.

**Backends without the methods.** A backend that throws 501, 405 or "not supported" for these
names is treated as having no questions: `question list` and `show` show none, and `question add`
posts an "Open question: ..." line on the threads of the changes named with `--waits-on`. A 404 is
not read as unsupported, because it also means no such change.

**What this rules out:** a file per question, a `kind` field, a git commit per answer, and an
agent answering its own question.
