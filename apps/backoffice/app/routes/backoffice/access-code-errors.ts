import type { Locale } from "@fragno-private/design-system/i18n/locale";

type AccessCodeErrorCode = "access_code_required" | "access_code_invalid" | "access_code_expired";

/** What people read when an access code keeps them from creating an account. */
export const ACCESS_CODE_ERROR_CONTENT: Record<
  Locale,
  Record<AccessCodeErrorCode, { title: string; message: string }>
> = {
  en: {
    access_code_required: {
      title: "An access code is required",
      message: "Creating a Leyway account needs an access code. Ask an administrator for one.",
    },
    access_code_invalid: {
      title: "This access code is not valid",
      message: "Check the code in your sign-up link, or ask an administrator for a new one.",
    },
    access_code_expired: {
      title: "This access code has expired",
      message: "Ask an administrator for a new access code.",
    },
  },
  nl: {
    access_code_required: {
      title: "Je hebt een toegangscode nodig",
      message:
        "Voor een Leyway-account heb je een toegangscode nodig. Vraag er een aan een beheerder.",
    },
    access_code_invalid: {
      title: "Deze toegangscode is niet geldig",
      message: "Controleer de code in je aanmeldlink, of vraag een beheerder om een nieuwe.",
    },
    access_code_expired: {
      title: "Deze toegangscode is verlopen",
      message: "Vraag een beheerder om een nieuwe toegangscode.",
    },
  },
};
