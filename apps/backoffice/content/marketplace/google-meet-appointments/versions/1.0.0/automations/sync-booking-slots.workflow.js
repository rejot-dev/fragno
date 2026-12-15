import { BOOKING_EMAIL_KEY_PREFIX, BOOKING_SLOTS_KEY } from "./booking-keys.js";
import { freeSlots, isStillBooked, readBookingHours } from "./booking.js";
import { CALENDAR_STEP_RETRIES, busyTimes } from "./google-calendar.js";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Publishes the booking site's free slots: the opening hours less what the calendar holds. It first
 * forgets bookings that are over or were cancelled, even in Google Calendar, so the site offers
 * their slots and takes their emails' next bookings again.
 */
export default defineWorkflow({ name: "google-meet-sync-booking-slots" }, async (event, step) => {
  const hours = await step.do("read booking hours", readBookingHours);
  // Until someone sets the hours, the site offers no slots.
  if (hours === null) {
    return { slots: 0, forgotten: 0 };
  }
  // The run's start, which replays keep, so every step finds the same slots.
  const now = event.timestamp.getTime();

  const forgotten = await step.do("forget ended bookings", CALENDAR_STEP_RETRIES, async () => {
    // Bookings end within the days visitors may book ahead, so they stay few.
    const records = await store.list({ prefix: BOOKING_EMAIL_KEY_PREFIX, limit: 500 });
    let count = 0;
    for (const record of records) {
      const booking = /** @type {{ calendarEventId: string; endsAt: number }} */ (
        JSON.parse(record.value)
      );
      const emailKey = record.key.slice(BOOKING_EMAIL_KEY_PREFIX.length);
      if (booking.endsAt > now && (await isStillBooked(hours.calendarId, booking, emailKey))) {
        continue;
      }
      await store.delete({ key: record.key });
      count += 1;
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
