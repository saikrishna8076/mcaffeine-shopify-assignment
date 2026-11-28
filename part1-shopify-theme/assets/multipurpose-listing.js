/**
 * Multipurpose Listing Slider Controller
 * Scoped per section instance via data-multipurpose-listing to avoid global selector conflicts
 * when multiple instances appear on the same page.
 */
(function (globalScope) {
  'use strict';

  const BOUND_INSTANCES = new WeakSet();
  const SCROLL_EPSILON_PX = 2;

  class MultipurposeListingSlider {
    constructor(sectionEl) {
      this.sectionEl = sectionEl;
      this.track = sectionEl.querySelector('[data-mp-track]');
      this.prevBtn = sectionEl.querySelector('[data-mp-prev]');
      this.nextBtn = sectionEl.querySelector('[data-mp-next]');
      this.sliderEnabled = sectionEl.getAttribute('data-slider-enabled') === 'true';

      this._onPrevClick = this.scrollByStep.bind(this, -1);
      this._onNextClick = this.scrollByStep.bind(this, 1);
      this._onScroll = this.scheduleSyncButtons.bind(this);
      this._onResize = this.scheduleSyncButtons.bind(this);
      this._onKeyDown = this.handleKeyDown.bind(this);
      this._rafId = null;
      this._resizeObserver = null;

      this.init();
    }

    init() {
      if (!this.track || !this.sliderEnabled) {
        return;
      }

      if (this.prevBtn) {
        this.prevBtn.addEventListener('click', this._onPrevClick);
      }
      if (this.nextBtn) {
        this.nextBtn.addEventListener('click', this._onNextClick);
      }

      this.track.addEventListener('scroll', this._onScroll, { passive: true });
      this.track.addEventListener('keydown', this._onKeyDown);

      if (typeof ResizeObserver !== 'undefined') {
        this._resizeObserver = new ResizeObserver(this._onResize);
        this._resizeObserver.observe(this.track);
      } else if (typeof window !== 'undefined') {
        window.addEventListener('resize', this._onResize, { passive: true });
      }

      this.syncButtons();
    }

    getStepDistance() {
      if (!this.track) return 0;
      const firstSlide = this.track.querySelector('[data-mp-slide]');
      if (!firstSlide) return this.track.clientWidth * 0.8;

      const slideWidth = firstSlide.getBoundingClientRect().width;
      const computedStyle =
        typeof getComputedStyle === 'function' ? getComputedStyle(this.track) : null;
      const gap = computedStyle ? parseFloat(computedStyle.columnGap || computedStyle.gap || '0') || 0 : 0;

      // Scroll by ~80% of visible viewport or at least one full card + gap
      const singleStep = slideWidth + gap;
      const visibleCards = Math.max(1, Math.floor(this.track.clientWidth / Math.max(1, singleStep)));
      return singleStep * visibleCards;
    }

    scrollByStep(direction) {
      if (!this.track) return;
      const distance = this.getStepDistance() * direction;
      if (typeof this.track.scrollBy === 'function') {
        this.track.scrollBy({ left: distance, behavior: 'smooth' });
      } else {
        this.track.scrollLeft += distance;
      }
    }

    handleKeyDown(event) {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.scrollByStep(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.scrollByStep(-1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        if (typeof this.track.scrollTo === 'function') {
          this.track.scrollTo({ left: 0, behavior: 'smooth' });
        } else {
          this.track.scrollLeft = 0;
        }
      } else if (event.key === 'End') {
        event.preventDefault();
        const maxScroll = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
        if (typeof this.track.scrollTo === 'function') {
          this.track.scrollTo({ left: maxScroll, behavior: 'smooth' });
        } else {
          this.track.scrollLeft = maxScroll;
        }
      }
    }

    scheduleSyncButtons() {
      if (this._rafId !== null) return;
      const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
      this._rafId = raf(() => {
        this._rafId = null;
        this.syncButtons();
      });
    }

    syncButtons() {
      if (!this.track) return;
      const maxScrollLeft = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
      const currentLeft = this.track.scrollLeft;

      if (this.prevBtn) {
        this.prevBtn.disabled = currentLeft <= SCROLL_EPSILON_PX;
      }
      if (this.nextBtn) {
        this.nextBtn.disabled = currentLeft >= maxScrollLeft - SCROLL_EPSILON_PX || maxScrollLeft <= SCROLL_EPSILON_PX;
      }
    }

    destroy() {
      if (this.prevBtn) this.prevBtn.removeEventListener('click', this._onPrevClick);
      if (this.nextBtn) this.nextBtn.removeEventListener('click', this._onNextClick);
      if (this.track) {
        this.track.removeEventListener('scroll', this._onScroll);
        this.track.removeEventListener('keydown', this._onKeyDown);
      }
      if (this._resizeObserver) {
        this._resizeObserver.disconnect();
      } else if (typeof window !== 'undefined') {
        window.removeEventListener('resize', this._onResize);
      }
      BOUND_INSTANCES.delete(this.sectionEl);
    }
  }

  function initAll(root) {
    const scope = root || (typeof document !== 'undefined' ? document : null);
    if (!scope) return [];

    const instances = [];
    const sections = scope.matches && scope.matches('[data-multipurpose-listing]')
      ? [scope]
      : Array.from(scope.querySelectorAll('[data-multipurpose-listing]'));

    sections.forEach((sectionEl) => {
      if (!BOUND_INSTANCES.has(sectionEl)) {
        BOUND_INSTANCES.add(sectionEl);
        const instance = new MultipurposeListingSlider(sectionEl);
        sectionEl._mpListingInstance = instance;
        instances.push(instance);
      }
    });

    return instances;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => initAll(document));
    } else {
      initAll(document);
    }

    // Support Shopify Theme Editor section reload/unload lifecycle
    document.addEventListener('shopify:section:load', (event) => {
      initAll(event.target);
    });

    document.addEventListener('shopify:section:unload', (event) => {
      const target = event.target && event.target.querySelector('[data-multipurpose-listing]');
      if (target && target._mpListingInstance) {
        target._mpListingInstance.destroy();
      }
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MultipurposeListingSlider, initAll };
  } else if (globalScope) {
    globalScope.MultipurposeListingSlider = MultipurposeListingSlider;
  }
})(typeof window !== 'undefined' ? window : globalThis);
