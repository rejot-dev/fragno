import airtableUrl from "../../connection-icons/airtable.svg?url";
import asanaUrl from "../../connection-icons/asana.svg?url";
import calendlyUrl from "../../connection-icons/calendly.svg?url";
import discordUrl from "../../connection-icons/discord.svg?url";
import dropboxUrl from "../../connection-icons/dropbox.svg?url";
import figmaUrl from "../../connection-icons/figma.svg?url";
import githubUrl from "../../connection-icons/github.svg?url";
import gmailUrl from "../../connection-icons/gmail.svg?url";
import googleCalendarUrl from "../../connection-icons/google-calendar.svg?url";
import googleDriveUrl from "../../connection-icons/google-drive.svg?url";
import hubspotUrl from "../../connection-icons/hubspot.svg?url";
import jiraUrl from "../../connection-icons/jira.svg?url";
import linearUrl from "../../connection-icons/linear.svg?url";
import microsoftTeamsUrl from "../../connection-icons/microsoft-teams.svg?url";
import notionUrl from "../../connection-icons/notion.svg?url";
import onedriveUrl from "../../connection-icons/onedrive.svg?url";
import salesforceUrl from "../../connection-icons/salesforce.svg?url";
import shopifyUrl from "../../connection-icons/shopify.svg?url";
import slackUrl from "../../connection-icons/slack.svg?url";
import stripeUrl from "../../connection-icons/stripe.svg?url";
import trelloUrl from "../../connection-icons/trello.svg?url";
import whatsappUrl from "../../connection-icons/whatsapp.svg?url";
import xUrl from "../../connection-icons/x.svg?url";
import zoomUrl from "../../connection-icons/zoom.svg?url";
import type { LandingIntegration, LandingIntegrationCategory } from "./integrations";

// Stories stand in for the site's catalog snapshot with the connection icons this package ships.
const STORY_INTEGRATIONS: readonly LandingIntegration[] = [
  { id: "airtable", name: "Airtable", iconUrl: airtableUrl, categories: ["Productivity"] },
  { id: "asana", name: "Asana", iconUrl: asanaUrl, categories: ["Productivity"] },
  { id: "calendly", name: "Calendly", iconUrl: calendlyUrl, categories: ["Productivity"] },
  { id: "discord", name: "Discord", iconUrl: discordUrl, categories: ["Communication"] },
  { id: "dropbox", name: "Dropbox", iconUrl: dropboxUrl, categories: ["Storage"] },
  { id: "figma", name: "Figma", iconUrl: figmaUrl, categories: ["Design & Media"] },
  { id: "github", name: "GitHub", iconUrl: githubUrl, categories: ["Developer Tools"] },
  { id: "gmail", name: "Gmail", iconUrl: gmailUrl, categories: ["Communication"] },
  {
    id: "google-calendar",
    name: "Google Calendar",
    iconUrl: googleCalendarUrl,
    categories: ["Productivity"],
  },
  { id: "google-drive", name: "Google Drive", iconUrl: googleDriveUrl, categories: ["Storage"] },
  { id: "hubspot", name: "HubSpot", iconUrl: hubspotUrl, categories: ["Marketing"] },
  { id: "jira", name: "Jira", iconUrl: jiraUrl, categories: ["Developer Tools"] },
  { id: "linear", name: "Linear", iconUrl: linearUrl, categories: ["Developer Tools"] },
  {
    id: "microsoft-teams",
    name: "Microsoft Teams",
    iconUrl: microsoftTeamsUrl,
    categories: ["Communication"],
  },
  { id: "notion", name: "Notion", iconUrl: notionUrl, categories: ["Productivity"] },
  { id: "onedrive", name: "OneDrive", iconUrl: onedriveUrl, categories: ["Storage"] },
  { id: "salesforce", name: "Salesforce", iconUrl: salesforceUrl, categories: ["Marketing"] },
  { id: "shopify", name: "Shopify", iconUrl: shopifyUrl, categories: ["Finance"] },
  { id: "slack", name: "Slack", iconUrl: slackUrl, categories: ["Communication"] },
  { id: "stripe", name: "Stripe", iconUrl: stripeUrl, categories: ["Finance"] },
  { id: "trello", name: "Trello", iconUrl: trelloUrl, categories: ["Productivity"] },
  { id: "whatsapp", name: "WhatsApp", iconUrl: whatsappUrl, categories: ["Communication"] },
  { id: "x", name: "X", iconUrl: xUrl, categories: ["Social"] },
  { id: "zoom", name: "Zoom", iconUrl: zoomUrl, categories: ["Communication"] },
];

// Each category in the order its integrations first appear, holding them in the list's order.
export const STORY_INTEGRATION_CATEGORIES: readonly LandingIntegrationCategory[] = [
  ...new Set(STORY_INTEGRATIONS.flatMap(({ categories }) => categories)),
].map((name) => ({
  name,
  integrations: STORY_INTEGRATIONS.filter(({ categories }) => categories.includes(name)),
}));
