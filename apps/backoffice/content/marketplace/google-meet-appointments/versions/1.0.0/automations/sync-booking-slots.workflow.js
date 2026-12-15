import { BOOKING_EMAIL_KEY_PREFIX, BOOKING_SLOTS_KEY } from "./booking-keys.js";
import { currentBookingTimes, freeSlots, readBookingHours } from "./booking.js";
import { CALENDAR_STEP_RETRIES, busyTimes } from "./google-calendar.js";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Publishes the booking site's free slots: the opening hours less what the calendar holds. It first
 * brings the bookings it keeps in line with Google Calendar: a moved booking takes its new times,
 * and one that is over or was cancelled is forgotten, so the site offers its slot and takes its
 * email's next booking again.
 */
export default defineWorkflow({ name: "google-meet-sync-booking-slots" }, async (event, step) => {
  const hours = await step.do("read booking hours", readBookingHours);
  // Until someone sets the hours, the site offers no slots.
  if (hours === null) {
    return { slots: 0, forgotten: 0 };
  }
  // The run's start, which replays keep, so every step finds the same slots.
  const now = event.timestamp.getTime();

  const forgotten = await step.do("reconcile bookings", CALENDAR_STEP_RETRIES, async () => {
    // Bookings end within the days visitors may book ahead, so they stay few. Each is read from
    // Google one at a time, which keeps the refresh within Google's rate limits.
    const records = await store.list({ prefix: BOOKING_EMAIL_KEY_PREFIX, limit: 500 });
    let count = 0;
    for (const record of records) {
      const booking = /** @type {{ calendarEventId: string; startsAt: number; endsAt: number }} */ (
        JSON.parse(record.value)
      );
      const emailKey = record.key.slice(BOOKING_EMAIL_KEY_PREFIX.length);
      // The calendar decides, as a booking moved later may outlast the end it was booked with.
      const current = await currentBookingTimes(hours.calendarId, booking, emailKey);
      if (current === null || current.endsAt <= now) {
        await store.delete({ key: record.key });
        count += 1;
      } else if (current.startsAt !== booking.startsAt || current.endsAt !== booking.endsAt) {
        await store.set({
          key: record.key,
          value: JSON.stringify({ ...booking, ...current }),
          description: "A booking site visitor's latest appointment.",
          category: ["google-meet", "booking"],
        });
      }
    }
    return count;
  });

  const busy = await step.do("read busy times", CALENDAR_STEP_RETRIES, async () =>
    busyTimes(hours.calendarId, now, now + (hours.daysAhead + 1) * DAY),
  );
  const slots = freeSlots({ hours, busy, now });
  await step.do("publish free slots", async () => {
    await store.set({
      key: BOOKING_SLOTS_KEY,
      value: JSON.stringify({ timeZone: hours.timeZone, slotMinutes: hours.slotMinutes, slots }),
      description: "Free appointment slots the booking site offers.",
      category: ["google-meet", "booking"],
    });
  });
  return { slots: slots.length, forgotten };
});
