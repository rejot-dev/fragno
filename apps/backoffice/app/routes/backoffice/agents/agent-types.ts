import type { PiAgentListing } from "./agent-activity";

/** The scope's agents, read from its synchronized `pi` events once they are. */
export type PiAgentDirectoryState =
  | { status: "loading" }
  | { status: "ready"; agents: PiAgentListing[]; now: number }
  | { status: "unavailable"; message: string };
