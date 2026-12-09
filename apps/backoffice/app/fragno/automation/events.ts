import { type AutomationEventRecord, automationEventRecordSchema } from "@leyway/api/v0/events";

export const normalizeAutomationEventRecord = (entry: unknown): AutomationEventRecord =>
  automationEventRecordSchema.parse(entry);
