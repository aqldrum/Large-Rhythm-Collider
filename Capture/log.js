// log.js: the natural logarithm from + - * / alone, so every engine gives the same last digit. Follows fdlibm (e_log.c):
//   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//   Developed at SunSoft, a Sun Microsystems, Inc. business.
//   Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved.

const bits = new DataView(new ArrayBuffer(8));
const LN2_HIGH = 6.93147180369123816490e-01, LN2_LOW = 1.90821492927058770002e-10;
const L = [6.666666666666735130e-01, 3.999999999940941908e-01, 2.857142874366239149e-01, 2.222219843214978396e-01, 1.818357216161805012e-01, 1.531383769920937332e-01, 1.479819860511658591e-01];

/** the same at the edges as Math.log: log(0) is -Infinity, log(Infinity) is Infinity, a negative or no number at all gives NaN */
export function log(x) {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN;
  if (x === Infinity) return x;
  const thin = x < 2.2250738585072014e-308; // below 2^-1022, where doubles thin out: 2^54 times it has them all
  bits.setFloat64(0, thin ? x * 18014398509481984 : x);
  let hx = bits.getInt32(0);
  let k = (hx >> 20) - (thin ? 1077 : 1023);
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  bits.setInt32(0, hx | (i ^ 0x3ff00000)); // x = 2^k · (1 + f), 1 + f from about 0.7 to 1.4
  k += i >> 20;
  const f = bits.getFloat64(0) - 1;
  if ((0x000fffff & (2 + hx)) < 3) { // |f| < 2^-20
    if (f === 0) return k === 0 ? 0 : k * LN2_HIGH + k * LN2_LOW;
    const R = f * f * (0.5 - 0.33333333333333333 * f);
    return k === 0 ? f - R : k * LN2_HIGH - ((R - k * LN2_LOW) - f);
  }
  const s = f / (2 + f), z = s * s, w = z * z;
  const R = z * (L[0] + w * (L[2] + w * (L[4] + w * L[6]))) + w * (L[1] + w * (L[3] + w * L[5]));
  if (((hx - 0x6147a) | (0x6b851 - hx)) > 0) {
    const h = 0.5 * f * f;
    return k === 0 ? f - (h - s * (h + R)) : k * LN2_HIGH - ((h - (s * (h + R) + k * LN2_LOW)) - f);
  }
  return k === 0 ? f - s * (f - R) : k * LN2_HIGH - ((s * (f - R) - k * LN2_LOW) - f);
}
