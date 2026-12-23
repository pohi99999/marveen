// How the owner's approval notice looks on Telegram: the gate's block readable, and a long notice whole, in pieces.

// The calendar / sharing gate's block (scripts/hooks/calendar-invite-gate.py) is ASCII-escaped, so a Hungarian title
// reaches the owner as "\u0150szi". On Telegram the block is shown readable; the stored description, which the gate
// compares, is untouched. Decoded: accented European letters, a few typographic marks and emoji. Everything else
// (another script's look-alike letters, invisible and direction characters, line separators) stays escaped, and an
// address line is never decoded.
const GATE_BLOCK_RX = /\[NAPTAR-KAPU OSSZEFOGLALO\]\n[\s\S]*?\n\[\/NAPTAR-KAPU OSSZEFOGLALO\]/g
const ADDRESS_LINE_RX = /^(?:resztvevok|uj resztvevok|eltavolitott resztvevok|cimzett|domain|naptar|fiok): /
// an escaped backslash is matched first, so `\\u00e9` (a literal backslash in the value) is left as it is
const ESCAPE_RX = /\\\\|\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})|\\u([0-9a-f]{4})/g
const READABLE_RX = /^(?:[\u00c0-\u0130\u0132-\u017e]|[\u2013\u2014\u2018\u2019\u201c-\u201e\u2022\u2026\u20ac\u00a7\u00b0\u00ab\u00bb]|\p{Extended_Pictographic})$/u

export function readableGateBlock(text: string): string {
  return text.replace(GATE_BLOCK_RX, (block) => block.split('\n').map((line) => {
    if (ADDRESS_LINE_RX.test(line)) return line
    return line.replace(ESCAPE_RX, (escape: string, high?: string, low?: string, single?: string) => {
      const units = high && low ? [high, low] : single ? [single] : []
      const char = String.fromCharCode(...units.map((u) => parseInt(u, 16)))
      return READABLE_RX.test(char) ? char : escape
    })
  }).join('\n'))
}

/** The Bot API refuses a text over 4096 characters; the rest is room for the outcome line added after the decision. */
export const TELEGRAM_PART_MAX = 3800
export const TELEGRAM_MAX_PARTS = 10

/** The notice in pieces Telegram accepts, cut at line ends where it can. Throws over TELEGRAM_MAX_PARTS: the owner is
 *  never asked about a request that was not shown whole. */
export function telegramParts(text: string, max = TELEGRAM_PART_MAX): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > max) {
    const lineEnd = rest.lastIndexOf('\n', max - 1) + 1
    let cut = lineEnd > max / 2 ? lineEnd : max
    if (/[\ud800-\udbff]/.test(rest[cut - 1])) cut--
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  parts.push(rest)
  if (parts.length > TELEGRAM_MAX_PARTS) {
    // worded as the Bot API's own refusal, so the sender takes it as final and does not repeat it
    throw new Error(`Telegram API 400: the owner notice needs ${parts.length} messages, the limit is ${TELEGRAM_MAX_PARTS}`)
  }
  return parts
}
