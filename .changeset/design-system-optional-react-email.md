---
"@leyway/design-system": minor
---

fix: `react-email` is now an optional peer dependency, so installing the design system no longer
pulls in the React Email CLI; if you import `brand/transactional-email`, install `react-email`
yourself.
