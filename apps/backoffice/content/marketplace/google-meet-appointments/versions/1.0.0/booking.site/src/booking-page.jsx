import { Tabs } from "@base-ui/react/tabs";
import { Button, IconButton } from "@leyway/design-system/controls/button";
import { Field } from "@leyway/design-system/controls/field";
import { Input } from "@leyway/design-system/controls/input";
import { TextArea } from "@leyway/design-system/controls/text-area";
import { Callout } from "@leyway/design-system/feedback/callout";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { Spinner } from "@leyway/design-system/feedback/spinner";
import { Icon } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { useEffect, useState } from "react";

import { fetchSlots, requestBooking } from "./api.js";

const visitorTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "short" });

/**
 * What the page shows: the times while they load or when there are none, the form, the booking
 * while its run decides, or how it went.
 *
 * @typedef {{ kind: "loading" }
 *   | { kind: "unavailable" }
 *   | { kind: "empty" }
 *   | { kind: "form"; slots: number[] }
 *   | { kind: "booking"; slots: number[] }
 *   | { kind: "done"; tone: "live" | "info"; title: string; message: string; meetUrl: string | null }} View
 */

/** @param {{ embedded: boolean }} props */
export function BookingPage({ embedded }) {
  const [view, setView] = useState(/** @type {View} */ ({ kind: "loading" }));
  const [chosen, setChosen] = useState(/** @type {number | null} */ (null));
  const [error, setError] = useState(/** @type {string | null} */ (null));

  const reload = async () => {
    const slots = await fetchSlots();
    setChosen(null);
    setView(slots.length === 0 ? { kind: "empty" } : { kind: "form", slots });
  };

  useEffect(() => {
    reload().catch(() => {
      setView({ kind: "unavailable" });
    });
  }, []);

  /** @param {import("react").SyntheticEvent<HTMLFormElement, SubmitEvent>} event */
  const submit = async (event) => {
    event.preventDefault();
    if (view.kind !== "form") {
      return;
    }
    setError(null);
    if (chosen === null) {
      setError("Pick a time first.");
      return;
    }
    const form = event.currentTarget;
    if (!form.reportValidity()) {
      return;
    }
    const fields = new FormData(form);
    const text = (/** @type {string} */ name) => String(fields.get(name) ?? "");
    setView({ kind: "booking", slots: view.slots });
    /** @type {import("./api.js").BookingAnswer} */
    let answer;
    try {
      answer = await requestBooking({
        firstName: text("firstName"),
        lastName: text("lastName"),
        company: text("company"),
        email: text("email"),
        description: text("description"),
        startsAt: chosen,
      });
    } catch {
      answer = { outcome: "failed" };
    }
    switch (answer.outcome) {
      case "booked":
        setView({
          kind: "done",
          tone: "live",
          title: "You're booked",
          message: `${fullFormat.format(answer.startsAt)}. We've sent a calendar invite to your email.`,
          meetUrl: answer.meetUrl,
        });
        return;
      case "email_has_booking":
        setView({
          kind: "done",
          tone: "info",
          title: "You already have a call booked",
          message: "This email address has an upcoming call. Check your email for its invite.",
          meetUrl: null,
        });
        return;
      case "slot_taken":
        setError("Someone just booked that time. Please pick another.");
        await reload().catch(() => {
          setView({ kind: "unavailable" });
        });
        return;
      case "pending":
        setView({
          kind: "done",
          tone: "info",
          title: "We're still booking your call",
          message: "This is taking longer than usual. Check your email for the invite shortly.",
          meetUrl: null,
        });
        return;
      case "failed":
        setError("We couldn't book that time. Please try again.");
        setView({ kind: "form", slots: view.slots });
        return;
      case "refused":
        setError(answer.error);
        setView({ kind: "form", slots: view.slots });
    }
  };

  return (
    <main className="mx-auto w-full max-w-2xl px-page py-section">
      <header className="flex items-start justify-between gap-gutter">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--bo-fg)]">Book a call</h1>
          <p className="mt-stack text-sm text-[var(--bo-muted)]">
            Pick a time and we'll send you a Google Meet invite.
          </p>
        </div>
        {embedded ? (
          <IconButton
            label="Close"
            // The website's snippet closes the popup only for a message from this site's origin.
            onClick={() => {
              window.parent.postMessage("leyway-booking:close", "*");
            }}
          >
            <Icon name="x" className="size-4" />
          </IconButton>
        ) : null}
      </header>

      <div className="mt-heading">
        {view.kind === "loading" ? <Working>Loading available times…</Working> : null}
        {view.kind === "unavailable" ? (
          <Callout tone="failed" title="We couldn't load the available times">
            Please try again later.
          </Callout>
        ) : null}
        {view.kind === "empty" ? (
          <Callout tone="muted" title="No times available">
            There are no times available right now. Please check back later.
          </Callout>
        ) : null}
        {view.kind === "form" || view.kind === "booking" ? (
          <form
            noValidate
            onSubmit={(event) => {
              void submit(event);
            }}
            className="flex flex-col gap-space-400"
          >
            <TimePicker slots={view.slots} chosen={chosen} onChoose={setChosen} />
            <div className="bo-panel-surface bg-[var(--bo-panel)] p-card">
              <Details />
            </div>
            {error === null ? null : <InlineAlert>{error}</InlineAlert>}
            {view.kind === "booking" ? (
              <Working>Booking your call…</Working>
            ) : (
              <Button type="submit" variant="solid" disabled={chosen === null} className="w-full">
                Book this time
              </Button>
            )}
          </form>
        ) : null}
        {view.kind === "done" ? (
          <Callout tone={view.tone} title={view.title}>
            <p>{view.message}</p>
            {view.meetUrl === null ? null : (
              <a
                href={view.meetUrl}
                target="_blank"
                rel="noopener"
                className="mt-space-100 inline-flex items-center gap-space-050 font-semibold text-[var(--bo-fg)] underline underline-offset-4"
              >
                <Icon name="video" className="size-4" />
                Open the Google Meet link
              </a>
            )}
          </Callout>
        ) : null}
      </div>
    </main>
  );
}

/**
 * The days with free times, and the times of the day picked, in the visitor's time zone.
 *
 * @param {{ slots: number[]; chosen: number | null; onChoose: (startsAt: number | null) => void }} props
 */
function TimePicker({ slots, chosen, onChoose }) {
  /** @type {Map<string, number[]>} */
  const byDay = new Map();
  for (const startsAt of slots) {
    const day = dayFormat.format(startsAt);
    byDay.set(day, [...(byDay.get(day) ?? []), startsAt]);
  }
  const days = [...byDay.keys()];
  const [picked, setPicked] = useState(/** @type {string | null} */ (null));
  const day = picked !== null && byDay.has(picked) ? picked : days[0];

  // The days are tabs, as in Backoffice's tab headers, each showing its free times beneath; the
  // header sits on the page, as the selected tab opens onto what lies under it.
  return (
    // A fieldset is as wide as its content unless told otherwise, which would leave every day
    // room in the tab row and none in the More menu.
    <fieldset className="min-w-0">
      <legend className="text-sm font-semibold text-[var(--bo-fg)]">Choose a time</legend>
      <p className="mt-stack text-xs text-[var(--bo-muted)]">
        Times are shown in {visitorTimeZone}.
      </p>
      <Tabs.Root value={day} className="mt-space-200">
        <BackofficeTabHeader
          trail={[]}
          items={days.map((name) => ({
            id: name,
            label: name,
            icon: null,
            active: name === day,
            onSelect: () => {
              setPicked(name);
              // A time stays chosen only while its day is shown, so the form never books a time
              // the visitor no longer sees.
              if (chosen !== null && !(byDay.get(name) ?? []).includes(chosen)) {
                onChoose(null);
              }
            },
          }))}
          ariaLabel="Days"
          trailing={null}
          options={null}
        />
        {days.map((name) => (
          <Tabs.Panel
            key={name}
            value={name}
            className="grid grid-cols-3 gap-space-100 pt-space-200 sm:grid-cols-4"
          >
            {(byDay.get(name) ?? []).map((startsAt) => (
              <Button
                key={startsAt}
                aria-pressed={startsAt === chosen}
                variant={startsAt === chosen ? "accent" : "secondary"}
                onClick={() => {
                  onChoose(startsAt);
                }}
              >
                {timeFormat.format(startsAt)}
              </Button>
            ))}
          </Tabs.Panel>
        ))}
      </Tabs.Root>
    </fieldset>
  );
}

function Details() {
  return (
    <fieldset className="flex flex-col gap-space-200">
      <legend className="text-sm font-semibold text-[var(--bo-fg)]">Your details</legend>
      <div className="mt-space-150 grid gap-gutter sm:grid-cols-2">
        <Field label="First name" required>
          <Input
            name="firstName"
            autoComplete="given-name"
            maxLength={100}
            required
            className="w-full"
          />
        </Field>
        <Field label="Last name" required>
          <Input
            name="lastName"
            autoComplete="family-name"
            maxLength={100}
            required
            className="w-full"
          />
        </Field>
      </div>
      <Field label="Email" required>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          required
          className="w-full"
        />
      </Field>
      <Field label="Company">
        <Input name="company" autoComplete="organization" maxLength={200} className="w-full" />
      </Field>
      <Field label="What would you like to discuss?">
        <TextArea name="description" rows={4} maxLength={2000} />
      </Field>
    </fieldset>
  );
}

/** @param {{ children: import("react").ReactNode }} props */
function Working({ children }) {
  return (
    <p role="status" className="flex items-center gap-space-100 text-sm text-[var(--bo-muted)]">
      <Spinner />
      {children}
    </p>
  );
}
