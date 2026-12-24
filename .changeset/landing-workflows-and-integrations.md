---
"@leyway/design-system": minor
---

feat!: the landing page gains `LandingWorkflows`, a timeline of a request becoming a workflow and
running, `LandingIntegrations`, the supported integrations by category, and `LandingReveal`, which
brings a part of the page in as it is first scrolled to. `LandingHowItWorks` is three cards on the
screen surface, with a hub that shows the ways to reach the assistant. `LandingHeader` is taller,
marks the current docs link, and casts a light shadow; `LandingFooter` shows the Dutch flag. The
hero's copy is centered, and the homepage no longer lists the cases.

Breaking: `LandingHomeSections` now requires `preview`, the dashboard preview shown under the hero,
and `integrations`, the list `LandingIntegrations` shows. `LandingGetStarted` no longer takes
`customerLogos`, and `LandingCustomerId` is gone: the homepage no longer shows customers' logos.
