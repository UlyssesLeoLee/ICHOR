/** ATS-219 — parse the P0 requirement keys from the docs/02 tables. Pure. */
export function parseP0(markdown) {
  const text = String(markdown).replace(/\r\n/g, '\n');
  const keys = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\|\s*((?:FR|NFR)-\d{3})\s*\|/);
    if (!m) continue;
    if (!/\|\s*P0\s*\|/.test(line)) continue;
    keys.push(m[1]);
  }
  return [...new Set(keys)].sort();
}