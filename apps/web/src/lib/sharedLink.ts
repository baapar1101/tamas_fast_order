/** What a chat app or a sentence leaves stuck to the end of a link: WhatsApp's bold star, closing punctuation, invisible marks. */
const STRAY_TAIL = /[*,،؛;!؟)\]>»"'”’\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\s]+$/u;

function trimTail(part: string): string {
  let text: string;
  try {
    text = decodeURIComponent(part);
  } catch {
    return part;
  }
  const clean = text.replace(STRAY_TAIL, '');
  if (clean === text) return part;
  // Cut the same characters off the encoded form, so the rest of the address stays exactly as it was.
  let end = part.length;
  while (end > 0) {
    end -= 1;
    try {
      if (decodeURIComponent(part.slice(0, end)) === clean) return part.slice(0, end);
    } catch {
      // In the middle of an encoded character; keep cutting.
    }
  }
  return '';
}

/**
 * The address a shared link meant, or null when it is already clean. A link sent
 * as «*https://tamasmarket.com/prices*» opens as /prices*, which is no page, so
 * the visitor used to land on the home page. Only the ends of the path and the query
 * are touched (Instagram adds its own query after the star).
 */
export function cleanSharedLink({ pathname, search, hash }: { pathname: string; search: string; hash: string }): string | null {
  if (hash) return null;
  const path = trimTail(pathname) || '/';
  const query = search ? trimTail(search) : '';
  return path === pathname && query === search ? null : path + (query === '?' ? '' : query);
}
