# Catalog components

`ProductCatalogGrid` renders the storefront catalog. `ProductCard` and
`ProductQuickView` present products and use shared cart state for add-to-cart.

[ProductCupVisual](ProductCupVisual.tsx) embeds `/viz/product.html` for drinks
in both the card and quick view. Other categories display their icons. The
drink icon stays visible until a same-origin ready reply from that iframe.
After 12 seconds without a reply, the icon stays and the iframe is removed.
The card's quick-view button sits over the visual, and the iframe accepts
no pointer input. [Card](ProductCard.tsx) · [Quick view](ProductQuickView.tsx) ·
[Bridge timing](../../lib/visualizer/bridge.ts)

The API client and cart hook own network requests. Use the canonical BFF
contract types through those boundaries.
