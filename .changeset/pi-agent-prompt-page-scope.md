---
"@leyway/api": minor
---

feat: `renderPiAgentPrompt` takes the scope a person had open as they wrote, as `PiAgentPageScope`
(its label and the codemode expression that reaches it), or null, and ends the prompt with a
`<backoffice-page-scope>` block naming it. `parsePiAgentPrompt` leaves the block out of the text, as
it is for the agent alone. Callers pass the new third argument; null keeps the prompt as before.
