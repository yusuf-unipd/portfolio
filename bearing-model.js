/* Finds the rhythm of a damaged bearing in a vibration signal.
   The same steps as fault_scores.m in my MATLAB project. */
"use strict";

const BEARING = (() => {
  // SKF 6205: 9 balls of 7.94 mm on a circle of 39.04 mm
  const BALLS = 9;
  const RATIO = 7.94 / 39.04;

  // Shocks per second for damage on each part
  function rhythms(rpm) {
    const shaft = rpm / 60;
    return {
      shaft,
      cage: shaft * (1 - RATIO) / 2,
      "Inner race": BALLS / 2 * (1 + RATIO) * shaft,
      "Outer race": BALLS / 2 * (1 - RATIO) * shaft,
      Ball: (1 - RATIO ** 2) / RATIO * shaft,
    };
  }

  // Fast Fourier transform in place, length must be a power of two
  function fft(re, im, inverse = false) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2;
      const step = (inverse ? 2 : -2) * Math.PI / size;
      for (let k = 0; k < half; k++) {
        const c = Math.cos(step * k);
        const s = Math.sin(step * k);
        for (let i = k; i < n; i += size) {
          const j = i + half;
          const a = re[j] * c - im[j] * s;
          const b = re[j] * s + im[j] * c;
          re[j] = re[i] - a;
          im[j] = im[i] - b;
          re[i] += a;
          im[i] += b;
        }
      }
    }
    if (inverse) {
      for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] /= n;
      }
    }
  }

  function mean(x) {
    let sum = 0;
    for (const value of x) sum += value;
    return sum / x.length;
  }

  function median(list) {
    const sorted = Float64Array.from(list).sort();
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  // Spectrum of the envelope: how often per second do shocks come?
  function envelopeSpectrum(x, rate) {
    const n = x.length;
    const average = mean(x);
    const re = Float64Array.from(x, (value) => value - average);
    const im = new Float64Array(n);
    fft(re, im);

    // Make all frequencies equally strong and keep only the positive ones. The inverse
    // transform is then the analytic signal, and its length is the envelope.
    let highest = 0;
    for (let k = 0; k < n; k++) highest = Math.max(highest, Math.hypot(re[k], im[k]));
    for (let k = 0; k < n; k++) {
      const size = Math.max(Math.hypot(re[k], im[k]), 1e-9 * highest);
      const keep = k === 0 || k === n / 2 ? 1 : k < n / 2 ? 2 : 0;
      re[k] *= keep / size;
      im[k] *= keep / size;
    }
    fft(re, im, true);

    const envelope = new Float64Array(n);
    for (let i = 0; i < n; i++) envelope[i] = re[i] ** 2 + im[i] ** 2;
    const level = mean(envelope);

    const long = 2 * n;
    const a = new Float64Array(long);
    const b = new Float64Array(long);
    for (let i = 0; i < n; i++) {
      a[i] = (envelope[i] - level) * 0.5 * (1 - Math.cos(2 * Math.PI * i / (n - 1)));
    }
    fft(a, b);
    const height = new Float64Array(long / 2);
    for (let k = 0; k < height.length; k++) height[k] = Math.hypot(a[k], b[k]);
    return { step: rate / long, height };
  }

  // One score per part. 1 means "not above the background".
  function scores(spectrum, rpm, samples, rate) {
    const { step, height } = spectrum;
    const expected = rhythms(rpm);
    const width = Math.max(0.35, 1.2 * rate / samples);
    const between = (from, to) => height.subarray(Math.floor(from / step) + 1, Math.ceil(to / step));
    const result = {};
    for (const part of ["Inner race", "Outer race", "Ball"]) {
      let best = 0;
      for (let i = 0; i < 25; i++) {
        const slip = -0.012 + 0.001 * i;                 // real balls slip by about 1 percent
        let sum = 0;
        for (let multiple = 1; multiple <= 4; multiple++) {
          const centre = multiple * expected[part] * (1 + slip);
          const peak = Math.max(...between(centre - width, centre + width));
          sum += Math.log(peak / median(between(centre - 12, centre + 12)));
        }
        best = Math.max(best, Math.exp(sum / 4));
      }
      result[part] = best;
    }
    return result;
  }

  // 16 bit numbers in base64 to a signal
  function decode(recording) {
    const bytes = Uint8Array.from(atob(recording.samples), (letter) => letter.charCodeAt(0));
    const whole = new Int16Array(bytes.buffer);
    return Float64Array.from(whole, (value) => value * recording.unit);
  }

  function examine(recording, rate) {
    const signal = decode(recording);
    const spectrum = envelopeSpectrum(signal, rate);
    return { signal, spectrum, scores: scores(spectrum, recording.rpm, signal.length, rate) };
  }

  return { BALLS, RATIO, rhythms, envelopeSpectrum, scores, decode, examine, median };
})();

if (typeof module !== "undefined") module.exports = BEARING;
