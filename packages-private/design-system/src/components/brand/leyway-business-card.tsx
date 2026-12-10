import type { ReactNode } from "react";

import { Icon } from "../icon";
import { LeywayLockup } from "./leyway-lockup";
import { LeywayMark } from "./leyway-mark";

/** Who a card is for, in the order its back lists them. */
export type LeywayBusinessCardPerson = {
  name: string;
  role: string;
  email: string;
  phone: string;
  website: string;
};

/**
 * The card's front: the landing page's closing band. The lockup stands alone on the band's stone,
 * large, over the mark as the closing's watermark, oversized in grays a step apart and sinking
 * below the card's bottom edge.
 */
export function LeywayBusinessCardFront() {
  return (
    <CardFace className="isolate bg-[var(--bo-stone)] text-[#111827]">
      <LeywayMark className="absolute -right-[6mm] -bottom-[3mm] -z-10 h-[38mm] translate-y-[30%] [--leyway-mark-back:#e4e4e0] [--leyway-mark-front:#dadad6] [--leyway-mark-ground:#cdcdc9]" />
      <div className="absolute inset-0 flex items-center p-[6mm]">
        <LeywayLockup className="text-[length:9mm]" />
      </div>
    </CardFace>
  );
}

/**
 * The card's back: the landing page's violet get-started band, with whose card it is and how to
 * reach them in white. The website sits in a filled round button like the band's "Start
 * automating", white with the violet for its text.
 */
export function LeywayBusinessCardBack({ person }: { person: LeywayBusinessCardPerson }) {
  return (
    <CardFace className="bg-[#463c96] text-white">
      <div className="absolute inset-0 flex flex-col justify-between p-[6mm]">
        <LeywayLockup className="text-[length:4mm]" />
        <div className="flex flex-col gap-[3.5mm]">
          <div>
            <p className="font-heading text-[5.6mm] leading-[1.05] font-medium tracking-[-0.03em]">
              {person.name}
            </p>
            <p className="mt-[1mm] text-[2.5mm] leading-tight text-white/75">{person.role}</p>
          </div>
          <div className="flex items-end justify-between gap-[3mm] border-t border-white/22 pt-[2.5mm]">
            <dl className="grid min-w-0 grid-cols-[max-content_1fr] gap-x-[2.5mm] gap-y-[0.9mm] text-[2.2mm] leading-tight">
              <ContactLine label="Email" value={person.email} />
              <ContactLine label="Phone" value={person.phone} />
            </dl>
            <p className="inline-flex h-[6.5mm] shrink-0 items-center gap-[1mm] rounded-full bg-white px-[3mm] text-[2.2mm] font-semibold text-[#463c96]">
              {/* Trimmed to cap height and baseline, so the letters center on the arrow, as in
                  every round button on the landing page. */}
              <span className="[text-box:trim-both_cap_alphabetic]">{person.website}</span>
              <Icon name="arrow-right" className="size-[2.2mm]" />
            </p>
          </div>
        </div>
      </div>
    </CardFace>
  );
}

// Cards are sized in millimetres, so they print at their real size: a European 85 × 55 mm card.
function CardFace({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div
      className={`relative h-[55mm] w-[85mm] shrink-0 overflow-hidden rounded-[3mm] font-sans shadow-[0_1px_2px_rgb(0_0_0/0.08),0_8px_24px_-12px_rgb(0_0_0/0.15)] ${className}`}
    >
      {children}
    </div>
  );
}

function ContactLine({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-white/60">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </>
  );
}
