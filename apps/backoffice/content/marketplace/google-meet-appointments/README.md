# Google Meet appointments

Book calls with a Google Meet link in your own Google Calendar, and let visitors of your website
book a call with you.

- **Booking page.** A page, in Leyway's design, where visitors pick a free time and leave their
  name, email, optionally their company and what they would like to discuss. It can open in a popup
  on your website. Each email address can hold one upcoming call at a time.
- **Free times from your calendar.** The page offers the times within your opening hours when your
  calendar is free. A booked time disappears at once, and events you add in Google Calendar within
  the hour. Two visitors can't book the same time.
- **Invites with a Meet link.** A booked call lands in your Google Calendar with a Google Meet link,
  and the visitor gets an invitation.
- **Ask the assistant.** Ask it to schedule, move, or cancel a call, or to add or remove people;
  each change runs as an automation you can follow.

## Before you install

- **Personal workspace only.** The package books through your own Google Calendar, so it installs in
  your personal workspace, not in an organization or project.
- **Google Calendar connected first.** Connect it in your personal workspace under **Integrations**,
  or ask the assistant to "connect Google Calendar", and sign in to Google. The install looks for
  that connection; it doesn't work without one.

## Set it up

1. **Connect Google Calendar** in your personal workspace, as above.
2. **Install** this package in your personal workspace and approve its permissions. It uses them to
   find your Google Calendar connection, read and change your calendar through it, and keep your
   opening hours and bookings.
3. **Set up the booking page.** Ask the assistant: _"Set up my Google Meet booking page."_ It asks
   for:
   - your time zone;
   - your opening hours for each weekday;
   - how long a call lasts;
   - how much notice a booking needs;
   - how far ahead visitors may book.

   It then builds the page and gives you its link, with your free times on it.

4. **Put it on your website (optional).** Tell the assistant your website's address, such as
   `https://www.example.com`. It allows that website to show the page, and gives you a snippet that
   adds a "Book a call" button opening the page in a popup.

## Using it

- **Booked calls** appear in your Google Calendar. Move or cancel them there, or ask the assistant.
- **Changing your hours:** ask the assistant. The new free times show up right away.
- **Busy in Google Calendar:** events you add there take up to an hour to hide those times; a
  visitor can still never book a time that's taken.
- **Another Google account:** connect it, then install the package again, so it books through the
  new account.
- **The page shows no times:** check that your opening hours are set and that Google Calendar is
  still connected under **Integrations**.

## Permissions

| Permission                        | Used to                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Read integrations and connections | Find your Google Calendar connection when installing.                                                                                |
| Execute integrations              | Read free times, create and change events, and send invites. The package's automations use only the connection the install recorded. |
| Emit events                       | Tell the booking page its free times and each request's outcome, which is all the page reads.                                        |
| Read packages                     | Look up which Google Calendar connection the install recorded.                                                                       |
| Read and change stored values     | Keep your opening hours and bookings.                                                                                                |

The install itself runs with the permissions you approve, without limiting integrations to one
connection; it only reads your connections to find Google Calendar.
