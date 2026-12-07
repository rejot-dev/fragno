import { z } from "zod";

/** How connecting the CRM to Leyway ended, as the callback tells the Leyway settings page. */
export const connectOutcomeSchema = z.enum([
  "connected",
  "cancelled",
  "expired",
  "unavailable",
  "retry",
]);
export type ConnectOutcome = z.infer<typeof connectOutcomeSchema>;
