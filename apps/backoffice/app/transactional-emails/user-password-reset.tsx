import {
  EmailButton,
  EmailFootnote,
  EmailParagraph,
  TransactionalEmail,
} from "@leyway/design-system/brand/transactional-email";

import type { ResendSendEmailInput } from "@fragno-dev/resend-fragment";

import { render } from "@react-email/render";

import { PASSWORD_RESET_TOKEN_LIFETIME_SECONDS } from "@/fragno/auth/password-policy";

type UserPasswordResetEmailProps = {
  email: string;
  resetUrl: string;
  /** Leyway's site, which the logo links to. */
  homeUrl: string;
};

export default function UserPasswordResetEmail({ resetUrl, homeUrl }: UserPasswordResetEmailProps) {
  return (
    <TransactionalEmail
      preview="Choose a new password for your Leyway account."
      heading="Reset your password"
      brand={{ kind: "backoffice", homeUrl }}
      reason="You received this email because a password reset was requested for your Leyway account. If that was not you, ignore this email. Your password will not change."
    >
      <EmailParagraph>
        Follow this link to choose a new password for your Leyway account.
      </EmailParagraph>
      <EmailButton href={resetUrl}>Reset password</EmailButton>
      <EmailFootnote href={resetUrl}>
        This link expires {PASSWORD_RESET_TOKEN_LIFETIME_SECONDS / 60} minutes after it was
        requested and can only be used once.
      </EmailFootnote>
    </TransactionalEmail>
  );
}

UserPasswordResetEmail.PreviewProps = {
  email: "user@example.com",
  resetUrl: "https://backoffice.example/backoffice/reset-password?token=preview-token",
  homeUrl: "https://backoffice.example",
} satisfies UserPasswordResetEmailProps;

export async function buildUserPasswordResetEmail(
  props: UserPasswordResetEmailProps,
): Promise<ResendSendEmailInput> {
  const message = <UserPasswordResetEmail {...props} />;
  return {
    to: props.email,
    subject: "Reset your Leyway password",
    html: await render(message),
    text: await render(message, { plainText: true }),
    tags: [
      { name: "category", value: "transactional" },
      { name: "event", value: "password-reset" },
    ],
  };
}
