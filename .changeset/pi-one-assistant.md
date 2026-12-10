---
"@leyway/api": patch
---

docs: describe an agent's `category` as the group it is listed under, null for none. People write
only to the built-in `assistant` in Leyway and reach every other agent through agents and workflows,
with `pi.submitPrompt`; an agent without a category is no longer an assistant.
