// Mirror the native log search's ASCII folding without changing UTF-16
// offsets (lowercasing the whole string can change its length).
function fold(code: number) {
  return code >= 65 && code <= 90 ? code + 32 : code;
}

/** Literal, overlapping hits in the bounded text returned by read_saved_log. */
export function previewMatches(text: string, query: string, matchCase: boolean) {
  if (!query || query.length > text.length) return new Uint32Array();

  // KMP keeps even a long repeated pattern in a 1 MB run of identical bytes
  // linear. Retain only offsets, never a string or DOM node per hit.
  const pattern = new Uint16Array(query.length);
  const prefix = new Uint32Array(query.length);
  for (let i = 0, length = 0; i < query.length; i++) {
    const code = query.charCodeAt(i);
    pattern[i] = matchCase ? code : fold(code);
    if (!i) continue;
    while (length && pattern[i] !== pattern[length]) length = prefix[length - 1];
    if (pattern[i] === pattern[length]) length++;
    prefix[i] = length;
  }

  const offsets = new Uint32Array(text.length - query.length + 1);
  let count = 0;
  for (let i = 0, length = 0; i < text.length; i++) {
    const code = matchCase ? text.charCodeAt(i) : fold(text.charCodeAt(i));
    while (length && code !== pattern[length]) length = prefix[length - 1];
    if (code === pattern[length]) length++;
    if (length === pattern.length) {
      offsets[count++] = i + 1 - length;
      length = prefix[length - 1];
    }
  }
  return offsets.subarray(0, count);
}
