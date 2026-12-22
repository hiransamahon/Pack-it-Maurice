/** A number, or a small sum such as "width / 2 + 5" that uses the design's sizes. */
export type Num = number | string

const FUNCS: Record<string, (...a: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  sqrt: Math.sqrt,
  round: Math.round,
  hypot: Math.hypot,
  sin: (d) => Math.sin((d * Math.PI) / 180),
  cos: (d) => Math.cos((d * Math.PI) / 180),
  tan: (d) => Math.tan((d * Math.PI) / 180),
  asin: (v) => (Math.asin(v) * 180) / Math.PI,
  acos: (v) => (Math.acos(v) * 180) / Math.PI,
  atan: (v) => (Math.atan(v) * 180) / Math.PI,
}

/**
 * Works out a sum. Only numbers, + - * / ( ), size names and the functions above are understood,
 * so nothing in a pasted reply can ever run as code. Angles are in degrees.
 */
export function evaluate(input: Num, vars: Record<string, number>): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error('a number is missing')
    return input
  }
  const tokens = input.match(/\d+\.?\d*|\.\d+|[A-Za-z_]\w*|[-+*/(),]|\S/g) ?? []
  let i = 0
  const fail = (why: string): never => {
    throw new Error(`"${input}" can't be worked out: ${why}`)
  }
  const expect = (t: string) => {
    if (tokens[i++] !== t) fail(`expected ${t}`)
  }
  const atom = (): number => {
    const t = tokens[i++]
    if (t === undefined) return fail('it ends too early')
    if (t === '-') return -atom()
    if (t === '+') return atom()
    if (t === '(') {
      const v = sum()
      expect(')')
      return v
    }
    if (/^[\d.]/.test(t)) return Number(t)
    if (/^[A-Za-z_]/.test(t)) {
      if (tokens[i] === '(') {
        if (!Object.hasOwn(FUNCS, t)) return fail(`"${t}" is not a known function`)
        i++
        const args = [sum()]
        while (tokens[i] === ',') {
          i++
          args.push(sum())
        }
        expect(')')
        return FUNCS[t](...args)
      }
      if (!Object.hasOwn(vars, t)) return fail(`"${t}" is not one of the sizes`)
      return vars[t]
    }
    return fail(`"${t}" is not allowed`)
  }
  const product = (): number => {
    let v = atom()
    while (tokens[i] === '*' || tokens[i] === '/') v = tokens[i++] === '*' ? v * atom() : v / atom()
    return v
  }
  const sum = (): number => {
    let v = product()
    while (tokens[i] === '+' || tokens[i] === '-') v = tokens[i++] === '+' ? v + product() : v - product()
    return v
  }
  const v = sum()
  if (i < tokens.length) fail(`"${tokens[i]}" is unexpected`)
  if (!Number.isFinite(v)) fail('the answer is not a number')
  return v
}
