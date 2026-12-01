/**
 * An ad account's day: Meta reports every number on the days of the ad
 * account's own time zone, which the merchant chose when creating it
 * (Africa/Algiers for most Algerian accounts, but also Africa/Lagos, GB,
 * America/Los_Angeles…). An instant belongs to the account day its time
 * zone gives it; when the zone's name is unknown to the runtime, Meta's own
 * offset for the account stands in.
 */

import { addDays } from "../time/store-day";

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatter(timezoneName: string): Intl.DateTimeFormat | null {
  if (!formatters.has(timezoneName)) {
    try {
      formatters.set(timezoneName, new Intl.DateTimeFormat("en-CA", { timeZone: timezoneName, year: "numeric", month: "2-digit", day: "2-digit" }));
    } catch {
      formatters.set(timezoneName, null);
    }
  }
  return formatters.get(timezoneName)!;
}

/** The account day (YYYY-MM-DD) an instant falls on. */
export function accountDayOf(instant: Date, timezoneName: string, offsetHours: number | null): string {
  const zone = formatter(timezoneName);
  if (zone) {
    const parts = Object.fromEntries(zone.formatToParts(instant).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }
  return new Date(instant.getTime() + (offsetHours ?? 0) * 3_600_000).toISOString().slice(0, 10);
}

/** Whether the runtime knows the zone (else the offset is used, which misses daylight saving). */
export function knowsTimezone(timezoneName: string): boolean {
  return formatter(timezoneName) !== null;
}

/** Every day from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to && days.length < 4_000; day = addDays(day, 1)) days.push(day);
  return days;
}

export { addDays };
