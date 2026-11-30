import type { Fraction, RawBeat } from "../model/score.ts";

const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  while (b) [a, b] = [b, a % b];
  return a || 1n;
};
function pair(n: bigint, d: bigint): Fraction {
  if (d === 0n) throw new Error("音符时值无效");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const divisor = gcd(n, d);
  const result: Fraction = [Number(n / divisor), Number(d / divisor)];
  if (!result.every(Number.isSafeInteger))
    throw new Error("音符时值超出精确范围");
  return result;
}
function decimal(value: number): [bigint, bigint] {
  if (!Number.isFinite(value)) throw new Error("音符时值无效");
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [integer, fraction = ""] = mantissa.split(".");
  const scale = fraction.length - Number(exponent);
  const n = BigInt(integer + fraction);
  return scale >= 0
    ? [n, 10n ** BigInt(scale)]
    : [n * 10n ** BigInt(-scale), 1n];
}
export function fraction(n: number, d = 1): Fraction {
  const [a, b] = decimal(n),
    [c, e] = decimal(d);
  return pair(a * e, b * c);
}
export function add(a: Fraction, b: Fraction): Fraction {
  return pair(
    BigInt(a[0]) * BigInt(b[1]) + BigInt(b[0]) * BigInt(a[1]),
    BigInt(a[1]) * BigInt(b[1]),
  );
}
export function subtract(a: Fraction, b: Fraction): Fraction {
  return add(a, [-b[0], b[1]]);
}
export function multiply(a: Fraction, b: Fraction): Fraction {
  return pair(BigInt(a[0]) * BigInt(b[0]), BigInt(a[1]) * BigInt(b[1]));
}
export function compare(a: Fraction, b: Fraction): number {
  const difference = BigInt(a[0]) * BigInt(b[1]) - BigInt(b[0]) * BigInt(a[1]);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}
export const beatDuration = (beat: RawBeat): Fraction =>
  beat.graceNote ? [0, 1] : fraction(...beat.duration);
export function notatedDuration(beat: RawBeat): Fraction {
  const dots = beat.dots ?? (beat.dotted ? 1 : 0);
  let result = fraction(1, beat.type);
  if (dots > 0)
    result = multiply(result, fraction(2 ** (dots + 1) - 1, 2 ** dots));
  if (beat.tuplet && beat.tuplet > 1) {
    const normal = 2 ** Math.floor(Math.log2(beat.tuplet - 1));
    result = multiply(result, fraction(normal, beat.tuplet));
  }
  return result;
}
export function rest(duration: Fraction): RawBeat {
  let type = 1;
  while (type < 128 && 1 / type > duration[0] / duration[1]) type *= 2;
  return { type, duration: [...duration], rest: true, notes: [{ rest: true }] };
}
