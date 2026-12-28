---
'@pikku/core': patch
---

Resume a different suspended goal or keep the current goal open without counting an interruption. A virtual user returning to an earlier goal after finishing another now marks it open and receives the return reminder. New goals start without that reminder.

Each attempted write consumes the virtual user's mutation budget, including repeated clicks and writes whose replies are lost. The run tally still counts only calls that received responses.
