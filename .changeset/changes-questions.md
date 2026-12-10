---
'@pikku/addon-changes-cli': patch
---

`pikku changes` has project-level questions:

- `pikku changes question add|list` file and list questions only the site owner can answer; a change names the questions it waits on with `file --waits-on` (or `waitsOn` in a `--plan`), and `show` prints them with the answer or `open`.
- A change is held back by `next`, `wait` and `claim` only while a question it waits on is open and has no `--recommended` answer.
- Only a person answers, in Studio, through the `answerQuestion` RPC; `pikku changes question answer` refuses.
- Against a backend without the question methods, `question list` is empty and `question add --waits-on` posts an "Open question:" line on the change.
