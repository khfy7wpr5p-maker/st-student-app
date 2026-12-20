// A bounded group of short, pre-scheduled oscillators on the instrument clock.
export function scheduleCountIn(context, plan, notify) {
  const start = context.currentTime + 0.05;
  const entry = start + plan.seconds;
  const sources = [];
  let cursor = -1;
  function show(value) {
    try { notify(value); } catch { /* Presentation does not own playback. */ }
  }
  function cancel() {
    for (const source of sources) {
      try { source.stop(context.currentTime); } catch { /* Already ended. */ }
    }
    show(null);
  }
  try {
    for (const tick of plan.ticks) {
      const when = start + tick.at;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = [740, 990, 1320][tick.accent];
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime([.065, .085, .11][tick.accent], when + .002);
      gain.gain.linearRampToValueAtTime(0, when + .037);
      oscillator.connect(gain);
      gain.connect(context.destination);
      sources.push(oscillator);
      oscillator.start(when);
      oscillator.stop(when + .04);
    }
  } catch (error) {
    cancel();
    throw error;
  }
  return {
    entry, cancel,
    update(now) {
      if (now >= entry) {
        show(null);
        return false;
      }
      const previous = cursor;
      while (cursor + 1 < plan.ticks.length && start + plan.ticks[cursor + 1].at <= now) cursor++;
      if (cursor !== previous) show({ ...plan.ticks[cursor], bars: plan.bars, neutral: plan.neutral });
      return true;
    },
  };
}
