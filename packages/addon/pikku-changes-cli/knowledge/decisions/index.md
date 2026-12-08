---
type: overview
title: Decisions
description: Rules chosen in the pikku changes commands, and what each one rules out
---

# Decisions

A rule that was chosen, and what it rules out.

<!-- pikku:knowledge-index -->
- [A clone is not done while its files hold the original's text](a-clone-is-not-done-while-it-holds-the-originals-text.md) — pikku changes done refuses a website clone whose apps, packages or db files hold a sentence from the reference's content JSON
- [The plan judge is an external HTTP endpoint that receives the changeset and a bearer token](plan-judge-is-an-external-endpoint-given-the-changeset.md) — Changesets that need a judgement are sent to the URL in PIKKU_PLAN_JUDGE_URL with the token from PIKKU_PLAN_JUDGE_TOKEN, and a failing judge is read as needing a plan
- [Project questions live in the changes queue, only unrecommended ones block, and only a person answers](questions-live-in-the-queue-and-only-a-person-answers.md) — Questions are a top-level array in pikku-changes.json that changes wait on by id; a change is held back only by an open question with no recommended answer, and answerQuestion accepts only a person session
<!-- /pikku:knowledge-index -->
