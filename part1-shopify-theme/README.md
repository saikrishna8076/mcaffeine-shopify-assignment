# Part 1 — Shopify Theme & Frontend (`multipurpose-listing`)

A reusable Shopify Online Store 2.0 theme section and modular snippet suite supporting **Products**, **Collections**, **Blog Articles**, and **Pages** in either a responsive horizontal slider or multi-column grid.

---

## 1. File Structure

```text
part1-shopify-theme/
├── assets/
│   ├── multipurpose-listing.css    # Scoped responsive CSS, grid/slider modes, placeholders
│   └── multipurpose-listing.js     # Instance-scoped vanilla JS slider & keyboard controller
├── sections/
│   └── multipurpose-listing.liquid # Main section + Theme Editor JSON schema
├── snippets/
│   ├── card-product.liquid         # Product card (image, price, compare-at price, metafields)
│   ├── card-collection.liquid      # Collection card (image, title, description, metafields)
│   ├── card-article.liquid         # Blog article card (image, title, published date, excerpt)
│   └── card-page.liquid            # Page card (title, optional featured image, excerpt)
├── templates/
│   └── index.example.json          # Example OS 2.0 JSON template showing 4 simultaneous instances
├── tests/
│   └── verify-theme.js             # Automated schema, snippet, accessibility & JS slider tests
└── README.md
```

---

## 2. Installation into a Shopify Theme

1. Open your Shopify development store Admin → **Online Store** → **Themes**.
2. Click **Edit code** on your OS 2.0 theme (or use `shopify theme dev` via Shopify CLI).
3. Copy:
   - `sections/multipurpose-listing.liquid` → `sections/`
   - `snippets/card-*.liquid` → `snippets/`
   - `assets/multipurpose-listing.css` & `assets/multipurpose-listing.js` → `assets/`
4. Open the **Theme Editor** (**Customize**), click **Add section**, and choose **Multipurpose Listing**.
5. Reference [templates/index.example.json](./templates/index.example.json) to see how multiple instances (one per content type) are wired cleanly in JSON templates.

---

## 3. Metafield Definitions & Dynamic Sources Setup

### Product Metafields (Shopify Admin → Settings → Custom data → Products)
Create these definitions so `snippets/card-product.liquid` renders additional attributes automatically:
1. **Highlight Badge**
   - Namespace & key: `custom.highlight_badge`
   - Type: `Single line text`
   - Example value on a test product: `"Bestseller"` or `"Vegan"`
2. **Short Subtitle**
   - Namespace & key: `custom.short_subtitle`
   - Type: `Single line text`
   - Example value on a test product: `"Energizing Arabica Coffee Formula"`
3. *(Optional for Dynamic Sources)* **Related Products**
   - Namespace & key: `custom.related_products`
   - Type: `Product` (List of products)
   - Bind to the section's `product_list` setting in a Product template using the Theme Editor **Dynamic source** (database) icon.

### Collection Metafields (Shopify Admin → Settings → Custom data → Collections)
1. **Promo Tagline**
   - Namespace & key: `custom.promo_tagline`
   - Type: `Single line text`
   - Example value on a test collection: `"Up to 20% Off Bundles"`

### Page Metafields (Optional)
1. **Featured Image**
   - Namespace & key: `custom.featured_image`
   - Type: `File` (Image)
   - Because Shopify's native `page` object does not include a built-in `.image` property, `card-page.liquid` checks `block.settings.custom_image` first and falls back to `page.metafields.custom.featured_image.value`.

---

## 4. Architecture & Design Decisions

### Handling All Four Content Types & Dynamic Sources
- **Products**: Accepts `product_list` (supports Dynamic Sources such as `product.metafields.custom.related_products`) with fallback to a `collection` picker.
- **Collections**: Uses `collection_list` (supports Dynamic Sources and manual multi-collection selection).
- **Blog Articles**: Uses the `blog` picker and renders `blog.articles` with semantic `<time datetime="...">` dates and truncated excerpts.
- **Pages**: Shopify has no native `page_list` input type in section schemas. To provide a smooth merchant experience, the section supports **Page Item blocks** (allowing multiple pages plus optional custom image/excerpt overrides), with fallback to a **Navigation Menu (`link_list`)** containing page links, or a **single `page` picker**.

### Multi-Instance JavaScript Isolation
- Every section root carries `data-multipurpose-listing` and `data-section-id="{{ section.id }}"`.
- `multipurpose-listing.js` queries controls exclusively inside `this.sectionEl.querySelector(...)` and tracks initialized elements in a `WeakSet`, eliminating global selector collisions and duplicate event listeners when multiple sections appear on the same page.
- Listens to `shopify:section:load` and `shopify:section:unload` so the Shopify Theme Editor re-initializes controls cleanly without memory leaks.

### Handling Unavailable, Unpublished, or Missing Content
- Unpublished or non-existent resources evaluate to `blank` in Liquid and are skipped before rendering or counting.
- Missing images render Shopify `placeholder_svg_tag` graphics (or an inline page icon SVG for pages) inside the same fixed aspect-ratio container to prevent Cumulative Layout Shift (CLS).
- When `items_count == 0`, storefront visitors see nothing (no broken empty boxes), while merchants inside `request.design_mode` (Theme Editor) see an informative configuration prompt.
- Products with `product.available == false` render an explicit `"Sold out"` badge without breaking card alignment.

### Image Optimization, Performance & Maintainability
- Uses Shopify's `image_url: width: 900 | image_tag` with `loading: 'lazy'`, responsive `widths: '240, 360, 540, 720, 900'`, and `sizes` matching desktop/tablet/mobile columns.
- CSS uses custom properties (`--mp-bg`, `--mp-text`, `--mp-cols-desktop`, `--mp-mobile-view`, `--mp-gap`) scoped under `.mp-listing`, avoiding global resets.
- `overflow-x: clip` on `.mp-listing` and native CSS `scroll-snap-type: x mandatory` on the track guarantee smooth mobile horizontal swiping with zero page-level horizontal overflow.

---

## 5. Verification & Known Limitations

Run the automated theme verification script (requires Node.js):
```bash
node tests/verify-theme.js
```

### Known Limitations
1. Shopify does not support a native `page_list` schema input, so multi-page listing uses repeatable `page_item` blocks or a `link_list` menu.
2. Live rendering of Liquid objects (`product`, `collection`, `blog`, `page`) requires a Shopify store or `shopify theme dev` preview environment; the local Node script validates the schema JSON, snippet contracts, accessibility attributes, and JS slider controller behavior.
