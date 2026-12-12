export function startupPhase(phase, detail) {
  window.__sceneloomStartup?.update(phase, detail);
}

// Let the workspace paint underneath
// before fading the lightweight HTML shell. No artificial minimum wait.
export function finishStartup() {
  const frame = requestAnimationFrame(() => {
    window.__sceneloomStartup?.finish();
  });
  return () => cancelAnimationFrame(frame);
}
