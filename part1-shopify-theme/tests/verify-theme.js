const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { MultipurposeListingSlider, initAll } = require('../assets/multipurpose-listing.js');

const ROOT = path.resolve(__dirname, '..');

function verifyFilesExist() {
  const required = [
    'sections/multipurpose-listing.liquid',
    'snippets/card-product.liquid',
    'snippets/card-collection.liquid',
    'snippets/card-article.liquid',
    'snippets/card-page.liquid',
    'assets/multipurpose-listing.css',
    'assets/multipurpose-listing.js',
    'templates/index.example.json',
    'README.md',
  ];

  for (const rel of required) {
    const fullPath = path.join(ROOT, rel);
    assert.ok(fs.existsSync(fullPath), `Missing required file: ${rel}`);
  }
  console.log('[PASS] All required Part 1 theme files exist.');
}

function verifySectionSchema() {
  const liquid = fs.readFileSync(path.join(ROOT, 'sections/multipurpose-listing.liquid'), 'utf8');
  const match = liquid.match(/\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/);
  assert.ok(match, 'Could not find {% schema %} block in multipurpose-listing.liquid');

  const schema = JSON.parse(match[1]);
  assert.strictEqual(schema.name, 'Multipurpose Listing');

  const settingIds = new Set(schema.settings.map((s) => s.id));
  const expectedIds = [
    'content_type',
    'heading',
    'subheading',
    'product_list',
    'collection',
    'collection_list',
    'blog',
    'max_items',
    'desktop_columns',
    'mobile_cards_per_view',
    'card_spacing',
    'enable_slider',
    'show_navigation_arrows',
    'background_color',
    'text_color',
    'show_view_all',
    'cta_text',
    'cta_url',
  ];

  for (const id of expectedIds) {
    assert.ok(settingIds.has(id), `Missing schema setting: ${id}`);
  }

  const contentTypeSetting = schema.settings.find((s) => s.id === 'content_type');
  const optionValues = contentTypeSetting.options.map((o) => o.value);
  assert.deepStrictEqual(optionValues, ['products', 'collections', 'articles', 'pages']);

  // Verify all 4 snippets are rendered in Liquid
  assert.ok(liquid.includes("render 'card-product'"));
  assert.ok(liquid.includes("render 'card-collection'"));
  assert.ok(liquid.includes("render 'card-article'"));
  assert.ok(liquid.includes("render 'card-page'"));

  // Verify design_mode empty-state handling
  assert.ok(liquid.includes('request.design_mode'));

  console.log('[PASS] Section schema JSON is valid and supports all 4 content types & settings.');
}

function verifySnippetsAndCss() {
  const snippets = [
    'snippets/card-product.liquid',
    'snippets/card-collection.liquid',
    'snippets/card-article.liquid',
    'snippets/card-page.liquid',
  ];

  for (const rel of snippets) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(content.includes('<article'), `${rel} must use semantic <article>`);
    assert.ok(content.includes("loading: 'lazy'"), `${rel} must lazy-load images`);
    assert.ok(content.includes('alt:'), `${rel} must provide alt text`);
  }

  const productSnippet = fs.readFileSync(path.join(ROOT, 'snippets/card-product.liquid'), 'utf8');
  assert.ok(productSnippet.includes('compare_at_price'), 'card-product must support compare_at_price');
  assert.ok(productSnippet.includes('product.metafields.custom.'), 'card-product must read custom metafields');

  const collectionSnippet = fs.readFileSync(path.join(ROOT, 'snippets/card-collection.liquid'), 'utf8');
  assert.ok(collectionSnippet.includes('collection.metafields.custom.'), 'card-collection must read custom metafields');

  const css = fs.readFileSync(path.join(ROOT, 'assets/multipurpose-listing.css'), 'utf8');
  assert.ok(css.includes('overflow-x: clip'), 'CSS must prevent page-level horizontal overflow');
  assert.ok(css.includes('scroll-snap-type: x mandatory'), 'CSS must enable horizontal snap scrolling');

  const templateJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'templates/index.example.json'), 'utf8')
  );
  assert.strictEqual(Object.keys(templateJson.sections).length, 4);

  console.log('[PASS] Snippets, metafields, lazy-loading, CSS overflow guards, and example template verified.');
}

function verifyMultiInstanceJs() {
  function createMockSection(scrollWidth, clientWidth) {
    const listeners = {};
    const prevBtn = {
      disabled: false,
      addEventListener(ev, fn) { listeners[`prev:${ev}`] = fn; },
      removeEventListener() {},
    };
    const nextBtn = {
      disabled: false,
      addEventListener(ev, fn) { listeners[`next:${ev}`] = fn; },
      removeEventListener() {},
    };
    const slide = {
      getBoundingClientRect: () => ({ width: 250 }),
    };
    const track = {
      scrollLeft: 0,
      scrollWidth,
      clientWidth,
      addEventListener(ev, fn) { listeners[`track:${ev}`] = fn; },
      removeEventListener() {},
      querySelector(sel) { return sel === '[data-mp-slide]' ? slide : null; },
      scrollBy({ left }) {
        this.scrollLeft = Math.max(0, Math.min(this.scrollWidth - this.clientWidth, this.scrollLeft + left));
      },
      scrollTo({ left }) {
        this.scrollLeft = left;
      },
    };

    const sectionEl = {
      getAttribute(attr) {
        return attr === 'data-slider-enabled' ? 'true' : null;
      },
      querySelector(sel) {
        if (sel === '[data-mp-track]') return track;
        if (sel === '[data-mp-prev]') return prevBtn;
        if (sel === '[data-mp-next]') return nextBtn;
        return null;
      },
      _track: track,
      _prevBtn: prevBtn,
      _nextBtn: nextBtn,
      _listeners: listeners,
    };

    return sectionEl;
  }

  const s1 = createMockSection(1200, 600);
  const s2 = createMockSection(600, 600); // Fits without scrolling

  const scope = {
    matches: () => false,
    querySelectorAll: () => [s1, s2],
  };

  const instances = initAll(scope);
  assert.strictEqual(instances.length, 2, 'Should initialize two independent slider instances');

  // Re-running initAll on same scope must not double-bind
  const secondRun = initAll(scope);
  assert.strictEqual(secondRun.length, 0, 'WeakSet must prevent duplicate event binding');

  // Instance 1 starts at 0 -> prev disabled, next enabled
  assert.strictEqual(s1._prevBtn.disabled, true);
  assert.strictEqual(s1._nextBtn.disabled, false);

  // Instance 2 cannot scroll -> both disabled
  assert.strictEqual(s2._prevBtn.disabled, true);
  assert.strictEqual(s2._nextBtn.disabled, true);

  // Clicking next on s1 updates only s1, not s2
  s1._listeners['next:click']();
  s1._mpListingInstance.syncButtons();
  assert.ok(s1._track.scrollLeft > 0, 'Section 1 track should scroll forward');
  assert.strictEqual(s2._track.scrollLeft, 0, 'Section 2 track must remain isolated');

  console.log('[PASS] Multi-instance slider JS works independently without duplicate binding.');
}

verifyFilesExist();
verifySectionSchema();
verifySnippetsAndCss();
verifyMultiInstanceJs();
console.log('All Part 1 verification checks passed.');
