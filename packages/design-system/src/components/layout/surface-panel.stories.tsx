import { Button } from "../controls/button";
import { Field } from "../controls/field";
import { Input } from "../controls/input";
import { SearchInput } from "../controls/search-input";
import { ListRow, RowList } from "../data/list-row";
import { BackofficeStatusLight } from "../feedback/status-light";
import { BackofficeSystemState } from "../feedback/system-state";
import {
  SurfaceFacts,
  SurfacePanel,
  SurfacePanelBody,
  SurfacePagination,
  SurfacePanelRows,
  SurfaceSection,
  SurfaceTable,
  SurfaceTableGroupRow,
  SurfaceTableRow,
  SurfaceTableTotalRow,
  type SurfaceTableColumn,
} from "./surface-panel";

export default { title: "Layout/Surface panel" };

const columns: SurfaceTableColumn[] = [
  { label: "Member", align: "start" },
  { label: "Roles", align: "start" },
  { label: "Joined", align: "end" },
];

export function Table() {
  return (
    <div className="max-w-3xl">
      <SurfacePanel
        caption="2 members"
        actions={<SearchInput aria-label="Search members" placeholder="Search" className="w-56" />}
      >
        <SurfaceTable columns={columns}>
          <SurfaceTableRow
            columns={columns}
            cells={[
              <span key="name" className="font-semibold text-[var(--bo-fg)]">
                Ada Lovelace
              </span>,
              "owner",
              "Oct 22, 2026",
            ]}
          />
          <SurfaceTableRow
            columns={columns}
            cells={[
              <span key="name" className="font-semibold text-[var(--bo-fg)]">
                Alan Turing
              </span>,
              "member",
              "Oct 23, 2026",
            ]}
          />
        </SurfaceTable>
        <SurfacePagination
          summary="Showing 1–2 of 24 members"
          page={1}
          totalPages={12}
          loading={false}
          onPage={() => {}}
        />
      </SurfacePanel>
    </div>
  );
}

export function Facts() {
  return (
    <div className="max-w-3xl">
      <SurfacePanel
        caption="Organization"
        actions={<BackofficeStatusLight tone="live">Active</BackofficeStatusLight>}
      >
        <SurfaceFacts
          items={[
            { key: "slug", label: "Slug", value: "acme" },
            { key: "roles", label: "Your roles", value: "owner" },
            { key: "created", label: "Created", value: "Oct 22, 2026" },
          ]}
        />
      </SurfacePanel>
    </div>
  );
}

export function Form() {
  return (
    <div className="max-w-3xl">
      <SurfacePanel caption="Rename organization" actions={null}>
        <SurfacePanelBody>
          <form className="flex max-w-xl flex-col gap-space-100">
            <Field label="Organization name">
              <Input defaultValue="Acme" className="w-full" />
            </Field>
            <Button variant="accent" type="submit" className="self-start">
              Save name
            </Button>
          </form>
        </SurfacePanelBody>
      </SurfacePanel>
    </div>
  );
}

export function Empty() {
  return (
    <div className="max-w-3xl">
      <SurfacePanel caption="0 invitations" actions={null}>
        <BackofficeSystemState
          tone="empty"
          title="No open invitations."
          description="Invite a teammate to share this organization."
          flush
        />
      </SurfacePanel>
    </div>
  );
}

export function Rows() {
  return (
    <div className="max-w-md">
      <SurfacePanel caption="2 runs" actions={null}>
        <SurfacePanelRows>
          <RowList empty="No runs yet.">
            <ListRow
              to="/runs/1"
              leading={null}
              title="reports/weekly.ts"
              detail="schedule · Oct 22, 2026, 9:00 AM"
              trailing={<BackofficeStatusLight tone="live">completed</BackofficeStatusLight>}
              actions={null}
              tag={null}
              expansion={null}
            />
            <ListRow
              to="/runs/2"
              leading={null}
              title="inline"
              detail="agent · Oct 22, 2026, 9:04 AM"
              trailing={<BackofficeStatusLight tone="failed">failed</BackofficeStatusLight>}
              actions={null}
              tag={null}
              expansion={null}
            />
          </RowList>
        </SurfacePanelRows>
      </SurfacePanel>
    </div>
  );
}

const ledgerColumns: SurfaceTableColumn[] = [
  { label: "Account", align: "start" },
  { label: "Debit", align: "end" },
  { label: "Credit", align: "end" },
];

const journalEntries = [
  {
    number: "SAL 1",
    description: "10 Mar 2026 · Invoice 2026-001",
    lines: [
      ["1300 Accounts receivable", "1,210.00", ""],
      ["8000 Revenue", "", "1,000.00"],
      ["1700 VAT payable", "", "210.00"],
    ],
  },
  {
    number: "SAL 2",
    description: "12 Mar 2026 · Invoice 2026-002",
    lines: [
      ["1300 Accounts receivable", "605.00", ""],
      ["8000 Revenue", "", "500.00"],
      ["1700 VAT payable", "", "105.00"],
    ],
  },
  {
    number: "PUR 1",
    description: "14 Mar 2026 · Office supplies",
    lines: [
      ["4000 Office supplies", "250.00", ""],
      ["1600 VAT receivable", "52.50", ""],
      ["2000 Accounts payable", "", "302.50"],
    ],
  },
  {
    number: "BNK 1",
    description: "18 Mar 2026 · Payment of Invoice 2026-001",
    lines: [
      ["1100 Bank", "1,210.00", ""],
      ["1300 Accounts receivable", "", "1,210.00"],
    ],
  },
] as const;

export function Section() {
  return (
    <div className="max-w-3xl">
      <SurfaceSection
        title="Journal"
        meta="March 2026 · 4 entries"
        actions={<Button variant="solid">New entry</Button>}
      >
        <SurfaceTable columns={ledgerColumns}>
          {journalEntries.map((entry) => [
            <SurfaceTableGroupRow key={entry.number} columns={ledgerColumns}>
              <span className="font-semibold">{entry.number}</span> · {entry.description}
            </SurfaceTableGroupRow>,
            ...entry.lines.map((cells) => (
              <SurfaceTableRow
                key={`${entry.number} ${cells[0]}`}
                columns={ledgerColumns}
                cells={cells}
              />
            )),
          ])}
          <SurfaceTableTotalRow columns={ledgerColumns} cells={["Total", "3,327.50", "3,327.50"]} />
        </SurfaceTable>
      </SurfaceSection>
    </div>
  );
}
