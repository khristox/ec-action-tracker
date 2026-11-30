// Pick the occurrence a new action should be attached to:
// 1) one that is in progress, 2) otherwise the most recent one that has already
// started, 3) otherwise the next upcoming one. Cancelled occurrences are ignored.
export const pickActionTarget = (occurrences = []) => {
  const usable = occurrences.filter((o) => !/cancel/i.test(String(o.status || '')));
  if (!usable.length) return null;

  const inProgress = usable.find((o) => /start|progress/i.test(String(o.status || '')));
  if (inProgress) return inProgress;

  const now = Date.now();
  const dated = usable
    .map((o) => ({ o, t: new Date(o.scheduled_date || o.start_time).getTime() }))
    .filter((x) => !Number.isNaN(x.t));

  const past = dated.filter((x) => x.t <= now).sort((a, b) => b.t - a.t);
  if (past.length) return past[0].o;

  return dated.sort((a, b) => a.t - b.t)[0]?.o ?? null;
};