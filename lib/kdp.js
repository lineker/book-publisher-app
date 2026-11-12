// KDP print-spec rules, as a single source of truth.
// Source: https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6 (trim size, bleed, margins).

// Minimum outside margin (top/bottom/outer), no-bleed interiors.
export const MIN_OUTSIDE_MARGIN_IN = 0.25;

// Absolute page-count limits for a paperback interior.
export const MIN_PAGES = 24;
export const MAX_PAGES = 828;

// Minimum inside (gutter) margin grows with page count.
// Each entry: [maxPagesInclusive, minGutterInches].
const GUTTER_TABLE = [
  [150, 0.375],
  [300, 0.5],
  [500, 0.625],
  [700, 0.75],
  [828, 0.875],
];

/**
 * Minimum inside/gutter margin required by KDP for a given page count.
 * @param {number} pages total interior page count
 * @returns {number} minimum gutter in inches
 */
export function minGutterForPages(pages) {
  for (const [maxPages, gutter] of GUTTER_TABLE) {
    if (pages <= maxPages) return gutter;
  }
  return GUTTER_TABLE[GUTTER_TABLE.length - 1][1];
}

/**
 * Check a planned book against KDP's trim/margin/page-count rules and return human-readable
 * warnings (empty array === compliant). Does not block generation; the UI surfaces these.
 *
 * @param {object} p
 * @param {number} p.pages      total interior page count (images + blanks)
 * @param {number} p.marginIn   chosen outside margin (in)
 * @param {number} p.gutterIn   chosen inside/gutter margin (in)
 * @returns {string[]}
 */
export function complianceWarnings({ pages, marginIn, gutterIn }) {
  const warnings = [];

  if (pages > 0 && pages < MIN_PAGES) {
    warnings.push(
      `This book is ${pages} page${pages === 1 ? '' : 's'}, but KDP paperbacks need at least ${MIN_PAGES}. Add more images (or blank pages) before publishing.`
    );
  }
  if (pages > MAX_PAGES) {
    warnings.push(`This book is ${pages} pages, over KDP's ${MAX_PAGES}-page maximum for a paperback.`);
  }

  if (marginIn < MIN_OUTSIDE_MARGIN_IN) {
    warnings.push(
      `Outside margin ${marginIn}" is below KDP's ${MIN_OUTSIDE_MARGIN_IN}" minimum (no bleed). Art near the edge may be trimmed off.`
    );
  }

  const requiredGutter = minGutterForPages(pages);
  if (gutterIn < requiredGutter) {
    warnings.push(
      `Gutter ${gutterIn}" is below KDP's ${requiredGutter}" minimum for a ${pages}-page book. Art near the spine may be lost in the binding.`
    );
  }

  return warnings;
}
