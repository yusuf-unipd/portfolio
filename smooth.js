/* Long calculations in small parts, so that the picture on the page never stops. */
"use strict";

const SMOOTH = (() => {
  // Gives a function that works on a generator for a few milliseconds per picture. A new job stops the old one.
  function background(milliseconds = 9) {
    let current = 0;
    return (job, finished = () => {}) => {
      const mine = ++current;
      requestAnimationFrame(function part() {
        if (mine !== current) return;
        const end = performance.now() + milliseconds;
        let step = job.next();
        while (!step.done && performance.now() < end) step = job.next();
        if (step.done) finished(step.value);
        else requestAnimationFrame(part);
      });
    };
  }
  return { background };
})();
