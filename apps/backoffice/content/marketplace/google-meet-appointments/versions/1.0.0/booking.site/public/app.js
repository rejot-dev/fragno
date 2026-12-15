// The booking page: shown on its own, or in a website's popup, which it asks to close.

const embedded = window.parent !== window;
const visitorTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** @param {string} id */
function element(id) {
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`The page has no #${id}.`);
  }
  return found;
}
const form = /** @type {HTMLFormElement} */ (element("form"));
const submit = /** @type {HTMLButtonElement} */ (element("submit"));

/** @param {"loading" | "empty" | "form" | "waiting" | "done"} name */
function show(name) {
  for (const id of ["loading", "empty", "form", "waiting", "done"]) {
    element(id).hidden = id !== name;
  }
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

/** @type {number | null} */
let chosen = null;

/** @param {number[]} slots */
function renderSlots(slots) {
  /** @type {Map<string, number[]>} */
  const byDay = new Map();
  for (const startsAt of slots) {
    const day = dayFormat.format(startsAt);
    byDay.set(day, [...(byDay.get(day) ?? []), startsAt]);
  }
  const days = element("days");
  const times = element("times");
  /** @param {string} day */
  const pick = (day) => {
    for (const button of days.querySelectorAll("button")) {
      button.setAttribute("aria-selected", String(button.textContent === day));
    }
    times.replaceChildren(
      ...(byDay.get(day) ?? []).map((startsAt) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "time";
        button.textContent = timeFormat.format(startsAt);
        button.setAttribute("aria-pressed", String(startsAt === chosen));
        button.addEventListener("click", () => {
          chosen = startsAt;
          for (const other of times.querySelectorAll("button")) {
            other.setAttribute("aria-pressed", String(other === button));
          }
          submit.disabled = false;
        });
        return button;
      }),
    );
  };
  days.replaceChildren(
    ...[...byDay.keys()].map((day) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "day";
      button.role = "tab";
      button.textContent = day;
      button.addEventListener("click", () => {
        pick(day);
      });
      return button;
    }),
  );
  element("time-zone").textContent = `(${visitorTimeZone})`;
  pick([...byDay.keys()][0]);
}

/** @param {string} message */
function fail(message) {
  const error = element("error");
  error.textContent = message;
  error.hidden = false;
  show("form");
  submit.disabled = chosen === null;
}

/** @param {string} title @param {string} message */
function finish(title, message) {
  element("done-title").textContent = title;
  element("done-message").textContent = message;
  show("done");
}

/** Asks until the request's booking run has answered it, for at most a minute. */
async function waitForBooking(/** @type {string} */ requestId) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`api/bookings/${encodeURIComponent(requestId)}`);
    const status = await response.json();
    if (status.outcome !== "pending") {
      return status;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
  }
  return { outcome: "pending" };
}

/** @param {any} status */
function report(status) {
  switch (status.outcome) {
    case "booked": {
      finish(
        "You're booked",
        `${fullFormat.format(status.startsAt)}. We've sent a calendar invite to your email.`,
      );
      if (status.meetUrl) {
        const link = /** @type {HTMLAnchorElement} */ (element("meet-link"));
        link.href = status.meetUrl;
        link.hidden = false;
      }
      return;
    }
    case "email_has_booking":
      finish(
        "You already have a call booked",
        "This email address has an upcoming call. Check your email for its invite.",
      );
      return;
    case "slot_taken":
      fail("Someone just booked that time. Please pick another.");
      void loadSlots();
      return;
    case "failed":
      fail("We couldn't book that time. Please try again.");
      return;
    default:
      finish(
        "We're still booking your call",
        "This is taking longer than usual. Check your email for the invite shortly.",
      );
  }
}

async function loadSlots() {
  const response = await fetch("api/slots");
  const { slots } = await response.json();
  chosen = null;
  submit.disabled = true;
  if (slots.length === 0) {
    show("empty");
    return;
  }
  renderSlots(slots);
  if (element("waiting").hidden && element("done").hidden) {
    show("form");
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void book();
});

async function book() {
  element("error").hidden = true;
  if (chosen === null) {
    fail("Pick a time first.");
    return;
  }
  if (!form.reportValidity()) {
    return;
  }
  const fields = new FormData(form);
  show("waiting");
  const response = await fetch("api/bookings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      firstName: fields.get("firstName"),
      lastName: fields.get("lastName"),
      company: fields.get("company"),
      email: fields.get("email"),
      description: fields.get("description"),
      startsAt: chosen,
    }),
  });
  const answer = await response.json();
  if (response.status === 202) {
    report(await waitForBooking(answer.requestId));
  } else if (answer.outcome) {
    report(answer);
  } else {
    fail(answer.error ?? "Something went wrong. Please try again.");
  }
}

if (embedded) {
  const close = element("close");
  close.hidden = false;
  close.addEventListener("click", () => {
    // The website's snippet closes the popup only for a message from this site's origin.
    window.parent.postMessage("leyway-booking:close", "*");
  });
}

void loadSlots().catch(() => {
  element("loading").textContent = "We couldn't load the available times. Please try again later.";
});
