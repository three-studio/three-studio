/**
 * The page with `tag` first in its `<head>`, or `null` when it has none: an
 * export's `<base>`, or a script whoever serves a game adds to its page. First,
 * because a `<base>` governs only the URLs after it, and a classic script there
 * runs before anything the page goes on to load.
 */
export function insertIntoHead(html: string, tag: string): string | null {
  if (!/<head[^>]*>/i.test(html)) return null;
  // A replacer function, not a replacement string: `String.replace` reads `$&`,
  // "$`", `$1` and friends out of a string, so a tag carrying `$1` would be
  // written back with a captured group in place of itself.
  return html.replace(
    /<head([^>]*)>/i,
    (_match, attributes: string) => `<head${attributes}>\n    ${tag}`,
  );
}
