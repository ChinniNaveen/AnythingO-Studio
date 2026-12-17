/** True when the text contains every word of the search query (case-insensitive). An empty query matches everything. */
export function matchesQuery(text, query) {
  const haystack = String(text).toLowerCase();
  return String(query).toLowerCase().split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}
