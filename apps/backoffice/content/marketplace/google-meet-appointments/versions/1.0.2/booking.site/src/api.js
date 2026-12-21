// The booking site's own routes, which worker.js answers.

/**
 * How a booking request went: its run's outcome, or the site's refusal of details it does not
 * take, such as an email address that is not one.
 *
 * @typedef {{ outcome: "booked"; startsAt: number; meetUrl: string | null }
 *   | { outcome: "email_has_booking" | "slot_taken" | "failed" | "pending" }
 *   | { outcome: "refused"; error: string }} BookingAnswer
 */

/** The free slots, as start times in milliseconds since the epoch. */
export async function fetchSlots() {
  const response = await fetch("api/slots");
  if (!response.ok) {
    throw new Error(`The slots answered ${response.status}.`);
  }
  const { slots } = await response.json();
  return /** @type {number[]} */ (slots);
}

/**
 * Asks for a booking, and waits until its run answers it, for at most a minute.
 *
 * @param {{ firstName: string; lastName: string; company: string; email: string; description: string; startsAt: number }} details
 * @returns {Promise<BookingAnswer>}
 */
export async function requestBooking(details) {
  const response = await fetch("api/bookings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(details),
  });
  const answer = await response.json();
  if (response.status === 202) {
    return await waitForBooking(answer.requestId);
  }
  return typeof answer.outcome === "string"
    ? answer
    : { outcome: "refused", error: answer.error ?? "Something went wrong. Please try again." };
}

/**
 * @param {string} requestId
 * @returns {Promise<BookingAnswer>}
 */
async function waitForBooking(requestId) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`api/bookings/${encodeURIComponent(requestId)}`);
    // The site answers 503 while its copy of the data catches up, which passes; ask again.
    if (response.ok) {
      const status = await response.json();
      if (status.outcome !== "pending") {
        return status;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
  }
  return { outcome: "pending" };
}
