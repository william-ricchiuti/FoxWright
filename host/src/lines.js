/**
 * Splits a socket's text into lines. An upload is one line of up to tens of megabytes that arrives
 * in small pieces: they are kept apart and only the newest one is searched, so the time it takes
 * grows with the size of the line and not with its square.
 */
export function lineSplitter() {
  let parts = []; // the pieces of the line that hasn't ended yet
  const s = {
    length: 0, // characters of that unfinished line
    /** Add text; calls onLine for every complete line until it returns false. */
    push(text, onLine) {
      let from = 0;
      for (let nl; (nl = text.indexOf('\n', from)) >= 0; from = nl + 1) {
        parts.push(text.slice(from, nl));
        const line = parts.length === 1 ? parts[0] : parts.join('');
        s.clear();
        if (line.trim() && onLine(line) === false)
          return;
      }
      if (from < text.length) {
        parts.push(from ? text.slice(from) : text);
        s.length += text.length - from;
      }
    },
    clear() {
      parts = [];
      s.length = 0;
    },
  };
  return s;
}
