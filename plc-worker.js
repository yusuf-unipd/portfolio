/* Runs the acceptance tests beside the page, so that the machine on the screen keeps moving. */
"use strict";

importScripts("plc-runtime.js", "plc-machine.js");

self.onmessage = (event) => {
  const { text } = event.data;
  try {
    for (let index = 0; index < MACHINE.TESTS.length; index++) self.postMessage({ row: MACHINE.runTest(text, index) });
    self.postMessage({ speed: MACHINE.speedTest(text) });
  } catch (error) {
    self.postMessage({ problem: error.message });
  }
};
