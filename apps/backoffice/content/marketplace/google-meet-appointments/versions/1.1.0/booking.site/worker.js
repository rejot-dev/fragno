import {
  BOOKING_ANSWERED,
  BOOKING_EVENT_SOURCE,
  SLOT_TAKEN,
  SLOTS_PUBLISHED,
} from "../automations/booking-keys.js";

// Anyone on the internet calls these routes: each answers only what the booking page shows. They
// read only what the workflows tell the site, as event state of the package's own source, which
// holds no visitor's details.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function json(/** @type {unknown} */ body, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** The SHA-256 of the address in lowercase, which keys a visitor's booking without naming them. */
async function emailKeyOf(/** @type {string} */ email) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(email.toLowerCase()),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The slots visitors may book now: the last published, less those taken since and those within the
 * notice the owner asks for, which slots published an hour ago may have come within.
 */
async function bookableSlots(/** @type {any} */ sql) {
  const [published] = await sql`SELECT payload ->> '$.timeZone' AS timeZone,
      payload ->> '$.slotMinutes' AS slotMinutes, payload ->> '$.noticeHours' AS noticeHours,
      payload ->> '$.slots' AS slots, occurredAt
    FROM event_state
    WHERE source = ${BOOKING_EVENT_SOURCE} AND eventType = ${SLOTS_PUBLISHED}
    ORDER BY occurredAt DESC LIMIT 1`;
  if (published === undefined) {
    return null;
  }
  // Starts taken before the slots were published were busy in the calendar already.
  const taken = await sql`SELECT payload ->> '$.startsAt' AS startsAt FROM event_state
    WHERE source = ${BOOKING_EVENT_SOURCE} AND eventType = ${SLOT_TAKEN}
      AND occurredAt > ${published.occurredAt}`;
  const booked = new Set(taken.map((/** @type {any} */ row) => Number(row.startsAt)));
  const earliest = Date.now() + Number(published.noticeHours) * 60 * 60 * 1000;
  return {
    timeZone: published.timeZone,
    slotMinutes: Number(published.slotMinutes),
    slots: JSON.parse(published.slots).filter(
      (/** @type {number} */ startsAt) => startsAt >= earliest && !booked.has(startsAt),
    ),
  };
}

/** A field the visitor must fill in, trimmed, or null when it is missing or too long. */
function required(/** @type {unknown} */ value, /** @type {number} */ maxLength) {
  return typeof value === "string" && value.trim() !== "" && value.trim().length <= maxLength
    ? value.trim()
    : null;
}

/** A field the visitor may leave empty: null when they did, undefined when it is invalid. */
function optional(/** @type {unknown} */ value, /** @type {number} */ maxLength) {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return null;
  }
  return typeof value === "string" && value.trim().length <= maxLength ? value.trim() : undefined;
}

async function requestBooking(/** @type {Request} */ request, /** @type {any} */ env) {
  /** @type {any} */
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Send the booking as JSON." }, 400);
  }
  const firstName = required(body?.firstName, 100);
  const lastName = required(body?.lastName, 100);
  const email = required(body?.email, 254);
  const company = optional(body?.company, 200);
  const description = optional(body?.description, 2000);
  if (firstName === null || lastName === null) {
    return json({ error: "Enter your first and last name." }, 400);
  }
  if (email === null || !EMAIL.test(email)) {
    return json({ error: "Enter a valid email address." }, 400);
  }
  if (company === undefined || description === undefined) {
    return json({ error: "Shorten your company or what you would like to discuss." }, 400);
  }
  const available = await bookableSlots(env.DATA.sql);
  if (!available?.slots.includes(body?.startsAt)) {
    return json({ outcome: "slot_taken" }, 409);
  }
  // Whether the email already has a call ahead is the booking workflow's to answer, so the page
  // tells no one which addresses have booked.
  const emailKey = await emailKeyOf(email);
  const { eventId } = await env.DATA.fire({
    type: "booking.requested",
    payload: {
      emailKey,
      firstName,
      lastName,
      company,
      email,
      description,
      startsAt: body.startsAt,
    },
    viewer: null,
  });
  return json({ requestId: eventId }, 202);
}

/** How the visitor's request went, once its booking workflow has answered it. */
async function bookingStatus(/** @type {any} */ sql, /** @type {string} */ requestId) {
  const [answer] = await sql`SELECT payload ->> '$.outcome' AS outcome,
      payload ->> '$.startsAt' AS startsAt, payload ->> '$.endsAt' AS endsAt,
      payload ->> '$.meetUrl' AS meetUrl
    FROM event_state
    WHERE source = ${BOOKING_EVENT_SOURCE} AND eventType = ${BOOKING_ANSWERED} AND key = ${requestId}`;
  if (answer === undefined) {
    return { outcome: "pending" };
  }
  return answer.outcome === "booked"
    ? {
        outcome: "booked",
        startsAt: Number(answer.startsAt),
        endsAt: Number(answer.endsAt),
        meetUrl: answer.meetUrl,
      }
    : { outcome: answer.outcome };
}

export default {
  async fetch(/** @type {Request} */ request, /** @type {any} */ env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/slots" && request.method === "GET") {
      return json(
        (await bookableSlots(env.DATA.sql)) ?? { timeZone: "UTC", slotMinutes: 0, slots: [] },
      );
    }
    if (url.pathname === "/api/bookings" && request.method === "POST") {
      return await requestBooking(request, env);
    }
    const status = /^\/api\/bookings\/([0-9A-Za-z-]+)$/u.exec(url.pathname);
    if (status !== null && request.method === "GET") {
      return json(await bookingStatus(env.DATA.sql, status[1]));
    }
    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not Found" }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
