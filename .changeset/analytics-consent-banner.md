---
"@leyway/design-system": minor
---

feat: `LandingAnalyticsConsent` is a bar along the bottom of the page that asks for analytics
cookies, in English and Dutch. While it is open the page does not scroll: each attempt lifts the bar
in proportion and lets it fall back. `CookieSettingsProvider` lets `LandingFooter` show a "Cookie
settings" link that reopens it; without the provider the footer shows none. `LandingBookACall` moves
into the bar's right end while it is open, or just above it on a phone.
