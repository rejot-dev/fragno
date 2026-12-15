import { createContext, use, type ReactNode } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from "react-email";

// Email clients resolve neither CSS custom properties nor oklch(), and many strip <style>, so
// emails inline these hex values. They mirror the light tokens in theme.css and the landing page,
// and must change with them. Emails stay light because dark-mode selectors are not reliably
// supported by email clients.
const PALETTE = {
  background: "#fbf9f8",
  panel: "#ffffff",
  border: "#ece9e6",
  stone: "#ececea",
  foreground: "#111827",
  muted: "#56647a",
  muted2: "#7a889d",
  ink: "#0b0b0a",
  inkForeground: "#ffffff",
};

// Mirror --font-sans and --font-heading. Most clients do not load web fonts, so recipients without
// Plus Jakarta Sans or Outfit installed see the system font.
const FONT_SANS =
  '"Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const FONT_HEADING =
  'Outfit, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/**
 * Whose message it is: Leyway's, or an app's that Leyway sends in its name. An app's email names
 * only the app, plus a small "Secured by Leyway" line: its recipients may not know Leyway, so
 * nothing else names it.
 */
export type TransactionalEmailBrand =
  | { kind: "backoffice"; homeUrl: string }
  | { kind: "app"; name: string; homeUrl: string; accentColor: string };

// The brand's color for calls to action: an app's accent, or Leyway's ink.
const AccentColor = createContext(PALETTE.ink);

// A branded message: the brand header, one heading and the body on a white card, and the brand
// footer. `preview` is the inbox snippet shown next to the subject; `reason` tells the recipient why
// they received the email, and the footer links to the brand's home.
export function TransactionalEmail({
  preview,
  heading,
  reason,
  brand,
  children,
}: {
  preview: string;
  heading: string;
  reason: string;
  brand: TransactionalEmailBrand;
  children: ReactNode;
}) {
  return (
    <Html lang="en">
      <Head>
        {/* Keeps clients that auto-darken from inverting the light palette. */}
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
      </Head>
      <Body
        style={{
          margin: 0,
          backgroundColor: PALETTE.background,
          padding: "40px 16px",
          fontFamily: FONT_SANS,
          color: PALETTE.foreground,
        }}
      >
        <Preview>{preview}</Preview>
        <Container style={{ maxWidth: "560px" }}>
          {brand.kind === "backoffice" ? <EmailHeader /> : <AppEmailHeader brand={brand} />}
          <Section
            style={{
              border: `1px solid ${PALETTE.border}`,
              borderRadius: "12px",
              backgroundColor: PALETTE.panel,
              // Any wider and the sign-in code overflows a 320px reading pane.
              padding: "32px",
            }}
          >
            {/* The landing page's section titles: Outfit Medium, set tight. */}
            <Heading
              as="h1"
              style={{
                margin: "0 0 16px",
                fontFamily: FONT_HEADING,
                fontSize: "32px",
                lineHeight: "36px",
                fontWeight: 500,
                letterSpacing: "-0.03em",
                color: PALETTE.ink,
              }}
            >
              {heading}
            </Heading>
            <AccentColor value={brand.kind === "app" ? brand.accentColor : PALETTE.ink}>
              {children}
            </AccentColor>
          </Section>
          {brand.kind === "backoffice" ? (
            <EmailFooter reason={reason} homeUrl={brand.homeUrl} />
          ) : (
            <AppEmailFooter reason={reason} brand={brand} />
          )}
        </Container>
      </Body>
    </Html>
  );
}

// Mirrors LandingHeader: the mark before the wordmark. An image, since most clients draw no SVG;
// email-logo.png is LeywayMark and LeywayWordmark rasterized (apps/backoffice/public/email-logo.svg).
// Clients that block images show its alt text instead. Always fetched from production, not from
// `homeUrl`: inboxes cannot reach a local or preview host, so only the public site serves it to
// every recipient. Not a link: the plain-text rendering would open on the home page's URL, ahead of
// the message's own link; the footer links home instead.
const LOGO_URL = "https://leyway.com/email-logo.png";

function EmailHeader() {
  return (
    <Section style={{ paddingBottom: "24px" }}>
      <Img
        src={LOGO_URL}
        width={140}
        height={32}
        alt="Leyway"
        style={{
          display: "block",
          border: 0,
          fontFamily: FONT_HEADING,
          fontSize: "24px",
          fontWeight: 500,
          color: PALETTE.ink,
        }}
      />
    </Section>
  );
}

// The app's name in its accent color. Text, not the app's logo: many clients block images.
function AppEmailHeader({ brand }: { brand: Extract<TransactionalEmailBrand, { kind: "app" }> }) {
  return (
    <Section style={{ paddingBottom: "24px" }}>
      <Text
        style={{
          margin: 0,
          fontFamily: FONT_HEADING,
          fontSize: "20px",
          lineHeight: "28px",
          fontWeight: 500,
          letterSpacing: "-0.02em",
          color: brand.accentColor,
        }}
      >
        {brand.name}
      </Text>
    </Section>
  );
}

// Mirrors LandingFooter: the tagline and the site, then the company and where it is made under a
// rule, preceded by why the recipient received the email.
function EmailFooter({ reason, homeUrl }: { reason: string; homeUrl: string }) {
  return (
    <Section style={{ padding: "24px 8px 0" }}>
      <Text
        style={{ margin: "0 0 24px", fontSize: "13px", lineHeight: "20px", color: PALETTE.muted }}
      >
        {reason}
      </Text>
      <Text
        style={{ margin: "0 0 16px", fontSize: "13px", lineHeight: "20px", color: PALETTE.muted }}
      >
        AI that shows its work.{" "}
        <Link
          href={homeUrl}
          style={{ fontWeight: 600, color: PALETTE.ink, textDecoration: "none" }}
        >
          {new URL(homeUrl).host}
        </Link>
      </Text>
      <Text
        style={{
          margin: 0,
          borderTop: `1px solid ${PALETTE.border}`,
          paddingTop: "16px",
          fontSize: "12px",
          lineHeight: "18px",
          color: PALETTE.muted2,
        }}
      >
        © {new Date().getFullYear()} ReJot Nederland B.V. · Made in Amsterdam, Netherlands
      </Text>
    </Section>
  );
}

function AppEmailFooter({
  reason,
  brand,
}: {
  reason: string;
  brand: Extract<TransactionalEmailBrand, { kind: "app" }>;
}) {
  return (
    <Section style={{ padding: "24px 8px 0" }}>
      <Text
        style={{ margin: "0 0 16px", fontSize: "13px", lineHeight: "20px", color: PALETTE.muted }}
      >
        {reason}
      </Text>
      <Text style={{ margin: 0, fontSize: "12px", lineHeight: "20px" }}>
        <Link
          href={brand.homeUrl}
          style={{ fontWeight: 600, color: brand.accentColor, textDecoration: "none" }}
        >
          {new URL(brand.homeUrl).host}
        </Link>
      </Text>
      <Text style={{ margin: 0, fontSize: "12px", lineHeight: "20px", color: PALETTE.muted2 }}>
        Secured by Leyway
      </Text>
    </Section>
  );
}

// A one-time code, large and spaced so it reads at a glance and copies as one word, on the stone of
// the landing page's light bands.
export function EmailCode({ code }: { code: string }) {
  return (
    <Text
      style={{
        margin: "0 0 24px",
        borderRadius: "12px",
        backgroundColor: PALETTE.stone,
        padding: "20px 16px",
        textAlign: "center",
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
        fontSize: "32px",
        lineHeight: "40px",
        fontWeight: 700,
        letterSpacing: "0.3em",
        color: PALETTE.ink,
      }}
    >
      {code}
    </Text>
  );
}

export function EmailParagraph({ children }: { children: ReactNode }) {
  return (
    <Text
      style={{ margin: "0 0 24px", fontSize: "16px", lineHeight: "28px", color: PALETTE.muted }}
    >
      {children}
    </Text>
  );
}

// The landing page's filled pill, in the brand's color, with its arrow as text so it survives
// clients that block images: the email's single call to action.
export function EmailButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button
      href={href}
      style={{
        boxSizing: "border-box",
        borderRadius: "9999px",
        backgroundColor: use(AccentColor),
        padding: "14px 24px",
        fontSize: "14px",
        lineHeight: "20px",
        fontWeight: 600,
        color: PALETTE.inkForeground,
        textDecoration: "none",
      }}
    >
      {children}&nbsp;&nbsp;→
    </Button>
  );
}

// Fine print below the call to action. Repeats `href` as plain text for clients that break the
// button, and puts it on its own line so the plain-text rendering does too.
export function EmailFootnote({ href, children }: { href: string; children: ReactNode }) {
  const accentColor = use(AccentColor);
  return (
    <Section
      style={{ marginTop: "40px", borderTop: `1px solid ${PALETTE.border}`, paddingTop: "20px" }}
    >
      <Text
        style={{ margin: "0 0 8px", fontSize: "13px", lineHeight: "20px", color: PALETTE.muted2 }}
      >
        {children}
      </Text>
      <Text style={{ margin: 0, fontSize: "13px", lineHeight: "20px", color: PALETTE.muted2 }}>
        If the button does not work, paste this link into your browser:
        <br />
        <Link href={href} style={{ color: accentColor, wordBreak: "break-all" }}>
          {href}
        </Link>
      </Text>
    </Section>
  );
}
