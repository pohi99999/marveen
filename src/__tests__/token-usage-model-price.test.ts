// Token usage prices. The table and its lookup live in the classic-script web/app.js, so the block is lifted out of
// the file and run on its own.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../web/app.js'), 'utf-8')
const START = APP.indexOf('const TU_MODEL_PRICING = {')
const END = APP.indexOf('\n}\n', APP.indexOf('function tuCalcCostUSD(')) + 3

type Cost = (input: number, output: number, cacheRead: number, cacheWrite: number, model: string) => number
const cost = new Function(APP.slice(START, END) + 'return tuCalcCostUSD')() as Cost

const M = 1_000_000
/** What one million tokens of each kind cost, the way the page computes it. */
const perMillion = (model: string) => ({
  in: cost(M, 0, 0, 0, model),
  out: cost(0, M, 0, 0, model),
  cacheRead: cost(0, 0, M, 0, model),
  cacheWrite: cost(0, 0, 0, M, model),
})

describe('token usage price per model', () => {
  // Official pricing page, read 2026-12-22.
  it('Opus 5.5 has its own price, not the Opus 5 prefix price', () => {
    const want = { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 }
    expect(perMillion('claude-opus-5-5')).toEqual(want)
    expect(perMillion('claude-opus-5-5[1m]')).toEqual(want)
  })
  it('Sonnet 5.5 cache reads cost 0.10 USD per million', () => {
    expect(perMillion('claude-sonnet-5-5')).toEqual({ in: 2, out: 10, cacheRead: 0.1, cacheWrite: 2.5 })
  })
  it('Sonnet 5 stays at 2 / 10 USD after 2026-09-01', () => {
    expect(perMillion('claude-sonnet-5')).toEqual({ in: 2, out: 10, cacheRead: 0.2, cacheWrite: 2.5 })
  })
  it('Opus 5 keeps its own row (control)', () => {
    expect(perMillion('claude-opus-5')).toEqual({ in: 5, out: 25, cacheRead: 0.5, cacheWrite: 6.25 })
  })
})
