import { BOOKING_HOURS_KEY } from "./booking-keys.js";
import { calendar, googleStatusOf } from "./google-calendar.js";

/**
 * @typedef {{ start: string; end: string }} OpeningWindow
 * @typedef {{
 *   calendarId: string;
 *   title: string;
 *   timeZone: string;
 *   slotMinutes: number;
 *   noticeHours: number;
 *   daysAhead: number;
 *   weeklyHours: Record<Weekday, OpeningWindow[]>;
 * }} BookingHours
 * @typedef {"sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday"} Weekday
 */

/** In the order `Date.prototype.getUTCDay` numbers them. */
const WEEKDAYS = /** @type {const} */ ([
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
]);

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** The opening hours the skill stores, checked against its schema when stored; null before. */
export async function readBookingHours() {
  const stored = await store.get({ key: BOOKING_HOURS_KEY });
  return stored === null ? null : /** @type {BookingHours} */ (JSON.parse(stored.value));
}

/**
 * The starts of the slots within the opening hours from `now` on, at least `noticeHours` ahead,
 * that overlap no busy time.
 *
 * @param {{ hours: BookingHours; busy: { start: number; end: number }[]; now: number }} input
 */
export function freeSlots({ hours, busy, now }) {
  const length = hours.slotMinutes * MINUTE;
  const earliest = now + hours.noticeHours * 60 * MINUTE;
  const today = wallClock(now, hours.timeZone);
  /** @type {number[]} */
  const slots = [];
  for (let offset = 0; offset < hours.daysAhead; offset += 1) {
    // A UTC date only counts days and names their weekday; times come from the time zone.
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day) + offset * DAY);
    const date = {
      year: day.getUTCFullYear(),
      month: day.getUTCMonth() + 1,
      day: day.getUTCDate(),
    };
    for (const window of hours.weeklyHours[WEEKDAYS[day.getUTCDay()]]) {
      const end = zonedEpoch(date, window.end, hours.timeZone);
      for (
        let start = zonedEpoch(date, window.start, hours.timeZone);
        start + length <= end;
        start += length
      ) {
        const slotEnd = start + length;
        if (start >= earliest && busy.every((time) => slotEnd <= time.start || start >= time.end)) {
          slots.push(start);
        }
      }
    }
  }
  return slots;
}

/** The date and time a clock in the time zone shows at the instant. */
function wallClock(/** @type {number} */ instant, /** @type {string} */ timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(instant)
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

/** The instant a clock in the time zone shows `time`, such as 09:30, on the date. */
function zonedEpoch(
  /** @type {{ year: number; month: number; day: number }} */ date,
  /** @type {string} */ time,
  /** @type {string} */ timeZone,
) {
  const [hour, minute] = time.split(":").map(Number);
  const asUtc = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  const offsetAt = (/** @type {number} */ instant) => {
    const clock = wallClock(instant, timeZone);
    return (
      Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute, clock.second) -
      Math.floor(instant / 1000) * 1000
    );
  };
  // The offset at the first guess is off by the change when a DST switch lies between them.
  const guess = asUtc - offsetAt(asUtc);
  return asUtc - offsetAt(guess);
}

/**
 * When the email's booking takes place now, as its Google Calendar event says, which someone may
 * have moved since it was booked; null once the event is gone, cancelled, or no longer the
 * visitor's.
 */
export async function currentBookingTimes(
  /** @type {string} */ calendarId,
  /** @type {{ calendarEventId: string }} */ booking,
  /** @type {string} */ emailKey,
) {
  let current;
  try {
    current = await calendar("get_event", { calendarId, eventId: booking.calendarEventId });
  } catch (error) {
    const status = googleStatusOf(error);
    if (status === 404 || status === 410) {
      return null;
    }
    throw error;
  }
  // A cancelled slot may since hold another visitor's booking.
  if (
    current.status === "cancelled" ||
    current.extendedProperties?.private?.bookingEmailKey !== emailKey
  ) {
    return null;
  }
  return { startsAt: Date.parse(current.start.dateTime), endsAt: Date.parse(current.end.dateTime) };
}
