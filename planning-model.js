/* Ten orders on one filling line. The changeover time depends on the sequence. */
"use strict";

const PLANNING = (() => {
  const COLOURS = ["white", "yellow", "orange", "blue", "black"];      // from light to dark
  const FORMATS = ["250 ml", "500 ml", "1 litre"];
  const SHIFT = 480;                                   // minutes
  const TIMES = { same: 2, base: 4, format: 18, darker: 6, lighter: 22 };      // minutes

  // Time between two orders. share = 0.28 means: all changeovers are 72 % shorter.
  function changeover(a, b, share = 1) {
    if (!a) return 0;                                  // the line is ready for the first order
    if (a.colour === b.colour && a.format === b.format) return TIMES.same * share;
    let minutes = TIMES.base;
    if (a.format !== b.format) minutes += TIMES.format;
    if (b.colour > a.colour) minutes += TIMES.darker;
    if (b.colour < a.colour) minutes += TIMES.lighter;    // the line must be cleaned
    return minutes * share;
  }

  // Start and end of every order for a given sequence
  function schedule(sequence, share = 1) {
    let time = 0;
    let lost = 0;
    let before = null;
    const rows = sequence.map((order) => {
      const change = changeover(before, order, share);
      const start = time + change;
      const end = start + order.minutes;
      lost += change;
      time = end;
      before = order;
      return { order, change, start, end, late: order.due !== null && end > order.due + 1e-9 };
    });
    return { rows, lost, end: time, late: rows.filter((row) => row.late).length };
  }

  // ------------------------------------------------------------------ three planners
  // The way many people do it: urgent orders first, then by format, and from light to dark
  function simpleRule(orders) {
    const urgent = orders.filter((order) => order.due !== null).sort((a, b) => a.due - b.due);
    const rest = orders.filter((order) => order.due === null);
    rest.sort((a, b) => a.format - b.format || a.colour - b.colour);
    return [...urgent, ...rest];
  }

  // The best sequence of all 3.6 million, with dynamic programming (Held and Karp).
  // For every set of finished orders it keeps only the fastest way to each last order.
  // An order with a due time must not be late. Returns null if this is not possible.
  function best(orders, share = 1) {
    const n = orders.length;
    const full = (1 << n) - 1;
    const time = new Float64Array((full + 1) * n).fill(Infinity);
    const previous = new Int8Array((full + 1) * n).fill(-1);
    const change = orders.map((a) => orders.map((b) => changeover(a, b, share)));
    orders.forEach((order, i) => {
      if (order.due === null || order.minutes <= order.due) time[(1 << i) * n + i] = order.minutes;
    });
    for (let set = 1; set <= full; set++) {
      for (let last = 0; last < n; last++) {
        const now = time[set * n + last];
        if (now === Infinity) continue;
        for (let next = 0; next < n; next++) {
          if (set & (1 << next)) continue;
          const end = now + change[last][next] + orders[next].minutes;
          if (orders[next].due !== null && end > orders[next].due + 1e-9) continue;
          const place = (set | (1 << next)) * n + next;
          if (end < time[place]) {
            time[place] = end;
            previous[place] = last;
          }
        }
      }
    }
    let last = 0;
    for (let i = 1; i < n; i++) if (time[full * n + i] < time[full * n + last]) last = i;
    if (time[full * n + last] === Infinity) return null;
    const sequence = [];
    let set = full;
    while (last >= 0) {
      sequence.unshift(orders[last]);
      const before = previous[set * n + last];
      set &= ~(1 << last);
      last = before;
    }
    return sequence;
  }

  // ------------------------------------------------------------------ a random day
  function random(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6D2B79F5) | 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function day(seed) {
    for (let attempt = 0; ; attempt++) {
      const dice = random(seed * 7919 + attempt * 104729);
      const orders = Array.from({ length: 10 }, (_, i) => ({
        id: i + 1,
        colour: Math.floor(dice() * COLOURS.length),
        format: Math.floor(dice() * FORMATS.length),
        minutes: 20 + 5 * Math.floor(dice() * 6),
        due: null,
      }));
      for (let k = 0; k < 2; k++) {                    // two orders must catch a truck
        const order = orders[Math.floor(dice() * orders.length)];
        order.due = 150 + 30 * Math.floor(dice() * 7);
      }
      if (best(orders)) return orders;                 // only days that can be planned without delay
    }
  }

  return { COLOURS, FORMATS, SHIFT, TIMES, changeover, schedule, simpleRule, best, day };
})();

if (typeof module !== "undefined") module.exports = PLANNING;
