'use strict';
// Steady frame clock. Worker timers keep running while the window is minimized.
let timer = null;
onmessage = (e) => {
  clearInterval(timer);
  timer = null;
  if (e.data > 0) timer = setInterval(() => postMessage(0), e.data);
};
