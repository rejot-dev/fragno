import { tellSite } from "./booking-events.js";
import {
  BOOKING_CLAIM_KEY_PREFIX,
  BOOKING_EMAIL_KEY_PREFIX,
  SLOTS_PUBLISHED,
} from "./booking-keys.js";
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
    // A run that failed keeps its claim's mark for a restart, which is moot once the slot started.
    for (const claim of await store.list({ prefix: BOOKING_CLAIM_KEY_PREFIX, limit: 500 })) {
      if (Number(claim.value) <= now) {
        await store.delete({ key: claim.key });
      }
    }
    return count;
  });

  const { busy, readAt } = await step.do("read busy times", CALENDAR_STEP_RETRIES, async () => {
    const readAt = Date.now();
    return {
      busy: await busyTimes(hours.calendarId, now, now + (hours.daysAhead + 1) * DAY),
      readAt,
    };
  });
  const slots = freeSlots({ hours, busy, now });
  // The slots are as Google answered when the step asked, so they are dated then: a start booked
  // after it may be missing from the busy times, and the site still counts it as taken.
  await step.do("publish free slots", async () => {
    await tellSite(
      SLOTS_PUBLISHED,
      {
        calendarId: hours.calendarId,
        timeZone: hours.timeZone,
        slotMinutes: hours.slotMinutes,
        noticeHours: hours.noticeHours,
        slots,
      },
      `${SLOTS_PUBLISHED}:${event.id}`,
      readAt,
    );
  });
  return { slots: slots.length, forgotten };
});
