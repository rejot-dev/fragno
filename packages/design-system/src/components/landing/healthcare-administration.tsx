import { type RefObject, useEffect, useRef, useState } from "react";

import { cn } from "../../cn";
import { LeywayMark } from "../brand/leyway-mark";
import { pillClassName, PillArrow, PillLabel } from "../controls/pill-button";
import { type FileType, FileTypeIcon } from "../files/file-type-icon";
import { type Locale, useLocale } from "../i18n/locale";
import { Icon, type IconName } from "../icon";
import { LandingHeroDawn, LandingHeroRange } from "./hero-range";
import { LandingFrame } from "./landing-frame";
import {
  LANDING_SECTION_INTRO_CLASS_NAME,
  LANDING_SECTION_TITLE_CLASS_NAME,
  LandingColumn,
  LandingPageColumn,
  LandingSection,
} from "./landing-section";
import { PanelLabel, StepTag } from "./workflow-steps";

const DEMO_EMAIL = "founders@leyway.com";

// The standards Leyway will be certified against, shown by their marks, each linking to the
// standard's page on iso.org. Certification has not started yet, so each one carries an asterisk
// that leads to the note at the foot of the page. The marks are ISO's, so the app supplies them
// rather than the published design system.
export type LandingCertificationId = "27001" | "42001";

const CERTIFICATIONS: readonly {
  id: LandingCertificationId;
  standard: string;
  href: string;
}[] = [
  {
    id: "27001",
    standard: "ISO/IEC 27001",
    href: "https://www.iso.org/standard/27001",
  },
  {
    id: "42001",
    standard: "ISO/IEC 42001",
    href: "https://www.iso.org/standard/42001",
  },
];
const CERTIFICATION_NOTE_ID = "certification-note";

// The criteria are an illustration of the kind a support scheme sets, not any one government's
// rules, so the page fits every scheme it is shown to.
const CRITERIA = ["daily-living", "home", "network", "provision"] as const;

type Criterion = (typeof CRITERIA)[number];

/** What the audit found for one criterion: backed by the file, contradicted by it, or not covered. */
type Finding = "supported" | "conflicting" | "missing";

const FINDING_DISPLAY = {
  supported: {
    icon: "check",
    className: "bg-[var(--bo-live-bg)] text-[var(--bo-live)]",
  },
  conflicting: {
    icon: "alert-triangle",
    className: "bg-[var(--bo-failed-bg)] text-[var(--bo-failed)]",
  },
  missing: {
    icon: "help-circle",
    className: "bg-[var(--bo-waiting-bg)] text-[var(--bo-waiting)]",
  },
} satisfies Record<Finding, { icon: IconName; className: string }>;

// An invented case, so the page shows a real audit without a real applicant. What the audit found
// for each criterion; the copy says what it found it in.
const AUDITED_FINDINGS: readonly { criterion: Criterion; finding: Finding }[] = [
  { criterion: "daily-living", finding: "supported" },
  { criterion: "home", finding: "conflicting" },
  { criterion: "network", finding: "missing" },
  { criterion: "provision", finding: "supported" },
];
const SUPPORTED_COUNT = AUDITED_FINDINGS.filter((row) => row.finding === "supported").length;
const SUGGESTION_COUNT = 2;

/** A measure the performance view charts, and how its values read. */
type Measure = "count" | "percent" | "days";

/**
 * A measure of the process month by month, and how the performance view charts it: a count as
 * columns from zero, a rate or a duration as a line on the range it moves in.
 */
type Trend = {
  id: "audited" | "agreed" | "missing-evidence" | "days";
  values: readonly number[];
  form: "columns" | "line";
  domain: { min: number; max: number; ticks: readonly number[] };
  better: "higher" | "lower";
  measure: Measure;
};

// Illustrative figures for the performance view: none is a customer's measured result. They start
// in April, the month the audit went live, so each trend shows what auditing changed.
const TRENDS: readonly Trend[] = [
  {
    id: "audited",
    values: [96, 188, 264, 341, 372, 398, 421, 433, 430],
    form: "columns",
    domain: { min: 0, max: 500, ticks: [0, 250, 500] },
    better: "higher",
    measure: "count",
  },
  {
    id: "agreed",
    values: [78, 80, 83, 85, 86, 88, 89, 90, 91],
    form: "line",
    domain: { min: 70, max: 100, ticks: [70, 85, 100] },
    better: "higher",
    measure: "percent",
  },
  {
    id: "missing-evidence",
    values: [15, 14, 12, 11, 9, 8, 7, 6, 6],
    form: "line",
    domain: { min: 0, max: 20, ticks: [0, 10, 20] },
    better: "lower",
    measure: "percent",
  },
  {
    id: "days",
    values: [26, 25, 24, 22, 21, 20, 19, 18, 17],
    form: "line",
    domain: { min: 10, max: 30, ticks: [10, 20, 30] },
    better: "lower",
    measure: "days",
  },
];

const MISMATCHES_BY_CRITERION: readonly { criterion: Criterion; value: number }[] = [
  { criterion: "network", value: 38 },
  { criterion: "home", value: 27 },
  { criterion: "daily-living", value: 21 },
  { criterion: "provision", value: 14 },
];

type EvidenceKind = "gp-report" | "ot-assessment" | "network-statement" | "income";

const EVIDENCE_REQUESTED: readonly { kind: EvidenceKind; value: number }[] = [
  { kind: "gp-report", value: 212 },
  { kind: "ot-assessment", value: 164 },
  { kind: "network-statement", value: 131 },
  { kind: "income", value: 88 },
];

/** Who acts in a step of the rollout: Leyway's workflows, or the people who run the process. */
type Actor = "leyway" | "people";

type PhaseId = "audit" | "prepare" | "propose" | "keep-current";

/**
 * Where Leyway goes after the audit, step by step. `flow` is who acts first and who answers, in
 * the order the copy's flow names their moves: in the first step people decide and Leyway checks;
 * from the second on, Leyway does the work first and people review it. People make every decision
 * in every step.
 */
const PHASES: readonly { id: PhaseId; flow: readonly [Actor, Actor] }[] = [
  { id: "audit", flow: ["people", "leyway"] },
  { id: "prepare", flow: ["leyway", "people"] },
  { id: "propose", flow: ["leyway", "people"] },
  { id: "keep-current", flow: ["leyway", "people"] },
];

type AssuranceId = "people-decide" | "recorded" | "eu" | "access";

const ASSURANCES: readonly { id: AssuranceId; icon: IconName }[] = [
  { id: "people-decide", icon: "user-check" },
  { id: "recorded", icon: "list" },
  { id: "eu", icon: "map-pin" },
  { id: "access", icon: "lock" },
];

type DocumentId = "application" | "gp-report" | "insurer-letter" | "home-visit";

const SCENES = [
  { kind: "documents", icon: "inbox" },
  { kind: "report", icon: "upload" },
  { kind: "audit", icon: "shield" },
] as const satisfies readonly { kind: string; icon: IconName }[];

type Scene = (typeof SCENES)[number]["kind"];

/** Everything the page says, in one language. */
type HealthcareCopy = {
  /** The locale numbers are written in. */
  numberLocale: string;
  demoSubject: string;
  bookDemo: string;
  hero: { title: string; lede: string; seeAudit: string };
  certifications: {
    scopes: Record<LandingCertificationId, string>;
    linkLabel: (standard: string, scope: string) => string;
    noteLinkLabel: string;
    note: string;
  };
  criteria: Record<Criterion, string>;
  findings: Record<Finding, string>;
  auditedCase: {
    id: string;
    request: string;
    decision: string;
    details: Record<Criterion, string>;
    suggestions: readonly string[];
  };
  sections: {
    run: { title: string; body: string };
    finding: { title: string; body: string };
    performance: { title: string; body: string };
    phases: { title: string; intro: string };
    closing: string;
  };
  step: (number: number) => string;
  actors: Record<Actor, string>;
  phases: Record<PhaseId, { title: string; body: string; flow: readonly [string, string] }>;
  assurances: Record<AssuranceId, string>;
  audit: {
    label: string;
    figureLabel: (caseId: string) => string;
    eyebrow: (caseId: string) => string;
    sentToReviewer: string;
    auditing: string;
    checking: string;
    decided: string;
    evidenceSupports: string;
    criteriaCount: (supported: number, total: number) => string;
    verdict: (supported: number, total: number) => string;
    suggestions: (count: number) => string;
    nextSteps: string;
  };
  performance: {
    label: string;
    months: readonly string[];
    firstMonth: string;
    trends: Record<Trend["id"], string>;
    units: Record<Measure, string>;
    days: (value: number) => string;
    since: (month: string) => string;
    chartLabel: (label: string) => string;
    byMonth: (label: string) => string;
    inMonth: (month: string) => string;
    mismatches: string;
    evidenceRequested: string;
    evidence: Record<EvidenceKind, string>;
  };
  run: {
    label: (caseId: string) => string;
    scenes: Record<Scene, string>;
    pause: string;
    play: string;
    caseSystem: string;
    connected: string;
    sending: (count: number) => string;
    documentsFromSystem: string;
    receiving: (files: readonly string[]) => string;
    listening: string;
    caseFile: string;
    fromSystem: string;
    reading: string;
    documentCount: (count: number) => string;
    documents: Record<DocumentId, { name: string; file: string }>;
    assessorReport: string;
    waiting: string;
    notWritten: string;
    criteria: string;
    auditPending: string;
    holds: (count: number, total: number) => string;
    fails: (count: number, total: number) => string;
    conflicts: (detail: string) => string;
    noEvidence: (detail: string) => string;
    upload: {
      title: string;
      signedIn: string;
      drop: string;
      drag: string;
      formats: string;
      uploading: string;
      uploaded: string;
      readFrom: string;
      file: string;
      decision: string;
      readings: readonly { label: string; value: string }[];
    };
  };
};

const EN: HealthcareCopy = {
  numberLocale: "en-US",
  demoSubject: "Leyway for healthcare administration",
  bookDemo: "Book a demo",
  hero: {
    title: "Every eligibility decision, checked against its evidence.",
    lede: "Your assessors weigh reports, calls, and home visits against the criteria for extra support. Leyway audits every decision against the same evidence, shows where they disagree, and suggests what to request when evidence is missing.",
    seeAudit: "See how the audit works",
  },
  certifications: {
    scopes: { "27001": "Information security", "42001": "AI management" },
    linkLabel: (standard, scope) =>
      `${standard}, ${scope.toLowerCase()}, on iso.org (opens in a new tab)`,
    noteLinkLabel: "Certification starts in January 2027, see the note at the end of the page",
    note: "* Leyway starts the certification process for ISO/IEC 27001 (information security) and ISO/IEC 42001 (AI management) in January 2027.",
  },
  criteria: {
    "daily-living": "Needs help with daily living",
    home: "The home does not suit their condition",
    network: "Their own network cannot provide the help",
    provision: "No other provision already covers it",
  },
  findings: { supported: "Supported", conflicting: "Conflicting", missing: "Missing" },
  auditedCase: {
    id: "Case 2026-0418",
    request: "Home care, six hours a week",
    decision: "Granted in full",
    details: {
      "daily-living": "GP report of 2 October and the home visit of 14 October",
      home: "The application notes stairs to the bedroom; the home visit found a ground-floor flat",
      network: "Nothing on file about family or neighbours who help today",
      provision: "Letter from the health insurer of 9 October",
    },
    suggestions: [
      "Ask the applicant who helps them now, and add their answer to the case.",
      "Confirm the floor plan with the social worker who made the home visit.",
    ],
  },
  sections: {
    run: {
      title: "Watch one case run, from first document to audit.",
      body: "Leyway listens for evidence on the case and checks each document against the criteria as it lands. Then it waits for the assessor’s report, and audits their decision against everything on file.",
    },
    finding: {
      title: "See where a decision and its evidence disagree.",
      body: "Each audit ties every criterion to the documents behind it. A reviewer sees at a glance what supports the decision, what contradicts it, and what nobody has asked for yet, with a suggestion for each gap.",
    },
    performance: {
      title: "Know how the process performs.",
      body: "Every audit is a recorded run, so the process becomes measurable month by month: how often decisions agree with the criteria, how often evidence is missing, and how long cases wait for a decision, next to which criteria are applied unevenly and which evidence is requested most.",
    },
    phases: {
      title: "Start with audit. Grow from there.",
      intro:
        "Each step hands Leyway more of the work, until it proposes the decision and your assessors only review it. People make every decision along the way.",
    },
    closing: "Your assessors decide. Leyway shows the work.",
  },
  step: (number) => `Step ${number}: `,
  actors: { leyway: "Leyway", people: "People" },
  phases: {
    audit: {
      title: "Audit every decision",
      body: "Leyway checks decisions after assessors make them, so nothing about how they work changes on day one.",
      flow: ["The assessor decides", "Checks it against the evidence"],
    },
    prepare: {
      title: "Prepare each case",
      body: "Evidence arrives mapped to the criteria, with what is missing already requested.",
      flow: ["Gathers the evidence, requests gaps", "The assessor decides"],
    },
    propose: {
      title: "Propose the decision",
      body: "A workflow drafts the decision and its reasons, so the assessor starts from a proposal instead of auditing after the fact.",
      flow: ["Proposes the decision", "The assessor reviews and signs"],
    },
    "keep-current": {
      title: "Keep the criteria current",
      body: "When the policy changes, the workflow changes with it, and the audit shows the effect.",
      flow: ["Updates the workflow", "The policy owner approves"],
    },
  },
  assurances: {
    "people-decide": "People make every decision",
    recorded: "Every step is recorded",
    eu: "Hosted in the EU",
    access: "Only the access you approve",
  },
  audit: {
    label: "Audit",
    figureLabel: (caseId) => `An audit of ${caseId}`,
    eyebrow: (caseId) => `Audit · ${caseId}`,
    sentToReviewer: "Sent to a reviewer",
    auditing: "Auditing",
    checking: "Checking",
    decided: "The assessor decided",
    evidenceSupports: "The evidence supports",
    criteriaCount: (supported, total) => `${supported} of ${total} criteria`,
    verdict: (supported, total) => `The evidence supports ${supported} of ${total} criteria.`,
    suggestions: (count) => `${count} suggestions for the reviewer.`,
    nextSteps: "Suggested next steps",
  },
  performance: {
    label: "Process performance",
    months: ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    firstMonth: "April",
    trends: {
      audited: "Decisions audited a month",
      agreed: "Agreed with the audit",
      "missing-evidence": "Decided with evidence missing",
      days: "Median days to a decision",
    },
    units: { count: "", percent: " pts", days: " days" },
    days: (value) => `${value} days`,
    since: (month) => ` since ${month}`,
    chartLabel: (label) => `${label} by month. Use the arrow keys to read each month.`,
    byMonth: (label) => `${label} by month`,
    inMonth: (month) => ` in ${month}`,
    mismatches: "Where decisions and audits disagree",
    evidenceRequested: "Evidence requested most often",
    evidence: {
      "gp-report": "A current GP report",
      "ot-assessment": "An occupational therapist’s assessment",
      "network-statement": "A statement from the applicant’s network",
      income: "An income statement",
    },
  },
  run: {
    label: (caseId) => `The run of ${caseId}, from its first document to its audit`,
    scenes: {
      documents: "Evidence arrives",
      report: "The assessor reports",
      audit: "Leyway audits",
    },
    pause: "Pause the case run",
    play: "Play the case run",
    caseSystem: "Case system",
    connected: "Connected",
    sending: (count) => (count > 1 ? `Sending ${count} documents` : "Sending a document"),
    documentsFromSystem: "Documents from the case system",
    receiving: (files) => `Receiving ${files.join(" and ")}`,
    listening: "Listening",
    caseFile: "Case file",
    fromSystem: "From the case system",
    reading: "Reading",
    documentCount: (count) => `${count} documents`,
    documents: {
      application: { name: "Application form", file: "application.pdf" },
      "gp-report": { name: "GP report, 2 October", file: "gp-report.pdf" },
      "insurer-letter": { name: "Letter from the health insurer", file: "insurer-letter.pdf" },
      "home-visit": { name: "Home visit notes, 14 October", file: "home-visit.docx" },
    },
    assessorReport: "Assessor’s report",
    waiting: "Waiting",
    notWritten: "Not written yet",
    criteria: "Criteria",
    auditPending: "Runs when the assessor’s report arrives.",
    holds: (count, total) => `Holds on ${count} of ${total}`,
    fails: (count, total) => `Fails on ${count} of ${total}`,
    conflicts: (detail) => `The evidence conflicts: ${detail}`,
    noEvidence: (detail) => `No evidence: ${detail}`,
    upload: {
      title: "Upload your report",
      signedIn: "Signed in as the assessor",
      drop: "Drop to upload",
      drag: "Drag your report here",
      formats: "Word or PDF",
      uploading: "Uploading",
      uploaded: "Uploaded",
      readFrom: "Read from the report",
      file: "assessor-report.docx",
      decision: "Decision",
      readings: [
        { label: "Care", value: "Six hours a week" },
        { label: "Evidence cited", value: "GP report, home visit" },
      ],
    },
  },
};

const NL: HealthcareCopy = {
  numberLocale: "nl-NL",
  demoSubject: "Leyway voor zorgadministratie",
  bookDemo: "Plan een demo",
  hero: {
    title: "Elk besluit over extra ondersteuning, getoetst aan het bewijs.",
    lede: "Je beoordelaars wegen verslagen, gesprekken en huisbezoeken af tegen de criteria voor extra ondersteuning. Leyway toetst elk besluit aan hetzelfde bewijs, laat zien waar ze afwijken en stelt voor wat je opvraagt als er bewijs ontbreekt.",
    seeAudit: "Bekijk hoe de toetsing werkt",
  },
  certifications: {
    scopes: { "27001": "Informatiebeveiliging", "42001": "AI-management" },
    linkLabel: (standard, scope) =>
      `${standard}, ${scope.toLowerCase()}, op iso.org (opent in een nieuw tabblad)`,
    noteLinkLabel: "Certificering start in januari 2027, zie de noot onderaan de pagina",
    note: "* Leyway start in januari 2027 het certificeringstraject voor ISO/IEC 27001 (informatiebeveiliging) en ISO/IEC 42001 (AI-management).",
  },
  criteria: {
    "daily-living": "Heeft hulp nodig bij dagelijkse activiteiten",
    home: "De woning past niet bij de aandoening",
    network: "Het eigen netwerk kan de hulp niet bieden",
    provision: "Geen andere voorziening dekt dit al",
  },
  findings: { supported: "Onderbouwd", conflicting: "Tegenstrijdig", missing: "Ontbreekt" },
  auditedCase: {
    id: "Dossier 2026-0418",
    request: "Thuiszorg, zes uur per week",
    decision: "Volledig toegekend",
    details: {
      "daily-living": "Verslag van de huisarts van 2 oktober en het huisbezoek van 14 oktober",
      home: "De aanvraag noemt een trap naar de slaapkamer; bij het huisbezoek bleek het een benedenwoning",
      network: "Niets in het dossier over familie of buren die nu helpen",
      provision: "Brief van de zorgverzekeraar van 9 oktober",
    },
    suggestions: [
      "Vraag de aanvrager wie nu helpt, en voeg het antwoord toe aan het dossier.",
      "Controleer de plattegrond bij de maatschappelijk werker die het huisbezoek deed.",
    ],
  },
  sections: {
    run: {
      title: "Volg één dossier, van eerste document tot toetsing.",
      body: "Leyway luistert naar bewijs dat binnenkomt op het dossier en toetst elk document aan de criteria zodra het er is. Daarna wacht het op het rapport van de beoordelaar en toetst het besluit aan alles wat in het dossier zit.",
    },
    finding: {
      title: "Zie waar een besluit en het bewijs uiteenlopen.",
      body: "Elke toetsing koppelt elk criterium aan de documenten erachter. Een reviewer ziet in één oogopslag wat het besluit onderbouwt, wat het tegenspreekt en waar nog niemand om heeft gevraagd, met een voorstel voor elk gat.",
    },
    performance: {
      title: "Weet hoe het proces presteert.",
      body: "Elke toetsing is een vastgelegde run, dus het proces wordt maand na maand meetbaar: hoe vaak besluiten aansluiten bij de criteria, hoe vaak bewijs ontbreekt en hoe lang dossiers op een besluit wachten, naast welke criteria ongelijk worden toegepast en welk bewijs het vaakst wordt opgevraagd.",
    },
    phases: {
      title: "Begin met toetsen. Groei vanaf daar.",
      intro:
        "Elke stap geeft Leyway meer van het werk, tot het het besluit voorstelt en je beoordelaars het alleen nog beoordelen. Mensen nemen onderweg elk besluit.",
    },
    closing: "Je beoordelaars beslissen. Leyway laat het werk zien.",
  },
  step: (number) => `Stap ${number}: `,
  actors: { leyway: "Leyway", people: "Mensen" },
  phases: {
    audit: {
      title: "Toets elk besluit",
      body: "Leyway controleert besluiten nadat beoordelaars ze nemen, dus op dag één verandert er niets aan hoe ze werken.",
      flow: ["De beoordelaar beslist", "Toetst het aan het bewijs"],
    },
    prepare: {
      title: "Bereid elk dossier voor",
      body: "Bewijs komt binnen gekoppeld aan de criteria, en wat ontbreekt is al opgevraagd.",
      flow: ["Verzamelt het bewijs, vraagt gaten op", "De beoordelaar beslist"],
    },
    propose: {
      title: "Stel het besluit voor",
      body: "Een workflow schrijft het besluit en de onderbouwing uit, zodat de beoordelaar begint bij een voorstel in plaats van achteraf te toetsen.",
      flow: ["Stelt het besluit voor", "De beoordelaar beoordeelt en tekent"],
    },
    "keep-current": {
      title: "Houd de criteria actueel",
      body: "Als het beleid verandert, verandert de workflow mee, en de toetsing laat het effect zien.",
      flow: ["Werkt de workflow bij", "De beleidseigenaar keurt goed"],
    },
  },
  assurances: {
    "people-decide": "Mensen nemen elk besluit",
    recorded: "Elke stap wordt vastgelegd",
    eu: "Gehost in de EU",
    access: "Alleen de toegang die jij goedkeurt",
  },
  audit: {
    label: "Toetsing",
    figureLabel: (caseId) => `Een toetsing van ${caseId}`,
    eyebrow: (caseId) => `Toetsing · ${caseId}`,
    sentToReviewer: "Naar een reviewer gestuurd",
    auditing: "Bezig met toetsen",
    checking: "Controleren",
    decided: "De beoordelaar besloot",
    evidenceSupports: "Het bewijs onderbouwt",
    criteriaCount: (supported, total) => `${supported} van ${total} criteria`,
    verdict: (supported, total) => `Het bewijs onderbouwt ${supported} van ${total} criteria.`,
    suggestions: (count) => `${count} voorstellen voor de reviewer.`,
    nextSteps: "Voorgestelde vervolgstappen",
  },
  performance: {
    label: "Procesprestaties",
    months: ["apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
    firstMonth: "april",
    trends: {
      audited: "Getoetste besluiten per maand",
      agreed: "Eens met de toetsing",
      "missing-evidence": "Besloten met ontbrekend bewijs",
      days: "Mediaan dagen tot een besluit",
    },
    units: { count: "", percent: " procentpunt", days: " dagen" },
    days: (value) => `${value} dagen`,
    since: (month) => ` sinds ${month}`,
    chartLabel: (label) => `${label} per maand. Gebruik de pijltjestoetsen om elke maand te lezen.`,
    byMonth: (label) => `${label} per maand`,
    inMonth: (month) => ` in ${month}`,
    mismatches: "Waar besluiten en toetsingen uiteenlopen",
    evidenceRequested: "Vaakst opgevraagd bewijs",
    evidence: {
      "gp-report": "Een actueel verslag van de huisarts",
      "ot-assessment": "Een beoordeling door een ergotherapeut",
      "network-statement": "Een verklaring van het netwerk van de aanvrager",
      income: "Een inkomensverklaring",
    },
  },
  run: {
    label: (caseId) => `De run van ${caseId}, van het eerste document tot de toetsing`,
    scenes: {
      documents: "Bewijs komt binnen",
      report: "De beoordelaar rapporteert",
      audit: "Leyway toetst",
    },
    pause: "Dossierrun pauzeren",
    play: "Dossierrun afspelen",
    caseSystem: "Zaaksysteem",
    connected: "Verbonden",
    sending: (count) => (count > 1 ? `Stuurt ${count} documenten` : "Stuurt een document"),
    documentsFromSystem: "Documenten uit het zaaksysteem",
    receiving: (files) => `Ontvangt ${files.join(" en ")}`,
    listening: "Luistert",
    caseFile: "Dossier",
    fromSystem: "Uit het zaaksysteem",
    reading: "Leest",
    documentCount: (count) => `${count} documenten`,
    documents: {
      application: { name: "Aanvraagformulier", file: "aanvraag.pdf" },
      "gp-report": { name: "Verslag huisarts, 2 oktober", file: "verslag-huisarts.pdf" },
      "insurer-letter": { name: "Brief van de zorgverzekeraar", file: "brief-zorgverzekeraar.pdf" },
      "home-visit": { name: "Notities huisbezoek, 14 oktober", file: "huisbezoek.docx" },
    },
    assessorReport: "Rapport van de beoordelaar",
    waiting: "Wacht",
    notWritten: "Nog niet geschreven",
    criteria: "Criteria",
    auditPending: "Start zodra het rapport van de beoordelaar binnen is.",
    holds: (count, total) => `Klopt op ${count} van ${total}`,
    fails: (count, total) => `Klopt niet op ${count} van ${total}`,
    conflicts: (detail) => `Het bewijs is tegenstrijdig: ${detail}`,
    noEvidence: (detail) => `Geen bewijs: ${detail}`,
    upload: {
      title: "Upload je rapport",
      signedIn: "Ingelogd als beoordelaar",
      drop: "Loslaten om te uploaden",
      drag: "Sleep je rapport hierheen",
      formats: "Word of pdf",
      uploading: "Uploaden",
      uploaded: "Geüpload",
      readFrom: "Gelezen uit het rapport",
      file: "rapport-beoordelaar.docx",
      decision: "Besluit",
      readings: [
        { label: "Zorg", value: "Zes uur per week" },
        { label: "Genoemd bewijs", value: "Verslag huisarts, huisbezoek" },
      ],
    },
  },
};

const COPY: Record<Locale, HealthcareCopy> = { en: EN, nl: NL };

function useCopy() {
  return COPY[useLocale()];
}

function demoHref(copy: HealthcareCopy) {
  return `mailto:${DEMO_EMAIL}?subject=${encodeURIComponent(copy.demoSubject)}`;
}

/** How a measure's value reads: a count in the language's digits, a rate in percent, a duration in days. */
function formatMeasure(copy: HealthcareCopy, measure: Measure, value: number) {
  switch (measure) {
    case "count":
      return value.toLocaleString(copy.numberLocale);
    case "percent":
      return `${value}%`;
    case "days":
      return copy.performance.days(value);
    default:
      throw new Error("Unsupported measure.", { cause: measure satisfies never });
  }
}

/**
 * The sales page for organisations that assess who qualifies for extra government support: one case
 * run from its first document to the audit of its decision, what that audit shows, the performance
 * view it makes possible, and where it goes next.
 */
export function LandingHealthcareAdministration({
  certificationMarks,
}: {
  /** Each standard's certification mark, by URL. */
  certificationMarks: Record<LandingCertificationId, string>;
}) {
  const copy = useCopy();
  return (
    <>
      <HealthcareHero certificationMarks={certificationMarks} />
      <LandingPageColumn>
        {/* The hero's second button lands here; the margin keeps the heading clear of the sticky
            header. */}
        <div id="audit" className="scroll-mt-24">
          <LandingSection
            id="healthcare-case-run"
            title={copy.sections.run.title}
            visual={<CaseRun />}
          >
            {copy.sections.run.body}
          </LandingSection>
        </div>

        <LandingSection
          id="healthcare-finding"
          title={copy.sections.finding.title}
          visual={<CaseAudit />}
        >
          {copy.sections.finding.body}
        </LandingSection>

        <LandingSection
          id="healthcare-performance"
          title={copy.sections.performance.title}
          visual={<Performance />}
        >
          {copy.sections.performance.body}
        </LandingSection>

        <section aria-labelledby="healthcare-phases">
          <h2 id="healthcare-phases" className={LANDING_SECTION_TITLE_CLASS_NAME}>
            {copy.sections.phases.title}
          </h2>
          <p className={LANDING_SECTION_INTRO_CLASS_NAME}>{copy.sections.phases.intro}</p>
          <div className="mt-heading">
            <PhaseLanes />
          </div>
        </section>
      </LandingPageColumn>

      {/* Closes on the homepage's light gray band, in the light theme's ink in both themes. */}
      <div className="overflow-hidden bg-[var(--bo-stone)] py-section text-[#111827] [--bo-bg:var(--bo-stone)] [--bo-fg:#111827] [--bo-muted:#56647a]">
        <LandingColumn>
          <section aria-labelledby="healthcare-closing">
            <h2
              id="healthcare-closing"
              className="max-w-4xl font-heading text-[clamp(2.25rem,4.6vw,4.25rem)] leading-[1] font-[560] tracking-[-0.03em] text-balance"
            >
              {copy.sections.closing}
            </h2>
            <ul className="mt-heading flex flex-wrap gap-x-space-500 gap-y-space-300">
              {ASSURANCES.map((assurance) => (
                <li
                  key={assurance.id}
                  className="flex items-center gap-space-150 text-base font-medium"
                >
                  <span className="flex size-15 items-center justify-center rounded-[12px] bg-white">
                    <Icon name={assurance.icon} className="size-7" />
                  </span>
                  {copy.assurances[assurance.id]}
                </li>
              ))}
            </ul>
            <DemoLink className="mt-heading" />
            {/* Hidden with the certification marks in the hero, which point to it. */}
            <p
              hidden
              id={CERTIFICATION_NOTE_ID}
              className="mt-section max-w-3xl scroll-mt-24 border-t border-black/10 pt-space-300 text-sm leading-6 text-[var(--bo-muted)]"
            >
              {copy.certifications.note}
            </p>
          </section>
        </LandingColumn>
      </div>
    </>
  );
}

// When the hero's audit resolves its first criterion, and how long each next one and the verdict
// take. It plays once and is over within five seconds, so it needs no pause control (WCAG 2.2.2).
const HERO_AUDIT_START_MS = 900;
const HERO_AUDIT_STEP_MS = 750;

// The finding tags' colors on the hero's dark glass; the page's light panels use FINDING_DISPLAY's.
const HERO_FINDING_CLASS_NAMES = {
  supported: "bg-emerald-400/15 text-emerald-300",
  conflicting: "bg-red-400/15 text-red-300",
  missing: "bg-amber-400/15 text-amber-300",
} satisfies Record<Finding, string>;

/**
 * The page's opening, on the homepage's dark dawn band so the page reads as Leyway's: the promise
 * on the left, and on the right one case being audited as the visitor reads it. Like the homepage's
 * hero, it runs up behind the header, the header's height and its border, and is padded back down
 * by the same, so the header blurs it from the top of the page.
 */
function HealthcareHero({
  certificationMarks,
}: {
  certificationMarks: Record<LandingCertificationId, string>;
}) {
  const copy = useCopy();
  return (
    <section
      data-landing-dark
      aria-labelledby="healthcare-hero"
      className="relative -mt-[calc(var(--spacing)*20+1px)] overflow-hidden bg-[var(--bo-charcoal)] pt-[calc(var(--spacing)*20+1px)] text-white"
    >
      <div aria-hidden="true" className="landing-film-mono">
        <LandingHeroDawn />
        <LandingHeroRange />
      </div>
      <div className="relative mx-auto grid w-full max-w-landing items-center gap-space-600 px-page pt-space-800 pb-space-1200 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-space-800 lg:pt-space-1200 lg:pb-space-1600">
        <div>
          <h1
            id="healthcare-hero"
            className="font-heading text-[clamp(2.25rem,4.2vw,3.75rem)] leading-[1.05] font-semibold tracking-[-0.02em] text-balance"
          >
            {copy.hero.title}
          </h1>
          <p className="mt-space-300 max-w-[36rem] text-[clamp(1.125rem,1.5vw,1.25rem)] leading-[1.65] text-pretty text-white/88">
            {copy.hero.lede}
          </p>
          {/* The pills draw in the band's white ink, as on the homepage's hero. */}
          <div className="mt-space-400 flex flex-wrap gap-space-100 [--bo-bg:var(--bo-ink)] [--bo-fg:#ffffff]">
            <a
              href={demoHref(copy)}
              className={pillClassName({ variant: "filled", size: "default", ring: true })}
            >
              <PillLabel>{copy.bookDemo}</PillLabel>
              <PillArrow />
            </a>
            <a
              href="#audit"
              className={pillClassName({ variant: "outlined", size: "default", ring: false })}
            >
              <PillLabel>{copy.hero.seeAudit}</PillLabel>
            </a>
          </div>
          {/* Hidden until certification starts; the note at the end of the page goes with it. */}
          <ul hidden className="mt-space-800 flex flex-wrap gap-space-400 lg:mt-space-1200">
            {CERTIFICATIONS.map((certification) => (
              <li key={certification.id} className="flex items-start gap-space-050">
                {/* Quiet until pointed at, then full white, as a link off the page. */}
                <a
                  href={certification.href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={copy.certifications.linkLabel(
                    certification.standard,
                    copy.certifications.scopes[certification.id],
                  )}
                  className="group rounded-[4px] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
                >
                  {/* The marks are black on transparent; the filter turns them white on the hero. */}
                  <img
                    src={certificationMarks[certification.id]}
                    alt=""
                    className="h-16 w-auto opacity-70 brightness-0 invert transition-opacity duration-200 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                  />
                </a>
                <a
                  href={`#${CERTIFICATION_NOTE_ID}`}
                  aria-label={copy.certifications.noteLinkLabel}
                  className="-mt-space-050 rounded-[2px] text-lg leading-none font-semibold text-white/50 transition-colors duration-150 outline-none hover:text-white/80 focus-visible:outline-2 focus-visible:outline-white"
                >
                  *
                </a>
              </li>
            ))}
          </ul>
        </div>
        <HeroAudit />
      </div>
    </section>
  );
}

/**
 * The example case audited live on frosted glass: each criterion is checked in turn and takes its
 * finding, then the verdict sends the case to a reviewer. A visitor who prefers less motion sees
 * the finished audit at once.
 */
function HeroAudit() {
  const copy = useCopy();
  const findings = AUDITED_FINDINGS;
  // How many criteria are resolved; one more than there are shows the verdict as well.
  const [resolved, setResolved] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setResolved(findings.length + 1);
      return undefined;
    }
    const timeouts = Array.from({ length: findings.length + 1 }, (_, index) =>
      window.setTimeout(
        () => {
          setResolved(index + 1);
        },
        HERO_AUDIT_START_MS + index * HERO_AUDIT_STEP_MS,
      ),
    );
    return () => {
      timeouts.forEach((timeout) => {
        window.clearTimeout(timeout);
      });
    };
  }, [findings.length]);
  const done = resolved > findings.length;

  return (
    <figure
      aria-label={copy.audit.figureLabel(copy.auditedCase.id)}
      className="rounded-[18px] border border-white/15 bg-white/[0.07] p-card shadow-[0_24px_64px_-24px_rgb(0_0_0/0.6)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-space-100">
        <p className="text-[9px] font-semibold tracking-[0.18em] text-white/55 uppercase">
          {copy.audit.eyebrow(copy.auditedCase.id)}
        </p>
        {done ? (
          <span className="inline-flex items-center gap-space-050 rounded-full bg-amber-400/15 px-space-100 py-space-025 text-[11px] font-semibold text-amber-300">
            <Icon name="user-check" className="size-3" />
            {copy.audit.sentToReviewer}
          </span>
        ) : (
          <span className="inline-flex items-center gap-space-100 text-[11px] font-medium text-white/70">
            <span className="size-1.5 animate-pulse rounded-full bg-white" />
            {copy.audit.auditing}
          </span>
        )}
      </div>
      <p className="mt-space-150 font-heading text-xl font-medium tracking-[-0.01em]">
        {copy.auditedCase.request}
      </p>
      <p className="mt-space-050 text-sm text-white/65">
        {copy.audit.decided}: <span className="text-white">{copy.auditedCase.decision}</span>
      </p>

      <ul className="mt-space-200 divide-y divide-white/10 overflow-hidden rounded-[12px] border border-white/10 bg-black/15">
        {findings.map((row, index) => {
          const display = FINDING_DISPLAY[row.finding];
          const state = index < resolved ? "resolved" : index === resolved ? "checking" : "waiting";
          return (
            <li
              key={row.criterion}
              className={cn(
                "flex items-center gap-space-150 px-space-150 py-space-150 text-sm transition-colors duration-300",
                state === "checking" ? "bg-white/[0.06]" : null,
                state === "waiting" ? "text-white/45" : null,
              )}
            >
              <span className="min-w-0 flex-1">{copy.criteria[row.criterion]}</span>
              {state === "resolved" ? (
                <span
                  className={`inline-flex shrink-0 items-center gap-space-050 rounded-full px-space-100 py-space-025 text-[10px] font-semibold tracking-[0.08em] uppercase ${HERO_FINDING_CLASS_NAMES[row.finding]}`}
                >
                  <Icon name={display.icon} className="size-3" strokeWidth={2.5} />
                  {copy.findings[row.finding]}
                </span>
              ) : state === "checking" ? (
                <span className="inline-flex shrink-0 items-center gap-space-050 text-[11px] text-white/70">
                  <Icon name="loader" className="size-3 animate-spin" />
                  {copy.audit.checking}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* Its room is kept while the audit runs, so the card does not grow when it appears. */}
      <div
        className={cn(
          "mt-space-200 flex items-start gap-space-150 transition-[opacity,translate] duration-500 ease-out",
          done ? "translate-y-0 opacity-100" : "translate-y-space-100 opacity-0",
        )}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white text-[var(--bo-ink)]">
          <Icon name="alert-triangle" className="size-3.5" strokeWidth={2.5} />
        </span>
        <p className="text-sm leading-6 text-white/80">
          {copy.audit.verdict(SUPPORTED_COUNT, findings.length)}{" "}
          <span className="text-white">{copy.audit.suggestions(SUGGESTION_COUNT)}</span>
        </p>
      </div>
    </figure>
  );
}

/**
 * The steps as a swimlane: a column per step, with a Leyway lane and a People lane across them and
 * an arrow between the lanes for who acts first. From sm up the steps share one grid, so the lanes
 * line up across them; each column is a subgrid of its rows. On phones the steps stack, and each
 * cell names its lane itself.
 */
function PhaseLanes() {
  const copy = useCopy();
  return (
    <LandingFrame className="bg-[var(--bo-panel)] p-space-200 sm:p-card">
      <ol className="grid gap-x-cards lg:grid-cols-[7rem_repeat(4,minmax(0,1fr))]">
        {/* The lanes' names, in the column before the steps where there is room for it. */}
        <li
          aria-hidden="true"
          className="row-span-4 hidden grid-rows-subgrid text-sm font-medium lg:grid"
        >
          <span />
          <span className="flex items-center gap-space-100 text-[var(--bo-brand-purple)]">
            <LeywayMark className="h-4 w-auto" />
            {copy.actors.leyway}
          </span>
          <span />
          <span className="flex items-center gap-space-100 text-[var(--bo-muted)]">
            <Icon name="user" className="size-4" />
            {copy.actors.people}
          </span>
        </li>
        {PHASES.map((phase, index) => {
          const phaseCopy = copy.phases[phase.id];
          // The copy names the moves in the order they happen; the lanes place them by actor.
          const moveOf = (actor: Actor) => phaseCopy.flow[phase.flow.indexOf(actor)];
          return (
            <li
              key={phase.id}
              className="row-span-4 grid grid-rows-subgrid border-[color:var(--bo-border)] max-lg:not-first-of-type:mt-space-400 max-lg:not-first-of-type:border-t max-lg:not-first-of-type:pt-space-400 lg:border-l lg:pl-cards"
            >
              <div className="pb-space-300">
                <span
                  aria-hidden="true"
                  className="flex size-6 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--bo-brand-purple)_12%,var(--bo-panel))] text-xs font-semibold text-[var(--bo-brand-purple)] tabular-nums"
                >
                  {index + 1}
                </span>
                <h3 className="mt-space-100 font-heading text-lg font-medium tracking-[-0.01em]">
                  <span className="sr-only">{copy.step(index + 1)}</span>
                  {phaseCopy.title}
                </h3>
                <p className="mt-space-100 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
                  {phaseCopy.body}
                </p>
              </div>
              <LaneCell lane="leyway" label={copy.actors.leyway} text={moveOf("leyway")} />
              <span
                aria-hidden="true"
                className="flex items-center py-space-100 pl-space-200 text-[var(--bo-muted-2)]"
              >
                <Icon
                  name={phase.flow[0] === "leyway" ? "arrow-down" : "arrow-up"}
                  className="size-4"
                />
              </span>
              <LaneCell lane="people" label={copy.actors.people} text={moveOf("people")} />
            </li>
          );
        })}
      </ol>
    </LandingFrame>
  );
}

/** A step's move in one lane: Leyway's on a tint of the brand's purple, a person's outlined. */
function LaneCell({ lane, label, text }: { lane: Actor; label: string; text: string }) {
  return (
    <div
      className={cn(
        "rounded-[10px] border px-space-200 py-space-150 text-sm leading-5 text-pretty",
        lane === "leyway"
          ? "border-[color-mix(in_srgb,var(--bo-brand-purple)_25%,transparent)] bg-[color-mix(in_srgb,var(--bo-brand-purple)_7%,var(--bo-panel))]"
          : "border-[color:var(--bo-border)]",
      )}
    >
      {/* On phones there is no lane column, so the cell says which lane it is in. */}
      <span
        className={cn(
          "mb-space-050 flex items-center gap-space-050 text-xs font-medium lg:hidden",
          lane === "leyway" ? "text-[var(--bo-brand-purple)]" : "text-[var(--bo-muted)]",
        )}
      >
        {lane === "leyway" ? (
          <LeywayMark className="h-3.5 w-auto" />
        ) : (
          <Icon name="user" className="size-3.5" />
        )}
        {label}
      </span>
      {text}
    </div>
  );
}

function DemoLink({ className }: { className: string }) {
  const copy = useCopy();
  return (
    <div className={className}>
      <a
        href={demoHref(copy)}
        className={pillClassName({ variant: "filled", size: "default", ring: true })}
      >
        <PillLabel>{copy.bookDemo}</PillLabel>
        <PillArrow />
      </a>
    </div>
  );
}

/** One audited case: the decision beside what the evidence supports, criterion by criterion. */
function CaseAudit() {
  const copy = useCopy();
  return (
    <LandingFrame className="overflow-hidden bg-[var(--bo-panel)]">
      <div className="flex flex-wrap items-baseline justify-between gap-space-100 border-b border-[color:var(--bo-border)] p-card">
        <div>
          <PanelLabel>{copy.audit.label}</PanelLabel>
          <p className="mt-space-100 font-heading text-xl font-medium tracking-[-0.01em]">
            {copy.auditedCase.id} · {copy.auditedCase.request}
          </p>
        </div>
        <span className="inline-flex items-center gap-space-050 rounded-full bg-[var(--bo-waiting-bg)] px-space-150 py-space-050 text-xs font-semibold text-[var(--bo-waiting)]">
          <Icon name="user-check" className="size-3.5" />
          {copy.audit.sentToReviewer}
        </span>
      </div>

      <dl className="grid border-b border-[color:var(--bo-border)] sm:grid-cols-2">
        <div className="p-card">
          <dt className="text-sm text-[var(--bo-muted)]">{copy.audit.decided}</dt>
          <dd className="mt-space-050 text-lg font-medium">{copy.auditedCase.decision}</dd>
        </div>
        <div className="border-t border-[color:var(--bo-border)] p-card sm:border-t-0 sm:border-l">
          <dt className="text-sm text-[var(--bo-muted)]">{copy.audit.evidenceSupports}</dt>
          <dd className="mt-space-050 text-lg font-medium">
            {copy.audit.criteriaCount(SUPPORTED_COUNT, AUDITED_FINDINGS.length)}
          </dd>
        </div>
      </dl>

      <ul>
        {AUDITED_FINDINGS.map((row) => {
          const display = FINDING_DISPLAY[row.finding];
          return (
            <li
              key={row.criterion}
              className="grid gap-space-100 border-b border-[color:var(--bo-border)] px-card py-space-200 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_7rem] sm:items-baseline sm:gap-space-300"
            >
              <span className="text-sm font-medium">{copy.criteria[row.criterion]}</span>
              <span className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">
                {copy.auditedCase.details[row.criterion]}
              </span>
              <span
                className={`inline-flex items-center gap-space-050 justify-self-start rounded-full px-space-100 py-space-025 text-[10px] font-semibold tracking-[0.08em] uppercase sm:justify-self-end ${display.className}`}
              >
                <Icon name={display.icon} className="size-3" strokeWidth={2.5} />
                {copy.findings[row.finding]}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="bg-[var(--bo-panel-2)] p-card">
        <PanelLabel>{copy.audit.nextSteps}</PanelLabel>
        <ul className="mt-space-150 space-y-space-100">
          {copy.auditedCase.suggestions.map((suggestion) => (
            <li key={suggestion} className="flex gap-space-100 text-sm leading-6">
              <Icon
                name="arrow-right"
                className="mt-space-050 size-4 shrink-0 text-[var(--bo-muted)]"
              />
              {suggestion}
            </li>
          ))}
        </ul>
      </div>
    </LandingFrame>
  );
}

/** The performance view audits make possible, on illustrative figures. */
function Performance() {
  const copy = useCopy();
  return (
    <LandingFrame className="overflow-hidden bg-[var(--bo-panel)] p-card">
      {/* The logo's three colors along the top, so the dashboard reads as Leyway's. Yellow can only
          be decoration: it is too light to draw data in. */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-1 bg-[linear-gradient(90deg,var(--bo-brand-pink),var(--bo-brand-yellow),var(--bo-brand-purple))]"
      />
      <PanelLabel>{copy.performance.label}</PanelLabel>
      <div className="mt-space-300 grid gap-x-cards gap-y-space-500 sm:grid-cols-2">
        {TRENDS.map((trend) => (
          <TrendChart key={trend.id} trend={trend} />
        ))}
      </div>
      <div className="mt-space-500 grid gap-space-500 border-t border-[color:var(--bo-border)] pt-space-300 lg:grid-cols-2">
        <BarList
          title={copy.performance.mismatches}
          rows={MISMATCHES_BY_CRITERION.map((row) => ({
            label: copy.criteria[row.criterion],
            value: row.value,
          }))}
          format={(value) => `${value}%`}
        />
        <BarList
          title={copy.performance.evidenceRequested}
          rows={EVIDENCE_REQUESTED.map((row) => ({
            label: copy.performance.evidence[row.kind],
            value: row.value,
          }))}
          format={(value) => value.toLocaleString(copy.numberLocale)}
        />
      </div>
    </LandingFrame>
  );
}

/**
 * One measure over the months, as a small chart of its own scale: the latest month's figure and
 * its change since the audit went live, then the months as columns or a line. Pointing at a month,
 * or moving through them with the arrow keys, reads its value; a table gives every month to screen
 * readers.
 */
function TrendChart({ trend }: { trend: Trend }) {
  const copy = useCopy();
  const label = copy.performance.trends[trend.id];
  const months = copy.performance.months;
  const format = (value: number) => formatMeasure(copy, trend.measure, value);
  const [hovered, setHovered] = useState<number | null>(null);
  const last = trend.values.length - 1;
  const change = trend.values[last] - trend.values[0];
  const improved = trend.better === "higher" ? change > 0 : change < 0;
  // Positions as percentages of the plot: each month at the middle of its band, each value up
  // from the bottom of the trend's domain.
  const x = (index: number) => ((index + 0.5) / trend.values.length) * 100;
  const y = (value: number) =>
    ((value - trend.domain.min) / (trend.domain.max - trend.domain.min)) * 100;
  const points = trend.values.map((value, index) => `${x(index)} ${100 - y(value)}`);
  const line = `M ${points.join(" L ")}`;
  const area = `${line} L ${x(last)} 100 L ${x(0)} 100 Z`;
  return (
    <figure>
      <figcaption className="text-sm text-[var(--bo-muted)]">{label}</figcaption>
      <p className="mt-space-050 font-heading text-[clamp(1.75rem,3vw,2.25rem)] leading-none font-medium tracking-[-0.03em]">
        {format(trend.values[last])}
      </p>
      <p
        className={cn(
          "mt-space-100 inline-flex items-center gap-space-050 text-xs font-medium",
          improved ? "text-[var(--bo-live)]" : "text-[var(--bo-muted)]",
        )}
      >
        <Icon name={change >= 0 ? "arrow-up-right" : "arrow-down-right"} className="size-3.5" />
        {change >= 0 ? "+" : "−"}
        {Math.abs(change).toLocaleString(copy.numberLocale)}
        {copy.performance.units[trend.measure]}
        {copy.performance.since(copy.performance.firstMonth)}
      </p>

      <div className="mt-space-200 flex gap-space-100">
        <div
          aria-hidden="true"
          className="relative h-36 w-8 shrink-0 text-right text-[10px] text-[var(--bo-muted-2)] tabular-nums"
        >
          {trend.domain.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${100 - y(tick)}%` }}
            >
              {tick.toLocaleString(copy.numberLocale)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="group"
            tabIndex={0}
            aria-label={copy.performance.chartLabel(label)}
            className="relative h-36 rounded-[2px] outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-fg)]"
            onPointerLeave={() => {
              setHovered(null);
            }}
            onFocus={() => {
              setHovered(last);
            }}
            onBlur={() => {
              setHovered(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const step = event.key === "ArrowLeft" ? -1 : 1;
                setHovered(Math.min(last, Math.max(0, (hovered ?? last) + step)));
              }
            }}
          >
            {trend.domain.ticks.map((tick) => (
              <span
                key={tick}
                aria-hidden="true"
                className="absolute inset-x-0 h-px bg-[var(--bo-border)]"
                style={{ top: `${100 - y(tick)}%` }}
              />
            ))}

            {trend.form === "columns" ? (
              <div aria-hidden="true" className="absolute inset-0 flex">
                {trend.values.map((value, index) => (
                  <div
                    key={months[index]}
                    className="flex flex-1 items-end justify-center px-space-025"
                  >
                    <span
                      className={cn(
                        "w-full max-w-6 rounded-t-[4px] transition-colors duration-150",
                        // The month in focus, the latest until another is pointed at, in the
                        // brand's purple; the others in a lighter tint of it.
                        index === (hovered ?? last)
                          ? "bg-[var(--bo-brand-purple)]"
                          : "bg-[color-mix(in_srgb,var(--bo-brand-purple)_55%,var(--bo-panel))]",
                      )}
                      style={{ height: `${y(value)}%` }}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <>
                {hovered === null ? null : (
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 w-px bg-[var(--bo-border-strong)]"
                    style={{ left: `${x(hovered)}%` }}
                  />
                )}
                {/* Stretched to the plot, with strokes that keep their width however it is
                    stretched; the dots are drawn apart from it so they stay round. */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 size-full overflow-visible"
                >
                  <path
                    d={area}
                    className="fill-[color-mix(in_srgb,var(--bo-brand-purple)_10%,transparent)]"
                  />
                  <path
                    d={line}
                    fill="none"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    className="stroke-[var(--bo-brand-purple)]"
                  />
                </svg>
                <span
                  aria-hidden="true"
                  className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--bo-brand-purple)] ring-2 ring-[var(--bo-panel)]"
                  style={{
                    left: `${x(hovered ?? last)}%`,
                    top: `${100 - y(trend.values[hovered ?? last])}%`,
                  }}
                />
              </>
            )}

            {/* The hit areas: a whole month's band, not just its mark. */}
            <div aria-hidden="true" className="absolute inset-0 flex">
              {months.map((month, index) => (
                <div
                  key={month}
                  className="flex-1"
                  onPointerEnter={() => {
                    setHovered(index);
                  }}
                />
              ))}
            </div>

            {hovered === null ? null : (
              <div
                aria-live="polite"
                className={cn(
                  "pointer-events-none absolute bottom-full z-10 mb-space-100 rounded-[8px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-xs whitespace-nowrap shadow-[0_4px_12px_-4px_color-mix(in_srgb,var(--bo-ink)_25%,transparent)]",
                  // Held inside the plot at its ends, so it never runs past the card.
                  hovered === 0
                    ? null
                    : hovered === last
                      ? "-translate-x-full"
                      : "-translate-x-1/2",
                )}
                style={{ left: `${x(hovered)}%` }}
              >
                <span className="font-semibold">{format(trend.values[hovered])}</span>
                <span className="text-[var(--bo-muted)]">
                  {copy.performance.inMonth(months[hovered])}
                </span>
              </div>
            )}
          </div>
          <div
            aria-hidden="true"
            className="mt-space-100 flex text-[10px] text-[var(--bo-muted-2)]"
          >
            {months.map((month) => (
              <span key={month} className="flex-1 text-center">
                {month}
              </span>
            ))}
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>{copy.performance.byMonth(label)}</caption>
        <tbody>
          {trend.values.map((value, index) => (
            <tr key={months[index]}>
              <th scope="row">{months[index]}</th>
              <td>{format(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/**
 * A single series as horizontal bars, each labeled with its value, so the bars never carry a number
 * on color or length alone.
 */
function BarList({
  title,
  rows,
  format,
}: {
  title: string;
  rows: readonly { label: string; value: number }[];
  format: (value: number) => string;
}) {
  const max = Math.max(...rows.map((row) => row.value));
  return (
    <figure>
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <ul className="mt-space-200 space-y-space-200">
        {rows.map((row) => (
          <li key={row.label}>
            <div className="flex items-baseline justify-between gap-space-200 text-sm">
              <span className="text-[var(--bo-muted)]">{row.label}</span>
              <span className="font-medium tabular-nums">{format(row.value)}</span>
            </div>
            <div className="mt-space-050 h-1.5 rounded-r-[4px] bg-[var(--bo-panel-2)]">
              <div
                className="h-full rounded-r-[4px] bg-[var(--bo-brand-purple)]"
                style={{ width: `${(row.value / max) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** A document the case system sends to the case, and what the criteria check reads in it. */
type CaseDocument = {
  id: DocumentId;
  type: FileType;
  readings: readonly { criterion: Criterion; finding: Exclude<Finding, "missing"> }[];
};

// The audited case's file in the order it arrives. Each criterion's last reading is what the audit
// finds; the criterion nothing speaks to is the one the audit finds missing.
const CASE_DOCUMENTS: readonly CaseDocument[] = [
  {
    id: "application",
    type: "pdf",
    readings: [
      { criterion: "daily-living", finding: "supported" },
      { criterion: "home", finding: "supported" },
    ],
  },
  {
    id: "gp-report",
    type: "pdf",
    readings: [{ criterion: "daily-living", finding: "supported" }],
  },
  {
    id: "insurer-letter",
    type: "pdf",
    readings: [{ criterion: "provision", finding: "supported" }],
  },
  {
    id: "home-visit",
    type: "docx",
    readings: [
      { criterion: "daily-living", finding: "supported" },
      { criterion: "home", finding: "conflicting" },
    ],
  },
];

// The assessor writes their report in Word as they always have and drops it on the case; the run
// reads the decision out of it, so the audit has something to compare the evidence with.
const ASSESSOR_REPORT_TYPE: FileType = "docx";

// The case's documents by the transfer that brings them in from the case system: the first two
// one at a time, the last two together, as a batch filed at once.
const DROPS: readonly (readonly number[])[] = [[0], [1], [2, 3]];

/** A moment of the case's run that belongs to one transfer: its documents arriving, or being read. */
type DropBeat = { kind: "upload" | "check"; drop: number };
/** A moment of the case's run that happens once. */
type CaseBeat = {
  kind: "listen" | "wait" | "drag" | "attach" | "extract" | "audit" | "verdict";
};
type Beat = DropBeat | CaseBeat;

const BEATS: readonly Beat[] = [
  { kind: "listen" },
  ...DROPS.flatMap((_, drop): Beat[] => [
    { kind: "upload", drop },
    { kind: "check", drop },
  ]),
  { kind: "wait" },
  { kind: "drag" },
  { kind: "attach" },
  { kind: "extract" },
  { kind: "audit" },
  { kind: "verdict" },
];

// How long the demo dwells on each moment. What the run reads out of the report stays long enough
// to read along, and so does the verdict.
const BEAT_MS = {
  listen: 1200,
  upload: 2600,
  check: 1400,
  wait: 1400,
  drag: 2400,
  attach: 1200,
  extract: 3200,
  audit: 2400,
  verdict: 6000,
} satisfies Record<Beat["kind"], number>;

// How a document's arrival divides: on its way from the case system until DROP_AT, and received
// into the case for the rest.
const DROP_AT = 0.55;

function sceneOf(beat: Beat): Scene {
  if ("drop" in beat) {
    return "documents";
  }
  switch (beat.kind) {
    case "listen":
      return "documents";
    case "wait":
    case "drag":
    case "attach":
    case "extract":
      return "report";
    case "audit":
    case "verdict":
      return "audit";
    default:
      throw new Error("Unsupported beat.", { cause: beat satisfies never });
  }
}

/** Where a played run has got to: a beat, and how long it has been at it. */
type Position = { beat: number; elapsed: number };

const FINISHED: Position = { beat: BEATS.length - 1, elapsed: BEAT_MS.verdict };
const TICK_MS = 50;

function advance(position: Position): Position {
  const elapsed = position.elapsed + TICK_MS;
  return elapsed < BEAT_MS[BEATS[position.beat].kind]
    ? { beat: position.beat, elapsed }
    : { beat: (position.beat + 1) % BEATS.length, elapsed: 0 };
}

/** How far the run is through the first beat `matches` picks: 0 before it, 1 once past it. */
function progressOf(position: Position, matches: (beat: Beat) => boolean) {
  const index = BEATS.findIndex(matches);
  if (position.beat !== index) {
    return position.beat < index ? 0 : 1;
  }
  return position.elapsed / BEAT_MS[BEATS[index].kind];
}

function progressAt(position: Position, kind: CaseBeat["kind"]) {
  return progressOf(position, (beat) => beat.kind === kind);
}

function documentProgress(position: Position, kind: DropBeat["kind"], document: number) {
  return progressOf(
    position,
    (beat) => "drop" in beat && beat.kind === kind && DROPS[beat.drop].includes(document),
  );
}

function isActive(progress: number) {
  return progress > 0 && progress < 1;
}

/** How far `progress` is through the part of a beat from `from` to `to`, from 0 to 1. */
function segment(progress: number, from: number, to: number) {
  return Math.min(1, Math.max(0, (progress - from) / (to - from)));
}

/**
 * What is known of each criterion at a point of the run: the latest document's reading once the
 * check has read it, and missing once the audit finds nothing on file for it.
 */
function readingsAt(position: Position) {
  const readings = new Map<Criterion, Finding>();
  CASE_DOCUMENTS.forEach((document, index) => {
    // A reading shows halfway through the check, once the model has visibly been at it.
    if (documentProgress(position, "check", index) >= 0.5) {
      for (const reading of document.readings) {
        readings.set(reading.criterion, reading.finding);
      }
    }
  });
  if (progressAt(position, "audit") > 0) {
    for (const criterion of CRITERIA) {
      if (!readings.has(criterion)) {
        readings.set(criterion, "missing");
      }
    }
  }
  return readings;
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The audited case's run, played as the people on it would see it in Leyway: the case system sends
 * its documents in and each is read against the criteria as it lands, the assessor fills in their
 * report, and the run audits the decision. The page renders the finished run, so the server and a
 * visitor who prefers less motion see the outcome; anyone else sees it play, and can jump to any
 * scene.
 */
function CaseRun() {
  const copy = useCopy();
  const [position, setPosition] = useState<Position>(FINISHED);
  const [playing, setPlaying] = useState(true);
  const figureRef = useRef<HTMLElement>(null);
  const systemRef = useRef<HTMLDivElement>(null);
  const inboxRef = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState<TransferPath | null>(null);
  useEffect(() => {
    const figure = figureRef.current;
    const system = systemRef.current;
    const inbox = inboxRef.current;
    if (figure === null || system === null || inbox === null) {
      return undefined;
    }
    // An arrow function, so it keeps the checks above; a hoisted declaration would not.
    const measure = () => {
      setPath(
        transferPath(
          figure.getBoundingClientRect(),
          system.getBoundingClientRect(),
          inbox.getBoundingClientRect(),
        ),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(figure);
    observer.observe(system);
    observer.observe(inbox);
    return () => {
      observer.disconnect();
    };
  }, []);
  useEffect(() => {
    if (!prefersReducedMotion()) {
      setPosition({ beat: 0, elapsed: 0 });
    }
  }, []);
  useEffect(() => {
    if (!playing || prefersReducedMotion()) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      setPosition(advance);
    }, TICK_MS);
    return () => {
      window.clearInterval(interval);
    };
  }, [playing]);

  const current = BEATS[position.beat];
  const scene = sceneOf(current);
  const sceneIndex = SCENES.findIndex((candidate) => candidate.kind === scene);

  return (
    <figure ref={figureRef} aria-label={copy.run.label(copy.auditedCase.id)} className="relative">
      {/* The case system sits outside the app's window, over the column its documents land in. */}
      <div className="grid sm:grid-cols-2">
        <div className="flex justify-center">
          <CaseSystem position={position} systemRef={systemRef} />
        </div>
      </div>
      <LandingFrame className="mt-space-600 overflow-hidden bg-[var(--bo-panel)]">
        <div className="flex min-h-[34rem] max-lg:flex-col">
          <div className="grid min-w-0 flex-1 sm:grid-cols-2">
            <CaseFile position={position} inboxRef={inboxRef} />
            <CriteriaPanel position={position} />
          </div>
          <ReportUpload position={position} />
        </div>
        {/* The run's timeline along the window's bottom edge, drawn like the homepage preview's: a
            segment per scene in the app's sidebar color, so it reads as part of the window. */}
        <div className="flex divide-x divide-(--bo-border) border-t border-(--bo-border) bg-(--bo-sidebar-bg)">
          <ol className="flex min-w-0 flex-1 divide-x divide-(--bo-border)">
            {SCENES.map((candidate, index) => {
              const active = index === sceneIndex;
              const played = index < sceneIndex;
              return (
                // From sm, the scenes share the bar's width evenly. On phones the others shrink to
                // their icons and the one playing takes the rest, so it can name itself.
                <li
                  key={candidate.kind}
                  className={active ? "min-w-0 flex-1" : "shrink-0 sm:min-w-0 sm:flex-1"}
                >
                  <button
                    type="button"
                    aria-current={active ? "step" : undefined}
                    aria-label={copy.run.scenes[candidate.kind]}
                    onClick={() => {
                      setPosition({
                        beat: BEATS.findIndex((beat) => sceneOf(beat) === candidate.kind),
                        elapsed: 0,
                      });
                      setPlaying(true);
                    }}
                    // As on the homepage preview: the one playing keeps the ring's top line on its
                    // selected surface, the others show it when pointed at; the ones played carry a
                    // check, the ones to come are quiet. The focus outline is inset, so the frame's
                    // clipped corners do not cut it.
                    className={cn(
                      "bo-pill-ring flex min-h-12 w-full items-center justify-center gap-space-100 px-space-200 text-sm font-semibold transition-[background-color,color] duration-150 ease-out [--bo-pill-ring-inset:0px] [--bo-pill-ring-widths:2px_0_0] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--bo-fg)",
                      active
                        ? "bg-(--bo-selected-bg) text-(--bo-fg)"
                        : played
                          ? "text-(--bo-fg)"
                          : "text-(--bo-muted) hover:text-(--bo-fg)",
                    )}
                  >
                    <Icon
                      name={played ? "check" : candidate.icon}
                      className="size-4 shrink-0"
                      strokeWidth={played ? 2.5 : 1.75}
                    />
                    {/* Trimmed to cap height and baseline, so the letters center in the segment;
                        the padding gives the clipped ascenders and descenders their room back. */}
                    <span
                      className={cn(
                        "-my-space-050 truncate py-space-050 [text-box:trim-both_cap_alphabetic]",
                        active ? null : "max-sm:hidden",
                      )}
                    >
                      {copy.run.scenes[candidate.kind]}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {/* The run plays on its own, so visitors can stop it while they read (WCAG 2.2.2). A
              visitor who prefers less motion sees it finished and still anyway, so the switch is
              left out. */}
          <button
            type="button"
            aria-label={playing ? copy.run.pause : copy.run.play}
            className="flex min-h-12 shrink-0 items-center justify-center px-space-200 text-(--bo-muted) transition-colors duration-150 hover:text-(--bo-fg) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--bo-fg) motion-reduce:hidden"
            onClick={() => {
              setPlaying(!playing);
            }}
          >
            <Icon name={playing ? "pause" : "play"} className="size-4" />
          </button>
        </div>
      </LandingFrame>
      {path === null ? null : <Transfer position={position} path={path} />}
    </figure>
  );
}

/**
 * The line from the case system to the case's inbox, relative to the figure. It ends on the inbox's
 * top edge, so it never crosses what the inbox says.
 */
type TransferPath = { from: { x: number; y: number }; to: { x: number; y: number } };

function transferPath(figure: DOMRect, system: DOMRect, inbox: DOMRect): TransferPath {
  return {
    from: { x: system.left - figure.left + system.width / 2, y: system.bottom - figure.top },
    to: { x: inbox.left - figure.left + inbox.width / 2, y: inbox.top - figure.top },
  };
}

/** A point along the transfer line, which leaves the system and enters the inbox straight down. */
function pointOnPath(path: TransferPath, progress: number) {
  const middle = (path.from.y + path.to.y) / 2;
  const rest = 1 - progress;
  // A cubic Bézier whose handles sit at the middle height above and below its ends.
  const curve = (a: number, b: number, c: number, d: number) =>
    rest ** 3 * a + 3 * rest ** 2 * progress * b + 3 * rest * progress ** 2 * c + progress ** 3 * d;
  return {
    x: curve(path.from.x, path.from.x, path.to.x, path.to.x),
    y: curve(path.from.y, middle, middle, path.to.y),
  };
}

/** The documents on their way from the case system at a point of the run, and how far; null if none. */
function incomingAt(position: Position) {
  const current = BEATS[position.beat];
  if (!("drop" in current) || current.kind !== "upload") {
    return null;
  }
  const arrival = position.elapsed / BEAT_MS.upload;
  return arrival < DROP_AT
    ? { documents: DROPS[current.drop].map((document) => CASE_DOCUMENTS[document]), arrival }
    : null;
}

/**
 * The external system the documents are filed in, outside the app's window. It shows when it is
 * sending, and how many documents.
 */
function CaseSystem({
  position,
  systemRef,
}: {
  position: Position;
  systemRef: RefObject<HTMLDivElement | null>;
}) {
  const copy = useCopy();
  const incoming = incomingAt(position);
  return (
    <div
      ref={systemRef}
      className={cn(
        "flex items-center gap-space-150 rounded-[12px] border bg-[var(--bo-panel)] py-space-100 pr-space-200 pl-space-100 transition-colors duration-300",
        incoming === null
          ? "border-[color:var(--bo-border)]"
          : "border-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)]",
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--bo-fg)] text-[var(--bo-bg)]">
        <Icon name="server" className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{copy.run.caseSystem}</span>
        <span className="flex items-center gap-space-100 text-xs text-[var(--bo-muted)]">
          {incoming === null ? (
            copy.run.connected
          ) : (
            <>
              <span className="size-1.5 animate-pulse rounded-full bg-[var(--bo-violet)]" />
              {copy.run.sending(incoming.documents.length)}
            </>
          )}
        </span>
      </span>
    </div>
  );
}

/**
 * The case's evidence: the inbox the case system's documents arrive in, the documents on file, and
 * the assessor's report.
 */
function CaseFile({
  position,
  inboxRef,
}: {
  position: Position;
  inboxRef: RefObject<HTMLDivElement | null>;
}) {
  const copy = useCopy();
  const incoming = incomingAt(position);
  return (
    <div className="border-b border-[color:var(--bo-border)] p-space-200 sm:border-r sm:border-b-0 sm:p-card">
      <div
        ref={inboxRef}
        className={cn(
          "flex items-center gap-space-150 rounded-[10px] border border-dashed px-space-150 py-space-200 text-sm transition-colors duration-200",
          incoming === null
            ? "border-[color:var(--bo-border-strong)] text-[var(--bo-muted)]"
            : "border-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)] bg-[var(--bo-violet-bg)] text-[var(--bo-fg)]",
        )}
      >
        <Icon name="inbox" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          {incoming === null
            ? copy.run.documentsFromSystem
            : copy.run.receiving(
                incoming.documents.map((document) => copy.run.documents[document.id].file),
              )}
        </span>
        <span className="inline-flex shrink-0 items-center gap-space-100 text-[11px] font-medium text-[var(--bo-muted)]">
          <span className="size-1.5 animate-pulse rounded-full bg-[var(--bo-live)]" />
          {copy.run.listening}
        </span>
      </div>

      <div className="mt-space-300">
        <PanelLabel>{copy.run.caseFile}</PanelLabel>
      </div>
      <ul className="mt-space-150 space-y-space-100">
        {CASE_DOCUMENTS.map((document, index) => {
          const arrival = documentProgress(position, "upload", index);
          const arrived = arrival >= DROP_AT;
          const receiving = arrived && arrival < 1;
          const reading = isActive(documentProgress(position, "check", index));
          return (
            // Every document keeps its room before it arrives, so the file does not grow as it
            // fills.
            <li
              key={document.id}
              className={cn(
                "relative flex items-center gap-space-150 overflow-hidden rounded-[10px] border px-space-150 py-space-100 transition-[opacity,background-color,border-color] duration-300",
                arrived ? "opacity-100" : "opacity-0",
                reading
                  ? "border-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)] bg-[var(--bo-violet-bg)]"
                  : "border-[color:var(--bo-border)]",
              )}
            >
              <FileTypeIcon type={document.type} className="h-8 w-7 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {copy.run.documents[document.id].name}
                </span>
                <span className="block truncate text-xs text-[var(--bo-muted)]">
                  {copy.run.fromSystem}
                </span>
              </span>
              {reading ? (
                <StepTag className="bg-[var(--bo-panel)] text-[var(--bo-violet)]">
                  {copy.run.reading}
                </StepTag>
              ) : null}
              {receiving ? (
                <span
                  className="absolute bottom-0 left-0 h-0.5 bg-[var(--bo-fg)]"
                  style={{ width: `${segment(arrival, DROP_AT, 1) * 100}%` }}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <AssessorReport position={position} />
    </div>
  );
}

/**
 * The connection from the case system into the case: a dashed line that lights up while documents
 * travel along it, and the documents themselves, stacked with their count when a batch is sent
 * together. They fade as they reach the inbox, where their rows take over.
 */
function Transfer({ position, path }: { position: Position; path: TransferPath }) {
  const copy = useCopy();
  const incoming = incomingAt(position);
  const middle = (path.from.y + path.to.y) / 2;
  const line = `M ${path.from.x} ${path.from.y} C ${path.from.x} ${middle}, ${path.to.x} ${middle}, ${path.to.x} ${path.to.y}`;
  const travel = incoming === null ? 0 : easeInOut(segment(incoming.arrival, 0, DROP_AT));
  const point = pointOnPath(path, travel);
  return (
    <>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 size-full overflow-visible"
      >
        <path
          d={line}
          fill="none"
          strokeWidth="1.5"
          strokeDasharray="4 4"
          className={cn(
            "transition-[stroke] duration-300",
            incoming === null
              ? "stroke-[var(--bo-border-strong)]"
              : "stroke-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)]",
          )}
        />
        <circle cx={path.to.x} cy={path.to.y} r="3" className="fill-[var(--bo-border-strong)]" />
      </svg>
      {incoming === null ? null : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 z-30"
          style={{
            transform: `translate(${point.x}px, ${point.y}px)`,
            opacity: Math.min(segment(incoming.arrival, 0, 0.06), 1 - segment(travel, 0.85, 1)),
          }}
        >
          <div className="flex -translate-x-1/2 -translate-y-1/2 items-center gap-space-100 rounded-[10px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] py-space-050 pr-space-150 pl-space-100 shadow-[0_8px_24px_-8px_color-mix(in_srgb,var(--bo-ink)_35%,transparent)]">
            <span className="relative">
              {/* A batch fans out behind its first document. */}
              {incoming.documents.slice(1).map((document, index) => (
                <span
                  key={document.id}
                  className="absolute top-0 left-0"
                  style={{
                    transform: `translate(${(index + 1) * 5}px, ${(index + 1) * -4}px) rotate(${(index + 1) * 6}deg)`,
                  }}
                >
                  <FileTypeIcon type={document.type} className="h-8 w-7" />
                </span>
              ))}
              <FileTypeIcon type={incoming.documents[0].type} className="relative h-8 w-7" />
            </span>
            <span className="text-xs font-medium whitespace-nowrap">
              {incoming.documents.length > 1
                ? copy.run.documentCount(incoming.documents.length)
                : copy.run.documents[incoming.documents[0].id].file}
            </span>
          </div>
        </div>
      )}
    </>
  );
}

function easeInOut(progress: number) {
  return progress < 0.5 ? 2 * progress * progress : 1 - (-2 * progress + 2) ** 2 / 2;
}

/**
 * Where the assessor's report lands: an empty slot while the case fills, waiting while the run
 * waits on it, and the report with the decision read out of it once it is uploaded.
 */
function AssessorReport({ position }: { position: Position }) {
  const copy = useCopy();
  if (progressAt(position, "extract") >= 1) {
    return (
      <div className="mt-space-200 flex items-center gap-space-150 rounded-[10px] border border-[color:var(--bo-fg)] px-space-150 py-space-100 text-sm">
        <FileTypeIcon type={ASSESSOR_REPORT_TYPE} className="h-8 w-7 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{copy.run.assessorReport}</span>
          <span className="block truncate text-xs text-[var(--bo-muted)]">
            {copy.run.upload.file}
          </span>
        </span>
        <span className="shrink-0 font-medium">{copy.auditedCase.decision}</span>
      </div>
    );
  }
  const waiting = progressAt(position, "wait") > 0;
  return (
    <div
      className={cn(
        "mt-space-200 flex items-center gap-space-150 rounded-[10px] border border-dashed px-space-150 py-space-100 text-sm transition-colors duration-300",
        waiting
          ? "border-[var(--bo-waiting)] bg-[var(--bo-waiting-bg)] text-[var(--bo-waiting)]"
          : "border-[color:var(--bo-border-strong)] text-[var(--bo-muted)]",
      )}
    >
      <Icon name="user" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">{copy.run.assessorReport}</span>
      <span className="text-xs">{waiting ? copy.run.waiting : copy.run.notWritten}</span>
    </div>
  );
}

/** The criteria, each with what the evidence says of it so far, and the audit once it runs. */
function CriteriaPanel({ position }: { position: Position }) {
  const copy = useCopy();
  const current = BEATS[position.beat];
  const readings = readingsAt(position);
  const audit = progressAt(position, "audit");
  const verdict = progressAt(position, "verdict");
  return (
    <div className="p-space-200 sm:p-card">
      <PanelLabel>{copy.run.criteria}</PanelLabel>
      <ul className="mt-space-150 overflow-hidden rounded-[10px] border border-[color:var(--bo-border)]">
        {CRITERIA.map((criterion, index) => {
          const reading = readings.get(criterion);
          const highlighted =
            (isActive(audit) && index === Math.floor(audit * CRITERIA.length)) ||
            ("drop" in current &&
              current.kind === "check" &&
              DROPS[current.drop].some((document) =>
                CASE_DOCUMENTS[document].readings.some(
                  (candidate) => candidate.criterion === criterion,
                ),
              ));
          return (
            <li
              key={criterion}
              className={cn(
                "flex min-h-14 items-center gap-space-150 border-t border-l-2 border-t-[color:var(--bo-border)] px-space-150 py-space-100 transition-colors duration-300 first:border-t-0",
                highlighted
                  ? "border-l-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)] bg-[var(--bo-violet-bg)]"
                  : "border-l-transparent",
              )}
            >
              <span className="min-w-0 flex-1 text-sm font-medium">{copy.criteria[criterion]}</span>
              {reading === undefined ? null : <FindingTag finding={reading} />}
            </li>
          );
        })}
      </ul>

      <div className="mt-space-300">
        <PanelLabel>{copy.audit.label}</PanelLabel>
      </div>
      {audit > 0 ? (
        <AuditOutcome audit={audit} verdict={verdict} />
      ) : (
        <p className="mt-space-150 rounded-[10px] border border-dashed border-[color:var(--bo-border-strong)] p-space-150 text-sm leading-6 text-[var(--bo-muted)]">
          {copy.run.auditPending}
        </p>
      )}
    </div>
  );
}

/**
 * What the audit found, as it goes: the decision, then each criterion once the audit has checked
 * it, grouped by where the decision holds and where it fails, with the evidence behind each. The
 * verdict closes it, with the reviewer the mismatch goes to.
 */
function AuditOutcome({ audit, verdict }: { audit: number; verdict: number }) {
  const copy = useCopy();
  // A criterion shows once the audit has passed it, in the order the criteria list highlights them.
  const checked = AUDITED_FINDINGS.filter(
    (_, index) => verdict > 0 || audit * AUDITED_FINDINGS.length > index + 0.5,
  );
  const holds = checked.filter((finding) => finding.finding === "supported");
  const fails = checked.filter((finding) => finding.finding !== "supported");
  return (
    <div className="mt-space-150 overflow-hidden rounded-[10px] border border-[color:var(--bo-border)] text-sm">
      <div className="flex items-center justify-between gap-space-150 px-space-150 py-space-100">
        <span>
          <span className="text-[var(--bo-muted)]">{copy.audit.decided}: </span>
          <span className="font-medium">{copy.auditedCase.decision}</span>
        </span>
        {verdict > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-space-050 rounded-full bg-[var(--bo-waiting-bg)] px-space-100 py-space-025 text-xs font-semibold text-[var(--bo-waiting)]">
            <Icon name="user-check" className="size-3.5" />
            {copy.audit.sentToReviewer}
          </span>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-space-050 text-xs text-[var(--bo-muted)]">
            <Icon name="loader" className="size-3.5 animate-spin" />
            {copy.audit.auditing}
          </span>
        )}
      </div>
      <AuditGroup title={copy.run.holds(holds.length, AUDITED_FINDINGS.length)} findings={holds} />
      <AuditGroup title={copy.run.fails(fails.length, AUDITED_FINDINGS.length)} findings={fails} />
    </div>
  );
}

function AuditGroup({
  title,
  findings,
}: {
  title: string;
  findings: readonly (typeof AUDITED_FINDINGS)[number][];
}) {
  const copy = useCopy();
  if (findings.length === 0) {
    return null;
  }
  return (
    <div className="border-t border-[color:var(--bo-border)] px-space-150 py-space-100">
      <p className="text-xs font-medium text-[var(--bo-muted)]">{title}</p>
      <ul className="mt-space-100 space-y-space-100">
        {findings.map((finding) => {
          const display = FINDING_DISPLAY[finding.finding];
          return (
            <li key={finding.criterion} className="flex gap-space-100">
              <span
                className={`mt-space-025 flex size-5 shrink-0 items-center justify-center rounded-full ${display.className}`}
              >
                <Icon name={display.icon} className="size-3" strokeWidth={2.5} />
              </span>
              <span className="min-w-0">
                <span className="block leading-5 font-medium">
                  {copy.criteria[finding.criterion]}
                </span>
                <span className="block text-xs leading-5 text-pretty text-[var(--bo-muted)]">
                  {finding.finding === "conflicting"
                    ? copy.run.conflicts(copy.auditedCase.details[finding.criterion])
                    : finding.finding === "missing"
                      ? copy.run.noEvidence(copy.auditedCase.details[finding.criterion])
                      : copy.auditedCase.details[finding.criterion]}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function FindingTag({ finding }: { finding: Finding }) {
  const copy = useCopy();
  const display = FINDING_DISPLAY[finding];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-space-050 rounded-full px-space-100 py-space-025 text-[10px] font-semibold tracking-[0.08em] uppercase ${display.className}`}
    >
      <Icon name={display.icon} className="size-3" strokeWidth={2.5} />
      {copy.findings[finding]}
    </span>
  );
}

/**
 * Where the assessor hands in their report, open beside the case from when they start until the run
 * has read it. They drag the Word file they wrote into it, it uploads, and the run reads the decision
 * out of it. The case narrows to make room rather than sitting under it, so the evidence stays in
 * view.
 */
function ReportUpload({ position }: { position: Position }) {
  const copy = useCopy();
  const drag = progressAt(position, "drag");
  const attach = progressAt(position, "attach");
  const extract = progressAt(position, "extract");
  const open = drag > 0 && extract < 1;
  return (
    <div
      aria-hidden={!open}
      className={cn(
        "shrink-0 overflow-hidden bg-[var(--bo-panel)] transition-[width] duration-500 ease-out max-lg:w-full",
        open
          ? "border-t border-[color:var(--bo-border)] lg:w-[24rem] lg:border-t-0 lg:border-l"
          : "max-lg:hidden lg:w-0",
      )}
    >
      {/* At its full width while the panel's own width grows, so the panel slides in rather than
          reflowing. */}
      <div className="lg:w-[24rem]">
        <div className="flex items-center gap-space-150 border-b border-[color:var(--bo-border)] px-space-200 py-space-150">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--bo-fg)] text-[var(--bo-bg)]">
            <Icon name="user" className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium">{copy.run.upload.title}</span>
            <span className="block text-xs text-[var(--bo-muted)]">{copy.run.upload.signedIn}</span>
          </span>
        </div>
        <div className="p-space-200">
          {attach > 0 ? (
            <UploadedReport attach={attach} extract={extract} />
          ) : (
            <ReportDropZone drag={drag} />
          )}
        </div>
      </div>
    </div>
  );
}

// How far into the drag the file is over the drop zone, which shows it only by lighting up.
const DRAG_HOVER_AT = 0.35;

/** The empty drop zone, lit up while the assessor holds their report over it. */
function ReportDropZone({ drag }: { drag: number }) {
  const copy = useCopy();
  const hovering = drag >= DRAG_HOVER_AT;
  return (
    <div
      className={cn(
        "flex min-h-48 flex-col items-center justify-center gap-space-100 rounded-[12px] border-2 border-dashed px-space-200 text-center text-sm transition-colors duration-200",
        hovering
          ? "border-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)] bg-[var(--bo-violet-bg)] text-[var(--bo-fg)]"
          : "border-[color:var(--bo-border-strong)] text-[var(--bo-muted)]",
      )}
    >
      <Icon name="upload" className="size-5" />
      <span className="font-medium">{hovering ? copy.run.upload.drop : copy.run.upload.drag}</span>
      <span className="text-xs text-[var(--bo-muted)]">{copy.run.upload.formats}</span>
    </div>
  );
}

/**
 * The dropped report: uploading, then being read, with what the run reads out of it appearing one
 * reading at a time.
 */
function UploadedReport({ attach, extract }: { attach: number; extract: number }) {
  const copy = useCopy();
  const reading = isActive(extract);
  // The decision first, as the case states it, then the rest of what the run reads.
  const readings = [
    { label: copy.run.upload.decision, value: copy.auditedCase.decision },
    ...copy.run.upload.readings,
  ];
  return (
    <div>
      <div
        className={cn(
          "relative flex items-center gap-space-150 overflow-hidden rounded-[10px] border px-space-150 py-space-100 transition-colors duration-300",
          reading
            ? "border-[color:color-mix(in_srgb,var(--bo-violet)_40%,transparent)] bg-[var(--bo-violet-bg)]"
            : "border-[color:var(--bo-border)]",
        )}
      >
        <FileTypeIcon type={ASSESSOR_REPORT_TYPE} className="h-8 w-7 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{copy.run.upload.file}</span>
          <span className="block truncate text-xs text-[var(--bo-muted)]">
            {attach < 1 ? copy.run.upload.uploading : copy.run.upload.uploaded}
          </span>
        </span>
        {reading ? (
          <StepTag className="bg-[var(--bo-panel)] text-[var(--bo-violet)]">
            {copy.run.reading}
          </StepTag>
        ) : null}
        {attach < 1 ? (
          <span
            className="absolute bottom-0 left-0 h-0.5 bg-[var(--bo-fg)]"
            style={{ width: `${attach * 100}%` }}
          />
        ) : null}
      </div>

      <div className="mt-space-300">
        <PanelLabel>{copy.run.upload.readFrom}</PanelLabel>
      </div>
      {/* Every reading keeps its room before it shows, so the panel does not grow as they do. */}
      <dl className="mt-space-150 overflow-hidden rounded-[10px] border border-[color:var(--bo-border)]">
        {readings.map((reading, index) => {
          const shown = extract >= (index + 1) / (readings.length + 1);
          return (
            <div
              key={reading.label}
              className="flex min-h-11 items-center gap-space-150 border-t border-[color:var(--bo-border)] px-space-150 py-space-100 text-sm first:border-t-0"
            >
              <dt className="w-32 shrink-0 text-[var(--bo-muted)]">{reading.label}</dt>
              <dd
                className={cn(
                  "min-w-0 flex-1 font-medium transition-opacity duration-300",
                  shown ? "opacity-100" : "opacity-0",
                )}
              >
                {reading.value}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
