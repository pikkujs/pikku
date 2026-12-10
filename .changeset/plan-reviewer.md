---
'@pikku/harness': patch
---

`piPlanReviewer` reviews a site plan against the planning rules with one Pi turn (no tools, no skills, nothing from the folder it runs in), and `planReviewHandler` serves it as the endpoint `PIKKU_PLAN_REVIEW_URL` names: POST `{question, context}`, answered `{problems}`.
