import { LandingHeroDawn } from "../landing/hero-range";
import { LeywayLockup } from "./leyway-lockup";

export type LeywayBlogPostImageText = {
  title: string;
  /** The day it was published, as the post's page writes it under its title. */
  date: string;
};

/**
 * A blog post's link preview: the image LinkedIn, Slack and other sites show when someone shares
 * the post. It is laid out at the Open Graph size, 1200 × 630, and exported at twice it (a device
 * scale factor of 2). The title and the date stand in white on the homepage hero's dawn sky,
 * without its grain or mountains, with the logo above them. It is a still image, so the sky holds
 * still. Sites crop a preview's edges differently, so nothing sits near them: the inline margins
 * are the wider, as the wide image has the more room across.
 */
export function LeywayBlogPostImage({ title, date }: LeywayBlogPostImageText) {
  return (
    <div
      data-landing-dark
      data-landing-still
      className="relative flex h-[630px] w-[1200px] shrink-0 flex-col overflow-hidden bg-[var(--bo-charcoal)] px-space-1200 py-space-800 font-sans text-white"
    >
      <LandingHeroDawn />
      <LeywayLockup className="relative text-[40px]" />
      <h1 className="relative mt-auto font-heading text-[72px] leading-[1.05] font-semibold tracking-[-0.02em] text-balance">
        {title}
      </h1>
      <p className="relative mt-space-300 text-[28px] text-white/75">{date}</p>
    </div>
  );
}
