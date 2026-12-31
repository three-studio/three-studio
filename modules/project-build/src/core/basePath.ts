/* Where a build will be served from: the base its page is written with. */

/**
 * What `<base href>` will carry, or `''` when the page should get no tag.
 *
 * The trailing slash is not cosmetic: `/games/demo` resolves `assets/x.png` to
 * `/games/assets/x.png`, one level too high. It is added rather than demanded
 * of the author — Vite's own `base` enforces the same rule for the same reason.
 *
 * `.`, `./` and `''` all say "relative to the document", which is what the page
 * already does with no tag at all. They collapse to `''` so the output stays
 * byte for byte what it was before this field existed, and so the dialog can
 * show the author that the three are one thing.
 */
export function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '.' || trimmed === './') return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

/**
 * Why this base cannot be written, or `null` when it can.
 *
 * `?` and `#` are refused because normalizing would run straight through them:
 * `http://host/app?v=1` would become `http://host/app?v=1/`, a request for a
 * path that does not exist. Quotes, angle brackets and whitespace are refused
 * because the value ends up inside an HTML attribute — escaped, they would
 * produce a quietly broken URL instead of a message the author can read.
 */
export function basePathProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (trimmed.includes('?') || trimmed.includes('#')) {
    return 'A base URL cannot carry a query or a fragment; it is a folder, not a request.';
  }
  if (/["'<>`\s]/.test(trimmed)) {
    return 'A base URL cannot contain spaces, quotes or angle brackets.';
  }
  return null;
}
