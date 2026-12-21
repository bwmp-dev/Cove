// Preview only the fixed UTC schedules offered by the presets. The server evaluates custom cron.
export function upcomingTicks(cron: string, now: number): Date[] {
  const fields = /^(\d{1,2}) (\d{1,2}|\*) \* \* ([0-6]|\*)$/.exec(cron.trim());
  if (!fields) return [];
  const [, minute, hour, weekday] = fields;
  const hourly = hour === "*";
  const weekly = weekday !== "*";
  if (Number(minute) > 59 || Number(hour) > 23 || (hourly && weekly)) return [];

  const first = new Date(now);
  first.setUTCHours(hourly ? first.getUTCHours() : Number(hour), Number(minute), 0, 0);
  if (weekly) first.setUTCDate(first.getUTCDate() + (Number(weekday) - first.getUTCDay() + 7) % 7);
  const interval = (weekly ? 168 : hourly ? 1 : 24) * 3_600_000;
  const start = first.getTime() + (first.getTime() <= now ? interval : 0);
  return [0, 1, 2].map(index => new Date(start + index * interval));
}
