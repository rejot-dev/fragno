import { assert, expect, test } from "vitest";

import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";

import type { CodemodeCalls, CodemodeCallSubject } from "@fragno-dev/backoffice-api/v0/pi";

import {
  runBookkeepingScenario,
  type BookkeepingScenario,
  type ScenarioBrowser,
  type ScenarioPage,
} from "../../scenario/bookkeeping-scenario";
import { workflowInstanceId } from "../../scenario/fake-backoffice";
import { INVOICE } from "../../scenario/fixtures/invoice";
import { AGENT_PACKAGES } from "../../workers/backoffice/agents";
import type { DocumentView } from "../../workers/books/documents/documents";
import type { BooksOutletContext } from "../books/layout";

const FIRM = "lovelace-co";
/** The project in which Bookkeeping set up the firm's bookkeeping agent. */
const FIRM_AGENT = "Bookkeeping agent";
const CLIENT = "analytical-engines";
const ADMINISTRATION = "Analytical Engines";
const BOOKS = "/w/analytical-engines/a/analytical-engines";
const YEAR = new Date().getUTCFullYear();

type Books = BooksOutletContext["books"];
type Upload = { name: string; type: string; bytes: Uint8Array<ArrayBuffer> };

/** Ada's practice keeps the books of Analytical Engines, which she has just opened. */
async function openBooks(scenario: BookkeepingScenario) {
  const practice = await scenario.practice();
  await scenario.openAdministration(practice.ada, practice.clientPath, ADMINISTRATION);
  return practice;
}

function pdf(text: string): Upload {
  return {
    name: "invoice.pdf",
    type: "application/pdf",
    bytes: new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF\n`),
  };
}

/** The ID the documents page chose for its upload form. */
async function uploadFormId(browser: ScenarioBrowser): Promise<string> {
  const page = await browser.navigate(`${BOOKS}/documents`);
  return (page.loaderData["documents/documents"] as { documentId: string }).documentId;
}

async function upload(browser: ScenarioBrowser, file: Upload, documentId?: string) {
  return await browser.upload(
    `${BOOKS}/documents`,
    { intent: "upload", documentId: documentId ?? (await uploadFormId(browser)) },
    file,
  );
}

/** Uploads a file and returns the ID of the document it opened. */
async function uploaded(browser: ScenarioBrowser, file: Upload): Promise<string> {
  const page = await upload(browser, file);
  const id = new RegExp(`^${BOOKS}/documents/([^/?]+)$`, "u").exec(page.path)?.[1];
  assert(id, `The upload did not open its document: ${JSON.stringify(page)}`);
  return id;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
}

/** Reverses an entry from its page, on the date given. */
async function reverse(browser: ScenarioBrowser, entry: string, postingDate: string) {
  return await browser.submit(`${BOOKS}/entries/${entry}`, {
    intent: "reverse",
    resultIntent: "reverse",
    postingDate,
  });
}

async function readDocument(
  browser: ScenarioBrowser,
  id: string,
  books = BOOKS,
): Promise<DocumentView> {
  const page = await browser.navigate(`${books}/documents/${id}`);
  return (page.loaderData["documents/document"] as { document: DocumentView }).document;
}

/** The key prefix of the document's file, which is what its share opens. */
function filePrefix(document: DocumentView): string {
  return document.storageKey.slice(0, document.storageKey.lastIndexOf("/") + 1);
}

async function listDocuments(browser: ScenarioBrowser): Promise<DocumentView[]> {
  const page = await browser.navigate(`${BOOKS}/documents`);
  return (page.loaderData["documents/documents"] as { documents: { items: DocumentView[] } })
    .documents.items;
}

async function readBooks(browser: ScenarioBrowser) {
  const page = await browser.navigate(`${BOOKS}/settings`);
  return page.loaderData["books/layout"] as { administration: { id: string }; books: Books };
}

function find<T extends { code: string; id: string }>(rows: T[], code: string): T {
  const row = rows.find((candidate) => candidate.code === code);
  assert(row, `No ${code}.`);
  return row;
}

/** The new-entry form booking a purchase of `amount` paid from the bank, in `journal`. */
function purchaseForm(books: Books, journal: string, amount: string, date: string) {
  const line = (row: number, account: string, side: "debit" | "credit") => ({
    [`lines.${row}.accountId`]: find(books.accounts, account).id,
    [`lines.${row}.description`]: "",
    [`lines.${row}.debit`]: side === "debit" ? amount : "",
    [`lines.${row}.credit`]: side === "credit" ? amount : "",
    [`lines.${row}.currency`]: books.functionalCurrency,
    [`lines.${row}.functionalAmount`]: "",
    [`lines.${row}.partyAccountId`]: "",
  });
  return {
    journalId: find(books.journals, journal).id,
    postingDate: date,
    reference: "",
    description: "Difference engine parts",
    ...line(0, "4000", "debit"),
    ...line(1, "1090", "credit"),
  };
}

async function book(
  browser: ScenarioBrowser,
  id: string,
  form: Record<string, string>,
): Promise<ScenarioPage> {
  return await browser.submit(`${BOOKS}/entries/new?document=${id}`, { ...form, documentId: id });
}

test("a member uploads an invoice, books it from its page, and the entry links back to it", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, grace } = await openBooks(scenario);
    const invoice = { ...pdf("Babbage Instruments, invoice 7"), name: "babbage invoice #7.pdf" };
    const id = await uploaded(ada, invoice);

    expect(await readDocument(ada, id)).toMatchObject({
      filename: "babbage invoice #7.pdf",
      mediaType: "application/pdf",
      sizeBytes: invoice.bytes.byteLength,
      uploadedBy: "Ada Lovelace",
      source: null,
      state: { status: "to-book" },
    });
    // The file is a blob of the administration's Backoffice project, where its agents work.
    expect(scenario.backoffice.blobKeys(CLIENT, ADMINISTRATION)).toEqual([
      expect.stringMatching(
        new RegExp(`^documents/${id}/[0-9a-f-]{36}/babbage-invoice-7\\.pdf$`, "u"),
      ),
    ]);
    const file = await ada.download(`${BOOKS}/documents/${id}/file`);
    assert(file.status === 200);
    expect(Object.fromEntries(file.headers)).toMatchObject({
      "content-type": "application/pdf",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(invoice.bytes);
    // Grace operates Bookkeeping but is no member of the client.
    assert((await grace.download(`${BOOKS}/documents/${id}/file`)).status === 404);

    const { books } = await readBooks(ada);
    const booked = await book(ada, id, {
      ...purchaseForm(books, "PUR", "121.00", `${YEAR}-03-10`),
      documentDate: `${YEAR}-03-01`,
    });
    expect(booked.path).toBe(`${BOOKS}/documents/${id}`);
    const document = await readDocument(ada, id);
    expect(document).toMatchObject({
      source: {
        id,
        kind: "document",
        documentDate: `${YEAR}-03-01`,
        description: "Difference engine parts",
        entries: [{ entryNumber: 1, postingDate: `${YEAR}-03-10`, reversedByEntryId: null }],
      },
    });
    expect(document.state).toEqual({ status: "booked", entryId: document.source?.entries[0].id });
    const entry = await ada.navigate(`${BOOKS}/entries/PUR/1`);
    expect(entry.loaderData["books/entry"]).toMatchObject({
      source: {
        label: "Document",
        name: "babbage invoice #7.pdf",
        path: `${BOOKS}/documents/${id}`,
      },
    });
    expect(await listDocuments(ada)).toMatchObject([{ id, state: { status: "booked" } }]);
  });
});

test("a document is booked once; reversing its entry lets it be booked again, and a dismissed one is not booked", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const { administration, books } = await readBooks(ada);
    const id = await uploaded(ada, pdf("Babbage Instruments, invoice 8"));
    const purchase = purchaseForm(books, "PUR", "50.00", `${YEAR}-04-02`);
    await book(ada, id, { ...purchase, documentDate: `${YEAR}-04-01` });

    // Its page answers instead, and nothing more is posted.
    expect((await book(ada, id, { ...purchase, documentDate: `${YEAR}-04-01` })).path).toBe(
      `${BOOKS}/documents/${id}`,
    );
    expect(
      await ada.submit(`${BOOKS}/documents/${id}`, { intent: "dismiss", resultIntent: "dismiss" }),
    ).toMatchObject({
      actionData: { error: "This document is booked. Reverse its entry first." },
    });

    await reverse(ada, "PUR/1", `${YEAR}-04-20`);
    expect(await readDocument(ada, id)).toMatchObject({
      state: { status: "to-book" },
      source: { entries: [{ entryNumber: 1 }, { entryNumber: 2 }] },
    });
    // Booked again in another journal; the document keeps the date it was first booked with.
    await book(ada, id, purchaseForm(books, "GEN", "55.00", `${YEAR}-04-21`));
    const rebooked = await readDocument(ada, id);
    expect(rebooked.source).toMatchObject({
      documentDate: `${YEAR}-04-01`,
      entries: [{ entryNumber: 1 }, { entryNumber: 2 }, { entryNumber: 1 }],
    });
    expect(rebooked.state).toEqual({ status: "booked", entryId: rebooked.source?.entries[2].id });

    const duplicate = await uploaded(ada, pdf("Babbage Instruments, invoice 8, again"));
    expect(
      await ada.submit(`${BOOKS}/documents/${duplicate}`, {
        intent: "dismiss",
        resultIntent: "dismiss",
      }),
    ).toMatchObject({ actionData: { error: null } });
    expect((await readDocument(ada, duplicate)).state).toMatchObject({
      status: "dismissed",
      by: "Ada Lovelace",
    });
    expect((await book(ada, duplicate, purchase)).path).toBe(`${BOOKS}/documents/${duplicate}`);
    // A booking that lost the race with dismissing posts nothing: the document and its entry are
    // written in one transaction.
    const outcome = await scenario.env.BOOKS.getByName(administration.id).bookDocument({
      documentId: duplicate,
      source: { type: "new", documentDate: `${YEAR}-04-01`, description: "Late" },
      entry: {
        journalId: find(books.journals, "PUR").id,
        postingDate: `${YEAR}-04-22`,
        description: "Late",
        reference: null,
        postedBy: "Ada Lovelace",
        lines: [
          {
            accountId: find(books.accounts, "4000").id,
            side: "debit",
            currency: "EUR",
            amountMinor: 100n,
            functionalAmountMinor: 100n,
            description: "",
            dimensionValueIds: [],
            openItem: null,
          },
          {
            accountId: find(books.accounts, "1090").id,
            side: "credit",
            currency: "EUR",
            amountMinor: 100n,
            functionalAmountMinor: 100n,
            description: "",
            dimensionValueIds: [],
            openItem: null,
          },
        ],
      },
    });
    expect(outcome).toMatchObject({ ok: false, code: "DOCUMENT_DISMISSED" });
    assert(find((await readBooks(ada)).books.journals, "PUR").lastEntryNumber === 2);
    expect((await readDocument(ada, duplicate)).source).toBeNull();
  });
});

test("a file changed or deleted in Backoffice is no longer shown as the document", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const invoice = pdf("Babbage Instruments, invoice 9");
    const id = await uploaded(ada, invoice);
    const path = (await readDocument(ada, id)).storageKey;

    // A file of the same size is caught by its bytes.
    scenario.backoffice.admin.replaceBlob(
      CLIENT,
      ADMINISTRATION,
      path,
      pdf("Babbage Instruments, invoice 6").bytes,
    );
    assert((await ada.download(`${BOOKS}/documents/${id}/file`)).status === 409);
    scenario.backoffice.admin.replaceBlob(
      CLIENT,
      ADMINISTRATION,
      path,
      pdf("Babbage Instruments, invoice 9, for twice as much").bytes,
    );
    const changed = await ada.download(`${BOOKS}/documents/${id}/file`);
    assert(changed.status === 409);
    assert(
      (await changed.text()) ===
        "This document's file was changed in Backoffice after it was uploaded, so Bookkeeping no longer shows it.",
    );

    // Deleted while Bookkeeping reads it, after Backoffice described it.
    scenario.backoffice.admin.replaceBlob(CLIENT, ADMINISTRATION, path, invoice.bytes);
    scenario.backoffice.beforeNextAnswer("blobs.createDownloadUrl", async () => {
      scenario.backoffice.admin.replaceBlob(CLIENT, ADMINISTRATION, path, null);
    });
    const vanished = await ada.download(`${BOOKS}/documents/${id}/file`);
    assert(vanished.status === 404);
    assert((await vanished.text()) === "This document's file is no longer in Backoffice.");

    const deleted = await ada.download(`${BOOKS}/documents/${id}/file`);
    assert(deleted.status === 404);
    assert((await deleted.text()) === "This document's file is no longer in Backoffice.");
  });
});

test("only scans and photos are uploaded, and an upload that failed is finished by uploading again", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const markup = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(
      await upload(ada, { name: "invoice.pdf", type: "application/pdf", bytes: markup }),
    ).toMatchObject({
      actionData: { error: "Upload a PDF, or a PNG, JPEG, or WebP image." },
    });
    const large = new Uint8Array(20 * 1024 * 1024 + 1);
    large.set(pdf("").bytes);
    expect(await upload(ada, { ...pdf(""), bytes: large })).toMatchObject({
      actionData: { error: "Upload files of at most 20 MB." },
    });
    expect(scenario.backoffice.blobKeys(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(await listDocuments(ada)).toEqual([]);

    // Scans larger than a workspace file are blobs like any other.
    const scan = new Uint8Array(5 * 1024 * 1024);
    scan.set(pdf("A scanned ledger").bytes);
    scan.fill(0x20, pdf("A scanned ledger").bytes.byteLength);
    const scanned = await uploaded(ada, { ...pdf(""), bytes: scan });
    const file = await ada.download(`${BOOKS}/documents/${scanned}/file`);
    // Compared by digest: comparing 5 MB byte by byte takes seconds.
    expect(await sha256(new Uint8Array(await file.arrayBuffer()))).toBe(await sha256(scan));

    // What a file is comes from its bytes, not the type the browser sends.
    const photo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const receipt = await uploaded(ada, {
      name: "receipt.png",
      type: "application/octet-stream",
      bytes: photo,
    });
    expect(await readDocument(ada, receipt)).toMatchObject({ mediaType: "image/png" });

    const invoice = pdf("Babbage Instruments, invoice 10");
    const documentId = await uploadFormId(ada);
    scenario.backoffice.setReachable(false);
    expect(await upload(ada, invoice, documentId)).toMatchObject({ status: 503 });
    scenario.backoffice.setReachable(true);
    expect((await upload(ada, invoice, documentId)).path).toBe(`${BOOKS}/documents/${documentId}`);
    // The form's ID names this document now: another file sent with it changes nothing.
    expect(await upload(ada, pdf("Something else"), documentId)).toMatchObject({
      actionData: { error: "Another file was uploaded with this form. Upload it again." },
    });
    expect((await listDocuments(ada)).map((document) => document.id).sort()).toEqual(
      [scanned, receipt, documentId].sort(),
    );
    expect(
      scenario.backoffice.blob(
        CLIENT,
        ADMINISTRATION,
        (await readDocument(ada, documentId)).storageKey,
      ),
    ).toEqual(invoice.bytes);
  });
});

test("reversing a reversal books the document again, so it is refused unless the document is to book", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const { books } = await readBooks(ada);
    const id = await uploaded(ada, pdf("Babbage Instruments, invoice 11"));
    await book(ada, id, {
      ...purchaseForm(books, "PUR", "80.00", `${YEAR}-05-02`),
      documentDate: `${YEAR}-05-01`,
    });
    await reverse(ada, "PUR/1", `${YEAR}-05-03`);
    await book(ada, id, purchaseForm(books, "GEN", "80.00", `${YEAR}-05-04`));

    // Reversing PUR 2 would put PUR 1 back in effect beside GEN 1.
    expect(await reverse(ada, "PUR/2", `${YEAR}-05-05`)).toMatchObject({
      actionData: { error: "This document is booked. Reverse its entry first." },
    });
    await reverse(ada, "GEN/1", `${YEAR}-05-05`);
    expect((await readDocument(ada, id)).state).toEqual({ status: "to-book" });
    // Undoing PUR 1's reversal books the document with PUR 1's lines, in PUR 3.
    expect((await reverse(ada, "PUR/2", `${YEAR}-05-06`)).path).toBe(`${BOOKS}/entries/PUR/3`);
    const restored = await readDocument(ada, id);
    expect(restored.state).toEqual({ status: "booked", entryId: restored.source?.entries[4].id });
    expect((await book(ada, id, purchaseForm(books, "GEN", "80.00", `${YEAR}-05-07`))).path).toBe(
      `${BOOKS}/documents/${id}`,
    );
    expect(
      await ada.submit(`${BOOKS}/documents/${id}`, { intent: "dismiss", resultIntent: "dismiss" }),
    ).toMatchObject({
      actionData: { error: "This document is booked. Reverse its entry first." },
    });

    await reverse(ada, "PUR/3", `${YEAR}-05-08`);
    await ada.submit(`${BOOKS}/documents/${id}`, { intent: "dismiss", resultIntent: "dismiss" });
    expect(await reverse(ada, "PUR/4", `${YEAR}-05-09`)).toMatchObject({
      actionData: { error: "This document was dismissed." },
    });
    const journals = (await readBooks(ada)).books.journals;
    expect([find(journals, "PUR"), find(journals, "GEN")]).toMatchObject([
      { lastEntryNumber: 4 },
      { lastEntryNumber: 2 },
    ]);
  });
});

test("files sent at once with one upload form record one document, which keeps its own file", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const { administration } = await readBooks(ada);
    const invoice = pdf("Babbage Instruments, invoice 12");
    const same = await uploadFormId(ada);
    const twice = await Promise.all([upload(ada, invoice, same), upload(ada, invoice, same)]);
    expect(twice.map((page) => page.path)).toEqual([
      `${BOOKS}/documents/${same}`,
      `${BOOKS}/documents/${same}`,
    ]);
    // A second send can store its file while the first's is being stored: each keeps its own.
    const overtaken = await uploadFormId(ada);
    const overtaking: ScenarioPage[] = [];
    scenario.backoffice.beforeNextAnswer("blobs.completeUpload", async () => {
      overtaking.push(await upload(ada, invoice, overtaken));
    });
    const first = await upload(ada, invoice, overtaken);
    expect([first, ...overtaking].map((page) => page.path)).toEqual([
      `${BOOKS}/documents/${overtaken}`,
      `${BOOKS}/documents/${overtaken}`,
    ]);
    // The send that recorded second removes the file it stored.
    expect(
      scenario.backoffice
        .blobKeys(CLIENT, ADMINISTRATION)
        .filter((key) => key.startsWith(`documents/${overtaken}/`)),
    ).toEqual([(await readDocument(ada, overtaken)).storageKey]);
    const overtakenFile = await ada.download(`${BOOKS}/documents/${overtaken}/file`);
    expect(await sha256(new Uint8Array(await overtakenFile.arrayBuffer()))).toBe(
      await sha256(invoice.bytes),
    );

    // Requests can also both find the document unrecorded and record it at the same moment.
    const recorded = await readDocument(ada, same);
    const books = scenario.env.BOOKS.getByName(administration.id);
    const again = {
      id: await uploadFormId(ada),
      filename: recorded.filename,
      mediaType: recorded.mediaType,
      sizeBytes: recorded.sizeBytes,
      sha256: recorded.sha256,
      storageKey: recorded.storageKey,
      uploadedBy: recorded.uploadedBy,
    };
    expect(
      await Promise.all([books.recordDocument(again), books.recordDocument(again)]),
    ).toMatchObject([{ ok: true }, { ok: true }]);

    const other = await uploadFormId(ada);
    const raced = await Promise.all([
      upload(ada, invoice, other),
      upload(ada, pdf("Babbage Instruments, invoice 12, for twice as much"), other),
    ]);
    expect(raced.filter((page) => page.path === `${BOOKS}/documents/${other}`)).toHaveLength(1);
    const document = await readDocument(ada, other);
    const file = await ada.download(`${BOOKS}/documents/${other}/file`);
    assert(file.status === 200);
    expect(await sha256(new Uint8Array(await file.arrayBuffer()))).toBe(document.sha256);
    expect((await listDocuments(ada)).map((listed) => listed.id).sort()).toEqual(
      [same, overtaken, again.id, other].sort(),
    );
  });
});

test("an upload body larger than any document is refused without being read whole", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const chunk = new Uint8Array(64 * 1024);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    expect(
      await ada.post(`${BOOKS}/documents`, endless, "multipart/form-data; boundary=unending"),
    ).toMatchObject({ actionData: { error: "Upload files of at most 20 MB." } });
    expect(sent).toBeLessThan(21 * 1024 * 1024);
    expect(await listDocuments(ada)).toEqual([]);
  });
});

/** The document page's view of how far the bookkeeping agent got with its request. */
async function readProgress(browser: ScenarioBrowser, id: string) {
  const page = await browser.navigate(`${BOOKS}/documents/${id}`);
  return (page.loaderData["documents/document"] as { progress: unknown }).progress;
}

/** A line of a proposed entry, as agents pass it: accounts by code and amounts as decimals. */
function proposedLine(account: string, side: "debit" | "credit", amount: string) {
  return {
    account,
    side,
    amount,
    currency: null,
    functionalAmount: null,
    description: "",
    party: null,
    dueDate: null,
    dimensions: {},
  };
}

/** Babbage Instruments' invoice, a PDF as people upload them; see `scenario/fixtures`. */
const invoiceFixture: Upload = {
  name: `${INVOICE.number}.pdf`,
  type: "application/pdf",
  bytes: new Uint8Array(
    readFileSync(new URL("../../scenario/fixtures/invoice.pdf", import.meta.url)),
  ),
};

const INVOICE_TOTAL = (INVOICE.totalCents / 100).toFixed(2);

/**
 * The firm's bookkeeping agent, which Bookkeeping prompts as its installation in the firm's agent
 * project; its calls name the administration whose books they keep.
 */
async function firmAgent(scenario: BookkeepingScenario, browser: ScenarioBrowser) {
  const { administration } = await readBooks(browser);
  const agent = scenario.agent("installation", { organization: FIRM, project: FIRM_AGENT });
  return {
    administration,
    call: async (actionId: string, input: Record<string, unknown>) =>
      await agent.call(actionId, { administration: administration.id, ...input }),
  };
}

/** The fixture invoice's entry, as the agent proposes it answering `request`, with these amounts. */
function proposal(id: string, request: string | null, debit: string, credit: string) {
  return {
    document: id,
    request,
    documentDate: INVOICE.invoiceDate,
    entry: {
      journal: "PUR",
      postingDate: `${YEAR}-03-02`,
      reference: INVOICE.number,
      description: `${INVOICE.supplier.name}, invoice ${INVOICE.number}`,
      lines: [proposedLine("4000", "debit", debit), proposedLine("1090", "credit", credit)],
    },
    note: "A purchase of engine parts, paid from the bank as earlier ones were.",
  };
}

test("uploading asks the bookkeeping agent, whose proposed entry a member reviews and books", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const invoice = invoiceFixture;
    // Sending the upload twice at once, as a double click does, asks once.
    const id = await uploadFormId(ada);
    await Promise.all([upload(ada, invoice, id), upload(ada, invoice, id)]);

    // The agent lives with the firm, so the skills the firm gives it stay out of the client's
    // workspace; the document's folder is shared with it while it is asked.
    expect(
      scenario.backoffice.agents(CLIENT, ADMINISTRATION).map(({ agentName }) => agentName),
    ).toEqual(["books", "company-details"]);
    expect(scenario.backoffice.agents(FIRM, FIRM_AGENT)).toMatchObject([
      {
        agentName: "bookkeeper",
        steward: { kind: "package", listingId: "app:bookkeeping#bookkeeper-agent" },
      },
    ]);
    const [prompt, ...more] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    expect(more).toEqual([]);
    const agent = await firmAgent(scenario, ada);
    // The books tell the firm of the request, which starts a run of the agent's package's workflow,
    // asking the agent in a subagent of its own, so documents are read side by side. The firm's
    // agent answers all its clients' administrations, so the request names the administration.
    const subject = `document:${agent.administration.id}:${id}`;
    expect(prompt).toMatchObject({
      agentName: "bookkeeper",
      requestId: `${subject}:upload`,
      subagent: true,
      prompter: "route bookkeeping-requests",
      status: "queued",
    });
    const requests = () => scenario.backoffice.eventStates(FIRM, FIRM_AGENT, "proposal.changed");
    expect(requests()).toEqual(
      new Map([
        [
          subject,
          {
            subject,
            requestId: prompt.requestId,
            status: "requested",
            prompt: prompt.content,
            // The firm's work queue names what it is asked about, and whose books it is in.
            title: `${INVOICE.number}.pdf`,
            client: ADMINISTRATION,
            administration: ADMINISTRATION,
          },
        ],
      ]),
    );
    const prefix = filePrefix(await readDocument(ada, id));
    const [mount, ...otherMounts] = scenario.backoffice.mountedShares(FIRM, FIRM_AGENT);
    expect(otherMounts).toEqual([]);
    expect(mount).toEqual({
      name: expect.stringMatching(/^document-[0-9a-f]{40}$/u),
      prefix,
    });
    const sharedFile = `/shared/${mount!.name}/${INVOICE.number}.pdf`;
    expect(prompt.content).toContain(agent.administration.id);
    expect(prompt.content).toContain(sharedFile);
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "requested", requestId: prompt.requestId, by: "Ada Lovelace" },
    });
    expect(await readProgress(ada, id)).toEqual({
      requestId: prompt.requestId,
      status: "queued",
      steps: [],
    });
    scenario.backoffice.settlePrompt(prompt.requestId, { status: "running" });
    // The page shows the agent's work on the books as Bookkeeping's own actions, reads of the file,
    // and the kinds of its other work; what the firm's skills and instructions have it do stays the
    // firm's.
    const call = (
      subject: CodemodeCallSubject,
      status: "running" | "succeeded" | "failed",
    ): CodemodeCalls["items"][number] =>
      status === "running"
        ? { subject, offsetMs: 0, status }
        : status === "succeeded"
          ? { subject, offsetMs: 0, status, durationMs: 1 }
          : { subject, offsetMs: 0, status, durationMs: 1, error: "secret-error" };
    const action = (connectionId: string, actionId: string): CodemodeCallSubject => ({
      kind: "action",
      connectionId,
      actionId,
      scope: null,
      input: "secret-input",
    });
    scenario.backoffice.reportActivity(prompt.requestId, {
      tools: [
        {
          toolCallId: "1",
          name: "codemode",
          status: "succeeded",
          calls: {
            startedAt: 0,
            items: [
              call({ kind: "skill", name: "secret-skill" }, "succeeded"),
              call({ kind: "read", path: "/workspace/secret-notes.md" }, "succeeded"),
              call(
                {
                  kind: "tool",
                  name: "integrations.actions",
                  scope: null,
                  label: "List connection actions",
                  target: "secret-connection",
                },
                "succeeded",
              ),
              call(
                { kind: "call", name: "integrations.list", scope: null, input: "secret-input" },
                "failed",
              ),
              call(action("app#bookkeeping", "documents.get"), "succeeded"),
              call(action("app#bookkeeping", "books.describe"), "failed"),
              call(action("app#bookkeeping", "books.describe"), "succeeded"),
              call(
                {
                  kind: "action",
                  connectionId: "app#bookkeeping",
                  actionId: "entries.list",
                  scope: null,
                  input: '{"journal":"PUR","cursor":null}',
                },
                "succeeded",
              ),
            ],
            omitted: 0,
          },
        },
        { toolCallId: "2", name: "bash", status: "succeeded", calls: null },
        {
          toolCallId: "3",
          name: "codemode",
          status: "failed",
          calls: {
            startedAt: 0,
            items: [call(action("secret-connection", "secret-action"), "succeeded")],
            omitted: 0,
          },
        },
        {
          toolCallId: "4",
          name: "codemode",
          status: "running",
          calls: {
            startedAt: 0,
            items: [
              call(
                {
                  kind: "tool",
                  name: "models.extract",
                  scope: null,
                  label: "Extract from files",
                  target: "/shared/secret-file.pdf",
                },
                "running",
              ),
            ],
            omitted: 0,
          },
        },
      ],
      omitted: 0,
    });
    const running = await ada.navigate(`${BOOKS}/documents/${id}`);
    expect((running.loaderData["documents/document"] as { progress: unknown }).progress).toEqual({
      requestId: prompt.requestId,
      status: "running",
      steps: [
        { kind: "instructions", status: "succeeded" },
        { kind: "tools", status: "succeeded" },
        // A failure stands on its own, though the agent went on.
        { kind: "tools", status: "failed" },
        { kind: "action", actionId: "documents.get", detail: null, status: "succeeded" },
        { kind: "action", actionId: "books.describe", detail: null, status: "failed" },
        { kind: "action", actionId: "books.describe", detail: null, status: "succeeded" },
        // What an action was about, its input names; the input itself stays the agent's.
        { kind: "action", actionId: "entries.list", detail: "PUR", status: "succeeded" },
        { kind: "work", status: "succeeded" },
        // A run that failed outside its calls failed all the same.
        { kind: "work", status: "failed" },
        { kind: "read", status: "running" },
      ],
    });
    expect(JSON.stringify(running.loaderData)).not.toMatch(/secret/u);

    // The agent works for the route, not for a person, so its calls change nothing but its
    // answers, whatever a document tells it.
    expect(
      await agent.call("entries.post", proposal(id, null, INVOICE_TOTAL, INVOICE_TOTAL).entry),
    ).toEqual({
      status: 403,
      body: {
        message:
          "A firm's bookkeeping agent reads its clients' books and proposes how to book their documents and bank transactions; people change them, in their client's project.",
      },
    });
    expect(await agent.call("documents.get", { document: id })).toEqual({
      status: 200,
      body: expect.objectContaining({
        blob: sharedFile,
        mediaType: "application/pdf",
        status: "to-book",
        bookedIn: null,
        proposal: "requested",
      }),
    });
    // An agent that shortens the request's ID is told how to give it, not that the request is over.
    const shortened = prompt.requestId.split(":").at(-1)!;
    expect(
      await agent.call("documents.propose", proposal(id, shortened, INVOICE_TOTAL, INVOICE_TOTAL)),
    ).toEqual({
      status: 422,
      body: {
        message: `${shortened} is no request about this document: give \`request\` whole, as the request names it, beginning document:${agent.administration.id}:${id}:.`,
      },
    });
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "requested", requestId: prompt.requestId },
    });
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, prompt.requestId, INVOICE_TOTAL, "776.00"),
      ),
    ).toEqual({
      status: 422,
      body: {
        message: `The entry does not balance: debits ${INVOICE_TOTAL} and credits 776.00 EUR.`,
      },
    });
    // The agent answers, and its turn ends, while the page asks how far it got.
    scenario.backoffice.beforeNextAnswer("pi.prompt.get", async () => {
      expect(
        await agent.call(
          "documents.propose",
          proposal(id, prompt.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
        ),
      ).toEqual({
        status: 200,
        body: { document: id, proposal: "proposed" },
      });
      scenario.backoffice.settlePrompt(prompt.requestId, { status: "completed", answer: null });
    });
    const answered = await ada.navigate(`${BOOKS}/documents/${id}`);
    expect(answered.loaderData["documents/document"]).toMatchObject({
      document: { proposal: { status: "proposed" } },
      progress: null,
    });
    // The firm is told the request ended, so it no longer awaits the agent, and the request's run
    // recorded how the agent's turn ended.
    expect(requests().get(subject)).toMatchObject({
      requestId: prompt.requestId,
      status: "proposed",
      prompt: null,
    });
    expect(
      await scenario.backoffice.workflowRun(FIRM, FIRM_AGENT, workflowInstanceId(prompt.requestId)),
    ).toEqual({
      status: "complete",
      output: { turn: "turn.completed", reason: null },
      error: null,
    });
    // Having answered, the agent no longer reads the document's file.
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    // Uploading again does not ask again, nor undo the answer.
    await upload(ada, invoice, id);
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toHaveLength(1);

    const { books } = await readBooks(ada);
    const document = await readDocument(ada, id);
    expect(document.proposal).toEqual({
      status: "proposed",
      booking: {
        journalId: find(books.journals, "PUR").id,
        postingDate: `${YEAR}-03-02`,
        documentDate: INVOICE.invoiceDate,
        reference: INVOICE.number,
        description: `${INVOICE.supplier.name}, invoice ${INVOICE.number}`,
        lines: [
          expect.objectContaining({ accountId: find(books.accounts, "4000").id, side: "debit" }),
          expect.objectContaining({ accountId: find(books.accounts, "1090").id, side: "credit" }),
        ],
      },
      note: "A purchase of engine parts, paid from the bank as earlier ones were.",
      by: "the bookkeeping agent",
      at: expect.any(String),
    });
    expect(await readProgress(ada, id)).toBeNull();
    // The new-entry form starts from the proposal, and Ada books it as proposed.
    const form = await ada.navigate(`${BOOKS}/entries/new?document=${id}`);
    expect(form.loaderData["books/new-entry"]).toMatchObject({
      document: { proposal: { status: "proposed" } },
    });
    assert(document.proposal?.status === "proposed");
    const { booking: entry } = document.proposal;
    const booked = await book(ada, id, {
      journalId: entry.journalId,
      postingDate: entry.postingDate,
      documentDate: entry.documentDate,
      reference: entry.reference ?? "",
      description: entry.description,
      ...Object.fromEntries(
        entry.lines.flatMap((line, row) => [
          [`lines.${row}.accountId`, line.accountId],
          [`lines.${row}.description`, line.description],
          [`lines.${row}.${line.side}`, line.amount],
          [`lines.${row}.currency`, line.currency],
          [`lines.${row}.partyAccountId`, line.partyAccountId ?? ""],
        ]),
      ),
    });
    expect(booked.path).toBe(`${BOOKS}/documents/${id}`);
    expect(await readDocument(ada, id)).toMatchObject({
      state: { status: "booked" },
      source: { documentDate: INVOICE.invoiceDate, entries: [{ entryNumber: 1 }] },
    });
    // A booked document takes no more proposals, even one answering no request.
    const adaAgent = scenario.agent(
      { email: "ada@example.test" },
      { organization: CLIENT, project: ADMINISTRATION },
    );
    expect(
      await adaAgent.call("documents.propose", proposal(id, null, INVOICE_TOTAL, INVOICE_TOTAL)),
    ).toEqual({
      status: 422,
      body: { message: "This document is booked. Reverse its entry first." },
    });
  });
});

test("the agent's answer counts only while the document awaits the request it answers", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const id = await uploaded(ada, invoiceFixture);
    const [first] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    // Asked again, e.g. when the page could not tell where the first request stood, two subagents
    // read the document. Each prompt names its request.
    await ada.submit(`${BOOKS}/documents/${id}`, { intent: "ask" });
    const second = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT).at(-1)!;
    expect(first.content).toContain(first.requestId);
    expect(second.content).toContain(second.requestId);
    const agent = await firmAgent(scenario, ada);
    const notAwaited = {
      status: 422,
      body: {
        message: "This request no longer awaits an answer: it was answered, or asked again, since.",
      },
    };

    // The first request was asked again, so its answer is not used.
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, first.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      ),
    ).toEqual(notAwaited);
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, second.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      ),
    ).toEqual({ status: 200, body: { document: id, proposal: "proposed" } });
    // Answering stopped sharing the file, so a subagent still reading it can no longer, and may
    // decline: neither request awaits an answer now, and the agent answers no request but its own.
    const late = { document: id, reason: "I cannot read the file." };
    expect(await agent.call("documents.decline", { ...late, request: first.requestId })).toEqual(
      notAwaited,
    );
    expect(await agent.call("documents.decline", { ...late, request: second.requestId })).toEqual(
      notAwaited,
    );
    expect(await agent.call("documents.decline", { ...late, request: null })).toEqual({
      status: 422,
      body: {
        message: "Give the ID of the request you answer as `request`: the request names it.",
      },
    });
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "proposed", by: "the bookkeeping agent" },
    });

    // A person answers whether asked or not, replacing the agent's answer. Its file is shared with
    // no one now, so answering asks Backoffice nothing about its shares.
    const asked = scenario.backoffice.operationCount("shares.list");
    const adaAgent = scenario.agent(
      { email: "ada@example.test" },
      { organization: CLIENT, project: ADMINISTRATION },
    );
    expect(
      await adaAgent.call("documents.decline", {
        document: id,
        request: null,
        reason: "A duplicate of invoice 6.",
      }),
    ).toEqual({ status: 200, body: { document: id, proposal: "declined" } });
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "declined", by: "Ada Lovelace via Backoffice" },
    });
    expect(scenario.backoffice.operationCount("shares.list")).toBe(asked);
  });
});

test("once no firm manages the client, its documents reach no firm's agent", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, clientPath } = await openBooks(scenario);
    const invitation = await scenario.invite(ada, clientPath, "charles@example.test", "member");
    const { browser: charles } = await scenario.acceptInvitation(
      "charles@example.test",
      "Charles Babbage",
      { path: invitation },
    );
    const agent = await firmAgent(scenario, ada);
    expect(await agent.call("books.describe", {})).toMatchObject({ status: 200 });

    // A Backoffice administrator ends the firm's management. Bookkeeping learns of it once Backoffice
    // next confirms one of the client's people, here when Charles uploads a document, which his
    // own people keep, with no agent to ask.
    scenario.backoffice.admin.setManager(CLIENT, null);
    scenario.advanceTime(61_000);
    const id = await uploaded(charles, pdf("Babbage Instruments, invoice 13"));
    expect(await readDocument(charles, id)).toMatchObject({ proposal: null });
    expect(await charles.submit(`${BOOKS}/documents/${id}`, { intent: "ask" })).toMatchObject({
      actionData: {
        intent: "ask",
        error: "No firm keeps these books, so there is no bookkeeping agent to ask.",
      },
    });
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await agent.call("books.describe", {})).toEqual({
      status: 403,
      body: {
        message: `The firm keeps the books of no administration ${agent.administration.id}.`,
      },
    });

    // Once the firm manages it again, Bookkeeping learns of it as well when Charles's agent tries
    // to change the books.
    scenario.backoffice.admin.setManager(CLIENT, FIRM);
    scenario.advanceTime(61_000);
    const charlesAgent = scenario.agent(
      { email: "charles@example.test" },
      { organization: CLIENT, project: ADMINISTRATION },
    );
    expect(await charlesAgent.call("entries.post", {})).toMatchObject({ status: 400 });
    expect(await agent.call("books.describe", {})).toMatchObject({ status: 200 });
  });
});

test("a document's page revokes the shares answering could not, then asks Backoffice nothing", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const id = await uploaded(ada, invoiceFixture);
    expect(await readDocument(ada, id)).toMatchObject({ shared: true });
    const [prompt] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    const agent = await firmAgent(scenario, ada);

    // Backoffice is not reached when the answer revokes the document's shares.
    scenario.backoffice.failNextRequest("shares.list");
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, prompt.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      ),
    ).toEqual({ status: 200, body: { document: id, proposal: "proposed" } });
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);

    // The page showing the answer revokes them, and records that the file is shared no more, so
    // showing it again asks Backoffice nothing.
    await readDocument(ada, id);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    const asked = scenario.backoffice.operationCount("shares.list");
    expect(await readDocument(ada, id)).toMatchObject({ shared: false });
    await listDocuments(ada);
    expect(scenario.backoffice.operationCount("shares.list")).toBe(asked);
  });
});

test("a share made but not accepted for a request answered meanwhile is revoked", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const adaAgent = scenario.agent(
      { email: "ada@example.test" },
      { organization: CLIENT, project: ADMINISTRATION },
    );
    const id = await uploadFormId(ada);
    // Ada's own agent answers while Bookkeeping shares the file, and the firm's project cannot be
    // reached to accept the share.
    scenario.backoffice.beforeNextAnswer("shares.create", async () => {
      expect(
        await adaAgent.call("documents.decline", {
          document: id,
          request: null,
          reason: "A duplicate of invoice 6.",
        }),
      ).toEqual({ status: 200, body: { document: id, proposal: "declined" } });
    });
    scenario.backoffice.failNextRequest("shares.accept");
    await upload(ada, invoiceFixture, id);

    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "declined" },
      shared: false,
    });
  });
});

test("revoking after an answer shares the file again for a newer request", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const id = await uploaded(ada, invoiceFixture);
    const [prompt] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    const agent = await firmAgent(scenario, ada);
    // Ada asks again while the answer's shares are being revoked, so her request reuses the share
    // being revoked.
    scenario.backoffice.beforeNextAnswer("shares.revoke", async () => {
      await ada.submit(`${BOOKS}/documents/${id}`, { intent: "ask" });
    });
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, prompt.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      ),
    ).toEqual({ status: 200, body: { document: id, proposal: "proposed" } });
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "requested" },
      shared: true,
    });
    // The revocation saw her request awaiting an answer and shared the file again.
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toHaveLength(1);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([
      { name: expect.stringMatching(/^document-/u), prefix: expect.stringContaining(id) },
    ]);
  });
});

test("a share made for a request answered meanwhile is revoked again", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const id = await uploaded(ada, invoiceFixture);
    const [first] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    const agent = await firmAgent(scenario, ada);
    // Ada asks again while the first answer's shares are being revoked, and the agent answers her
    // request while the revocation shares the file again for it.
    scenario.backoffice.beforeNextAnswer("shares.revoke", async () => {
      await ada.submit(`${BOOKS}/documents/${id}`, { intent: "ask" });
      const second = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT).at(-1)!;
      scenario.backoffice.beforeNextAnswer("shares.create", async () => {
        expect(
          await agent.call("documents.decline", {
            document: id,
            request: second.requestId,
            reason: "This is a price list.",
          }),
        ).toEqual({ status: 200, body: { document: id, proposal: "declined" } });
      });
    });
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, first.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      ),
    ).toEqual({ status: 200, body: { document: id, proposal: "proposed" } });

    // The share made for the answered request does not outlive it.
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "declined" },
      shared: false,
    });
  });
});

test("a request answered by a person while it is shared is neither left shared nor sent", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const adaAgent = scenario.agent(
      { email: "ada@example.test" },
      { organization: CLIENT, project: ADMINISTRATION },
    );
    const id = await uploadFormId(ada);
    // Ada's own agent answers while Bookkeeping shares the file for the upload's request.
    scenario.backoffice.beforeNextAnswer("shares.create", async () => {
      expect(
        await adaAgent.call("documents.decline", {
          document: id,
          request: null,
          reason: "A duplicate of invoice 6.",
        }),
      ).toEqual({ status: 200, body: { document: id, proposal: "declined" } });
    });
    await upload(ada, invoiceFixture, id);

    // Her answer's revocation came before the share and recorded the file unshared; the share then
    // recorded it shared again, so it is revoked, and the agent is not asked.
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "declined", by: "Ada Lovelace via Backoffice" },
      shared: false,
    });
  });
});

/** Charles joins Analytical Engines as its own member, invited by Ada from the firm. */
async function inviteCharles(scenario: BookkeepingScenario, ada: ScenarioBrowser) {
  const path = await scenario.invite(
    ada,
    "/w/analytical-engines",
    "charles@example.test",
    "member",
  );
  const { browser } = await scenario.acceptInvitation("charles@example.test", "Charles Babbage", {
    path,
  });
  return browser;
}

const WITHDRAWN = { status: "withdrawn", reason: "The firm asked no longer keeps these books." };

test("ending a client's management withdraws what its firm's agent was asked, and its shares", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    const charles = await inviteCharles(scenario, ada);
    const agent = await firmAgent(scenario, ada);
    // The agent answered about one document, and is asked about another.
    const answered = await uploaded(ada, pdf("Babbage Instruments, invoice 14"));
    const [first] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    await agent.call("documents.decline", {
      document: answered,
      request: first.requestId,
      reason: "This is a price list.",
    });
    const id = await uploaded(ada, invoiceFixture);
    const prompt = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT).at(-1)!;
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);

    // Once Backoffice confirms Charles after the firm's management ended, the firm's agent reads
    // the document no more, and the page says why it will not answer.
    scenario.backoffice.admin.setManager(CLIENT, null);
    scenario.advanceTime(61_000);
    expect(await readDocument(charles, id)).toMatchObject({ proposal: WITHDRAWN, shared: false });
    expect(await readDocument(charles, answered)).toMatchObject({
      proposal: { status: "declined", reason: "This is a price list." },
    });
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(
      await agent.call(
        "documents.propose",
        proposal(id, prompt.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      ),
    ).toMatchObject({ status: 403 });
    expect(await charles.submit(`${BOOKS}/documents/${id}`, { intent: "ask" })).toMatchObject({
      actionData: {
        intent: "ask",
        error: "No firm keeps these books, so there is no bookkeeping agent to ask.",
      },
    });
  });
});

test("a firm's dashboard withdraws what it asked about a client it no longer manages", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, firmPath } = await openBooks(scenario);
    const charles = await inviteCharles(scenario, ada);
    const ids = [
      await uploaded(ada, pdf("Babbage Instruments, invoice 15")),
      await uploaded(ada, pdf("Babbage Instruments, invoice 16")),
    ];
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(2);

    // The firm's dashboard learns that the firm no longer manages the client before anyone of the
    // client's does. It revokes the documents' shares, but cannot reach Backoffice for one of them.
    scenario.backoffice.admin.setManager(CLIENT, null);
    scenario.backoffice.failNextRequest("shares.list");
    expect(await ada.navigate(firmPath)).toMatchObject({
      loaderData: { "firms/dashboard": { clients: [] } },
    });
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);

    // Their requests are withdrawn, so the documents' pages revoke what is left.
    for (const id of ids) {
      await readDocument(charles, id);
    }
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    for (const id of ids) {
      expect(await readDocument(charles, id)).toMatchObject({ proposal: WITHDRAWN, shared: false });
    }
  });
});

test("ending management revokes an answered document's shares that answering could not", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, firmPath } = await openBooks(scenario);
    const id = await uploaded(ada, invoiceFixture);
    const [prompt] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    const agent = await firmAgent(scenario, ada);
    scenario.backoffice.failNextRequest("shares.list");
    expect(
      await agent.call("documents.decline", {
        document: id,
        request: prompt.requestId,
        reason: "This is a price list.",
      }),
    ).toEqual({ status: 200, body: { document: id, proposal: "declined" } });
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);

    // Nobody opens the document's page, but the firm's dashboard learns that management ended.
    scenario.backoffice.admin.setManager(CLIENT, null);
    await ada.navigate(firmPath);
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
  });
});

test("an answer from before the firm's management ended does not give the firm the books again", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, firmPath } = await openBooks(scenario);
    const charles = await inviteCharles(scenario, ada);
    const agent = await firmAgent(scenario, ada);
    scenario.advanceTime(61_000);
    // Backoffice confirms Charles while the firm manages the client, but its answer arrives only
    // after management ended and the firm's dashboard recorded that.
    scenario.backoffice.beforeNextDelivery("org.get", async () => {
      scenario.backoffice.admin.setManager(CLIENT, null);
      await ada.navigate(firmPath);
      expect(await agent.call("books.describe", {})).toMatchObject({ status: 403 });
    });
    expect(await charles.navigate(BOOKS)).toMatchObject({ status: 200 });
    expect(await agent.call("books.describe", {})).toMatchObject({ status: 403 });
  });
});

test("an upload under way when the firm's management ends is not shared with the firm", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, firmPath } = await openBooks(scenario);
    const charles = await inviteCharles(scenario, ada);
    // Management ends, and the firm's dashboard records it, while Charles's file is being written.
    scenario.backoffice.beforeNextAnswer("blobs.completeUpload", async () => {
      scenario.backoffice.admin.setManager(CLIENT, null);
      await ada.navigate(firmPath);
    });
    const id = await uploaded(charles, invoiceFixture);
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await readDocument(charles, id)).toMatchObject({ proposal: null });
  });
});

test("a withdrawal that failed is retried, though the client has no member of its own to visit", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, firmPath } = await openBooks(scenario);
    const { administration } = await readBooks(ada);
    const id = await uploaded(ada, invoiceFixture);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);

    // The firm's dashboard learns that management ended while the books cannot be reached to
    // withdraw what the firm was asked. The dashboard no longer lists the client, so visiting it
    // again cannot help, and the client has no member of its own.
    scenario.backoffice.admin.setManager(CLIENT, null);
    const recover = scenario.failCalls("BOOKS", "withdrawRequests");
    expect(await ada.navigate(firmPath)).toMatchObject({
      status: 200,
      loaderData: { "firms/dashboard": { clients: [] } },
    });
    await ada.navigate(firmPath);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);

    // Once the books can be reached, the Directory tries again a minute later.
    recover();
    scenario.advanceTime(60_000);
    await scenario.runDueAlarms();
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(await scenario.env.BOOKS.getByName(administration.id).getDocument(id)).toMatchObject({
      proposal: WITHDRAWN,
      shared: false,
    });
  });
});

test("moving a client to another firm withdraws only what the former firm was asked", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { grace, ada } = await openBooks(scenario);
    const charles = await inviteCharles(scenario, ada);
    const { administration } = await readBooks(ada);
    // Grace creates a second firm, whose owner opens it, which sets up its agent.
    const secondPath = await scenario.createFirm(grace, "Babbage & Sons", "byron@example.test");
    const second = secondPath.split("/")[2];
    const { browser: byron } = await scenario.acceptInvitation("byron@example.test", "Ada Byron");
    await byron.navigate(secondPath);
    const asked = await uploaded(ada, pdf("Babbage Instruments, invoice 17"));

    // The client moves to the second firm while the books cannot be reached to withdraw the first
    // firm's requests. Charles's visit records the move, and his upload asks the second firm.
    scenario.backoffice.admin.setManager(CLIENT, second);
    const recover = scenario.failCalls("BOOKS", "withdrawRequests");
    scenario.advanceTime(61_000);
    const id = await uploaded(charles, invoiceFixture);
    const [prompt] = scenario.backoffice.subagentPrompts(second, FIRM_AGENT);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toHaveLength(1);
    expect(scenario.backoffice.mountedShares(second, FIRM_AGENT)).toHaveLength(1);

    // Once the books can be reached, retrying withdraws the first firm's request, and leaves the
    // second firm's to answer.
    recover();
    scenario.advanceTime(60_000);
    await scenario.runDueAlarms();
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.mountedShares(second, FIRM_AGENT)).toHaveLength(1);
    expect(await readDocument(charles, asked)).toMatchObject({ proposal: WITHDRAWN });
    expect(await readDocument(charles, id)).toMatchObject({
      proposal: { status: "requested", requestId: prompt.requestId },
    });
    const secondAgent = scenario.agent("installation", {
      organization: second,
      project: FIRM_AGENT,
    });
    expect(
      await secondAgent.call("documents.propose", {
        administration: administration.id,
        ...proposal(id, prompt.requestId, INVOICE_TOTAL, INVOICE_TOTAL),
      }),
    ).toMatchObject({ status: 200 });
  });
});

test("a request read under the former firm is not sent once its requests were withdrawn", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, firmPath } = await openBooks(scenario);
    const charles = await inviteCharles(scenario, ada);
    // Charles's upload read the firm, then management ends, and the firm's dashboard withdraws its
    // requests, before his request is recorded.
    scenario.beforeNextCall("BOOKS", "requestDocumentProposal", async () => {
      scenario.backoffice.admin.setManager(CLIENT, null);
      await ada.navigate(firmPath);
    });
    const id = await uploaded(charles, invoiceFixture);
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toEqual([]);
    expect(await readDocument(charles, id)).toMatchObject({ proposal: null });
  });
});

test("the same document ID in two administrations reaches the firm's agent as two documents", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada, clientPath } = await openBooks(scenario);
    const other = await scenario.openAdministration(ada, clientPath, "Difference Engines");
    // The page chooses a document's ID, which is unique only in its administration.
    const id = await uploadFormId(ada);
    const first = pdf("Babbage Instruments, invoice 11");
    const second = pdf("Babbage Instruments, invoice 12");
    await upload(ada, first, id);
    await ada.upload(`${other}/documents`, { intent: "upload", documentId: id }, second);

    const administrationOf = async (books: string) =>
      (
        (await ada.navigate(`${books}/settings`)).loaderData["books/layout"] as {
          administration: { id: string };
        }
      ).administration.id;
    const expected = [
      {
        administration: await administrationOf(BOOKS),
        prefix: filePrefix(await readDocument(ada, id)),
      },
      {
        administration: await administrationOf(other),
        prefix: filePrefix(await readDocument(ada, id, other)),
      },
    ];
    // Each prompt names its administration and the share of that administration's file.
    const mounts = scenario.backoffice.mountedShares(FIRM, FIRM_AGENT);
    expect(
      scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT).map((prompt) => ({
        administration: expected.find(({ administration }) =>
          prompt.content.includes(administration),
        )?.administration,
        prefix: mounts.find(({ name }) => prompt.content.includes(`/shared/${name}/`))?.prefix,
      })),
    ).toEqual(expected);
  });
});

test("once the firm's agent's package is gone, the next upload installs it again", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    // The firm's owners uninstall Bookkeeping, remove its package, and install Bookkeeping again.
    scenario.backoffice.admin.uninstall(FIRM);
    scenario.backoffice.admin.uninstallPackage(
      FIRM,
      FIRM_AGENT,
      "app:bookkeeping#bookkeeper-agent",
    );
    scenario.backoffice.admin.reinstall(FIRM);
    expect(scenario.backoffice.agents(FIRM, FIRM_AGENT)).toEqual([]);

    // Telling the firm of the upload's request finds the agent gone, and installs it again.
    const id = await uploaded(ada, pdf("Babbage Instruments, invoice 10"));
    expect(scenario.backoffice.installedPackages(FIRM, FIRM_AGENT)).toEqual([
      { listingId: "app:bookkeeping#bookkeeper-agent", version: AGENT_PACKAGES.bookkeeper.version },
    ]);
    expect(await readProgress(ada, id)).toEqual({ status: "sending" });
    // The books tell the firm again shortly after, once its package routes the request.
    scenario.advanceTime(60_000);
    await scenario.runDueAlarms();
    const [prompt, ...more] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    expect(more).toEqual([]);
    expect(prompt.requestId).toContain(id);
  });
});

test("a request made while the firm's agent is upgraded waits for the upgrade", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    // Backoffice is slow to run the firm's upgrade, so the version before it still routes events.
    const bookkeeper = AGENT_PACKAGES.bookkeeper;
    scenario.backoffice.holdInstalls();
    scenario.deploy({ bookkeeper: { ...bookkeeper, version: "9.0.0" } });
    await scenario.runDueAlarms();

    const id = await uploaded(ada, pdf("Babbage Instruments, invoice 11"));
    scenario.advanceTime(60_000);
    await scenario.runDueAlarms();
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await readProgress(ada, id)).toEqual({ status: "sending" });

    // Once the upgrade is installed, the books tell the firm.
    scenario.backoffice.finishInstalls();
    scenario.advanceTime(60_000);
    await scenario.runDueAlarms();
    const [prompt, ...more] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    expect(more).toEqual([]);
    expect(prompt.requestId).toContain(id);
  });
});

test("a request the agent never received, or failed, is asked again from the document's page", async () => {
  await runBookkeepingScenario(async (scenario) => {
    const { ada } = await openBooks(scenario);
    // Telling the firm of the request fails, so the books try again shortly after.
    scenario.backoffice.failNextRequest("events.fire");
    const retried = await uploaded(ada, pdf("Babbage Instruments, invoice 9"));
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await readProgress(ada, retried)).toEqual({ status: "sending" });
    // The books know without Backoffice that they have not told the firm yet, so the page says so
    // while Backoffice cannot be reached too.
    scenario.backoffice.setReachable(false);
    expect(await readProgress(ada, retried)).toEqual({ status: "sending" });
    scenario.backoffice.setReachable(true);
    scenario.advanceTime(60_000);
    await scenario.runDueAlarms();
    const [delivered] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    expect(delivered.requestId).toContain(retried);
    // How far the agent got, only Backoffice can say. Her visit confirms she may see the books,
    // which Bookkeeping trusts for a minute without Backoffice.
    expect(await readProgress(ada, retried)).toMatchObject({ status: "queued" });
    scenario.backoffice.setReachable(false);
    expect(await readProgress(ada, retried)).toEqual({
      status: "unknown",
      message: "Backoffice could not be reached.",
    });
    scenario.backoffice.setReachable(true);
    const agent = await firmAgent(scenario, ada);
    expect(
      await agent.call("documents.decline", {
        document: retried,
        request: delivered.requestId,
        reason: "A duplicate.",
      }),
    ).toMatchObject({ status: 200 });

    // While the firm cannot be told, the books keep trying, until they give up; the page says so.
    const restore = scenario.backoffice.failRequests("events.fire");
    const id = await uploaded(ada, pdf("Babbage Instruments, invoice 10"));
    for (let attempt = 0; attempt < 12; attempt += 1) {
      scenario.advanceTime(15 * 60_000);
      // oxlint-disable-next-line no-await-in-loop
      await scenario.runDueAlarms();
    }
    restore();
    const { proposal: lost } = await readDocument(ada, id);
    assert(lost?.status === "requested");
    expect(await readProgress(ada, id)).toEqual({
      status: "undelivered",
      reason: "Backoffice could not be reached.",
    });
    // While Backoffice cannot be reached, the page still says the request never reached the firm.
    scenario.backoffice.setReachable(false);
    expect(await readProgress(ada, id)).toEqual({
      status: "undelivered",
      reason: "Backoffice could not be reached.",
    });
    expect(await ada.submit(`${BOOKS}/documents/${id}`, { intent: "ask" })).toMatchObject({
      actionData: {
        intent: "ask",
        error:
          "Backoffice did not share the document with the agent: Backoffice could not be reached.",
      },
    });
    scenario.backoffice.setReachable(true);

    const ask = { intent: "ask" };
    expect(await ada.submit(`${BOOKS}/documents/${id}`, ask)).toMatchObject({
      actionData: { intent: "ask", error: null },
    });
    const [, first, ...more] = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT);
    expect(more).toEqual([]);
    expect(first.requestId).not.toBe(lost.requestId);
    scenario.backoffice.settlePrompt(first.requestId, {
      status: "failed",
      reason: "The model is unavailable.",
    });
    expect(await readProgress(ada, id)).toEqual({
      requestId: first.requestId,
      status: "failed",
      reason: "The model is unavailable.",
      steps: [],
    });
    expect(
      await scenario.backoffice.workflowRun(FIRM, FIRM_AGENT, workflowInstanceId(first.requestId)),
    ).toEqual({
      status: "complete",
      output: { turn: "turn.failed", reason: "The model is unavailable." },
      error: null,
    });

    await ada.submit(`${BOOKS}/documents/${id}`, ask);
    const second = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT).at(-1)!;
    expect(second.requestId).not.toBe(first.requestId);
    // Asking again shares the document once.
    expect(scenario.backoffice.standingShares(CLIENT, ADMINISTRATION)).toHaveLength(1);
    const [mount, ...otherMounts] = scenario.backoffice.mountedShares(FIRM, FIRM_AGENT);
    expect(otherMounts).toEqual([]);
    expect(
      await agent.call("documents.decline", {
        document: id,
        request: second.requestId,
        reason: "This is a price list.",
      }),
    ).toEqual({ status: 200, body: { document: id, proposal: "declined" } });
    // Having answered, the agent no longer reads the document's file.
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    expect(await readDocument(ada, id)).toMatchObject({
      proposal: { status: "declined", reason: "This is a price list." },
    });
    // Asking after the answer shares the file again, under the name the revoked share held.
    await ada.submit(`${BOOKS}/documents/${id}`, ask);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([
      { name: mount!.name, prefix: expect.stringMatching(`^documents/${id}/`) },
    ]);

    // Dismissing a document withdraws the request it awaits, of which the firm is told, so it is
    // not proposed for, nor asked about, and its file is no longer shared once its page shows it
    // dismissed.
    await ada.submit(`${BOOKS}/documents/${id}`, { intent: "dismiss", resultIntent: "dismiss" });
    await readDocument(ada, id);
    expect(scenario.backoffice.mountedShares(FIRM, FIRM_AGENT)).toEqual([]);
    const last = scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT).at(-1)!;
    const subject = `document:${agent.administration.id}:${id}`;
    expect(
      scenario.backoffice.eventStates(FIRM, FIRM_AGENT, "proposal.changed").get(subject),
    ).toEqual({
      subject,
      requestId: last.requestId,
      status: "withdrawn",
      prompt: null,
      // The end of a request names what it was about, as its start did.
      title: "invoice.pdf",
      client: ADMINISTRATION,
      administration: ADMINISTRATION,
    });
    expect(
      await agent.call("documents.propose", proposal(id, last.requestId, "1.00", "1.00")),
    ).toEqual({
      status: 422,
      body: {
        message: "This request no longer awaits an answer: it was answered, or asked again, since.",
      },
    });
    expect(await ada.submit(`${BOOKS}/documents/${id}`, ask)).toMatchObject({
      actionData: { intent: "ask", error: "This document was dismissed." },
    });
    expect(scenario.backoffice.subagentPrompts(FIRM, FIRM_AGENT)).toHaveLength(4);
  });
});
