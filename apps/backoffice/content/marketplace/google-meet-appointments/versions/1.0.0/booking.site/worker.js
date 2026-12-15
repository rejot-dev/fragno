import {
  BOOKING_EMAIL_KEY_PREFIX,
  BOOKING_RUN_PREFIX,
  BOOKING_SLOTS_KEY,
} from "../automations/booking-keys.js";

// Anyone on the internet calls these routes: each answers only what the booking page shows.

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

/** The slots visitors may book now: the last sync's, less those booked since and those begun. */
async function bookableSlots(/** @type {any} */ sql) {
  const [published] = await sql`SELECT value FROM kv_store WHERE key = ${BOOKING_SLOTS_KEY}`;
  if (published === undefined) {
    return null;
  }
  const { timeZone, slotMinutes, slots } = JSON.parse(published.value);
  const bookings = await sql`SELECT value FROM kv_store
    WHERE key >= ${BOOKING_EMAIL_KEY_PREFIX} AND key < ${`${BOOKING_EMAIL_KEY_PREFIX}￿`}`;
  const booked = new Set(bookings.map((/** @type {any} */ row) => JSON.parse(row.value).startsAt));
  const now = Date.now();
  return {
    timeZone,
    slotMinutes,
    slots: slots.filter(
      (/** @type {number} */ startsAt) => startsAt > now && !booked.has(startsAt),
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
  const emailKey = await emailKeyOf(email);
  // The booking workflow decides; this spares a visitor with a booking ahead the wait.
  const [kept] = await env.DATA.sql`SELECT value FROM kv_store
    WHERE key = ${`${BOOKING_EMAIL_KEY_PREFIX}${emailKey}`}`;
  if (kept !== undefined && JSON.parse(kept.value).endsAt > Date.now()) {
    return json({ outcome: "email_has_booking" }, 409);
  }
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

/** How the visitor's request went, once its booking run has answered it. */
async function bookingStatus(/** @type {any} */ sql, /** @type {string} */ requestId) {
  const [run] = await sql`SELECT status, output ->> '$.outcome' AS outcome,
      output ->> '$.startsAt' AS startsAt, output ->> '$.endsAt' AS endsAt,
      output ->> '$.meetUrl' AS meetUrl
    FROM runs WHERE instanceId = ${`${BOOKING_RUN_PREFIX}${requestId}`}`;
  if (run === undefined || run.status === "active" || run.status === "waiting") {
    return { outcome: "pending" };
  }
  if (run.status !== "complete") {
    return { outcome: "failed" };
  }
  return run.outcome === "booked"
    ? {
        outcome: "booked",
        startsAt: Number(run.startsAt),
        endsAt: Number(run.endsAt),
        meetUrl: run.meetUrl,
      }
    : { outcome: run.outcome };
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
