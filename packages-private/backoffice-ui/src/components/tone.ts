import { BACKOFFICE_STATUS_TONES } from "@leyway/design-system/feedback/status-tone";
import { z } from "zod";

export const backofficeUiToneSchema = z.enum(BACKOFFICE_STATUS_TONES);
