import { describe, it, expect } from 'vitest'
import { readableGateBlock, telegramParts, TELEGRAM_MAX_PARTS } from '../web/telegram-notice-parts.js'

const block = (...lines: string[]) => ['[NAPTAR-KAPU OSSZEFOGLALO]', ...lines, '[/NAPTAR-KAPU OSSZEFOGLALO]'].join('\n')

describe('readableGateBlock', () => {
  it('decodes accents, typographic marks and emoji inside the block', () => {
    expect(readableGateBlock(block('cim: "\\u0150szi \\u2013 \\u00e1r: 5 \\u20ac \\ud83d\\udcc5"'))).toBe(block('cim: "Őszi – ár: 5 € 📅"'))
  })
  it('keeps look-alike letters, invisible and direction characters, line separators and lone surrogates escaped', () => {
    for (const c of ['\\u0430', '\\u200b', '\\u202e', '\\u2028', '\\u0085', '\\u00ad', '\\ud83d', '\\u0131', '\\uff41', '\\u05d0']) {
      expect(readableGateBlock(block(`cim: "x${c}y"`))).toBe(block(`cim: "x${c}y"`))
    }
  })
  it('never decodes an address line, a literal backslash, or text outside the block', () => {
    for (const label of ['resztvevok', 'uj resztvevok', 'eltavolitott resztvevok', 'cimzett', 'domain', 'naptar', 'fiok']) {
      expect(readableGateBlock(block(`${label}: "\\u00e1@example.com"`))).toBe(block(`${label}: "\\u00e1@example.com"`))
    }
    expect(readableGateBlock(block('cim: "C:\\\\u00e1"'))).toBe(block('cim: "C:\\\\u00e1"'))
    expect(readableGateBlock('cim: "\\u00e1"')).toBe('cim: "\\u00e1"')
  })
})

describe('telegramParts', () => {
  it('a short notice is one piece; a long one loses nothing and is cut at line ends', () => {
    expect(telegramParts('rövid', 100)).toEqual(['rövid'])
    const text = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n')
    const parts = telegramParts(text, 60)
    expect(parts.join('')).toBe(text)
    expect(parts.every((p) => p.length <= 60)).toBe(true)
    expect(parts.slice(0, -1).every((p) => p.endsWith('\n'))).toBe(true)
  })
  it('one endless line is cut without splitting an emoji', () => {
    const text = 'a' + '📅'.repeat(100)
    const parts = telegramParts(text, 50)
    expect(parts.join('')).toBe(text)
    expect(parts.every((p) => !/[\ud800-\udbff]$/.test(p))).toBe(true)
  })
  it('over the limit it throws, as a refusal that is not repeated', () => {
    expect(telegramParts('a'.repeat(10 * TELEGRAM_MAX_PARTS), 10)).toHaveLength(TELEGRAM_MAX_PARTS)
    expect(() => telegramParts('a'.repeat(10 * TELEGRAM_MAX_PARTS + 1), 10)).toThrow(/Telegram API 400/)
  })
})
