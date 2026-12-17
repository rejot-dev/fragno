---
"@leyway/api": patch
---

feat: a Marketplace listing shows its latest release's pictures. `marketplaceListingMediaSchema`
names a release's icon and screenshots, each with alt text, as `.png`, `.jpg`, or `.webp` files
under `.marketplace/`; published listings carry them as `media`, and `MARKETPLACE_NO_MEDIA` is what
a listing without pictures has.
