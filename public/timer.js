// Elapsed-time helper for long-running requests (PDF/cover generation can take minutes on a
// small host). Shared by index.html and cover.html.

function formatElapsed(ms) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

// Calls onTick("42s") right away and then every second. Returns stop(), which halts the
// ticker and returns the total elapsed time as a string. Safe to call more than once.
function startTimer(onTick) {
  const t0 = performance.now();
  const tick = () => onTick(formatElapsed(performance.now() - t0));
  tick();
  const id = setInterval(tick, 1000);
  return () => {
    clearInterval(id);
    return formatElapsed(performance.now() - t0);
  };
}
