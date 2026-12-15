import { useEffect, useState } from "react";
import { render } from "react-email";

import {
  EmailButton,
  EmailFootnote,
  EmailParagraph,
  TransactionalEmail,
} from "./transactional-email";

export default { title: "Brand/Transactional email", tags: ["stable"] };

// An email is a whole HTML document, so it renders to markup inside an iframe rather than into the
// story's own document.
export function Invitation() {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void render(
      <TransactionalEmail
        preview="Create your Leyway account to get started."
        heading="You're invited"
        brand={{ kind: "backoffice", homeUrl: "https://leyway.com" }}
        reason="You received this email because someone invited you to Leyway. If you were not expecting it, you can ignore it."
      >
        <EmailParagraph>Create your Leyway account to get started.</EmailParagraph>
        <EmailButton href="https://leyway.com/backoffice/sign-up">Create account</EmailButton>
        <EmailFootnote href="https://leyway.com/backoffice/sign-up">
          This invitation expires in 7 days and only works for new-user@example.com.
        </EmailFootnote>
      </TransactionalEmail>,
    ).then((rendered) => {
      if (current) {
        setHtml(rendered);
      }
    });
    return () => {
      current = false;
    };
  }, []);

  return html === null ? (
    <p className="text-sm text-[var(--bo-muted)]">Rendering…</p>
  ) : (
    <iframe
      title="Invitation email"
      srcDoc={html}
      className="h-[640px] w-full max-w-2xl border-0"
    />
  );
}
