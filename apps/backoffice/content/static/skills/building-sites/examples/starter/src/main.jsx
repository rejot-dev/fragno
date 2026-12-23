import { Button } from "@leyway/design-system/controls/button";
import { StackedBarChart } from "@leyway/design-system/data/stacked-bar-chart";
import { BackofficeStatusDot } from "@leyway/design-system/feedback/status-dot";
import { Icon } from "@leyway/design-system/icon";
import { PageHeading } from "@leyway/design-system/layout/page-heading";
import {
  SurfaceFacts,
  SurfacePagination,
  SurfacePanelBody,
  SurfaceSection,
  SurfaceTable,
  SurfaceTableRow,
} from "@leyway/design-system/layout/surface-panel";
import { useState } from "react";
import { createRoot } from "react-dom/client";

// Fixed data keeps the starter self-contained; a site reads its own from a worker.js route.
const ORDERS = [
  { id: "1042", customer: "Northwind", total: "€ 1,280.00", status: "Shipped", tone: "live" },
  { id: "1041", customer: "Contoso", total: "€ 312.50", status: "Waiting", tone: "waiting" },
  { id: "1040", customer: "Fabrikam", total: "€ 96.00", status: "Shipped", tone: "live" },
];
const COLUMNS = [
  { label: "Order", align: "start" },
  { label: "Customer", align: "start" },
  { label: "Status", align: "start" },
  { label: "Total", align: "end" },
];
const SERIES = [
  { id: "shipped", label: "Shipped" },
  { id: "waiting", label: "Waiting" },
];
const SHIPPED = [6, 9, 7, 12, 10, 3, 2, 8, 11, 9, 14, 12, 4, 3];
const WAITING = [2, 1, 3, 2, 4, 1, 0, 2, 3, 1, 2, 5, 1, 0];
const DAYS = SHIPPED.map((shipped, day) => ({
  id: String(day),
  label: new Date(Date.UTC(2026, 11, day + 1)).toLocaleDateString("en", {
    day: "numeric",
    month: "short",
  }),
  values: { shipped, waiting: WAITING[day] },
}));

function App() {
  // A site would read the page's orders from a worker.js route, such as api/orders?page=2.
  const [page, setPage] = useState(1);
  return (
    <main className="mx-auto w-full max-w-[72rem] px-page py-section">
      <PageHeading
        eyebrow="Shop"
        title="Orders"
        meta="The last two weeks"
        actions={
          <div className="flex gap-gutter">
            <Button variant="secondary">
              <Icon name="download" className="size-4" />
              Export
            </Button>
            <Button variant="accent">
              <Icon name="plus" className="size-4" />
              New order
            </Button>
          </div>
        }
      />
      <div className="mt-heading grid gap-cards">
        <SurfaceSection title="Orders per day" meta="1 – 14 Dec" actions={null}>
          <SurfaceFacts
            items={[
              { key: "orders", label: "Orders", value: "137" },
              { key: "shipped", label: "Shipped", value: "110" },
              { key: "waiting", label: "Waiting", value: "27" },
            ]}
          />
          <SurfacePanelBody>
            <StackedBarChart series={SERIES} buckets={DAYS} ariaLabel="Orders per day by status" />
          </SurfacePanelBody>
        </SurfaceSection>
        <SurfaceSection title="Latest orders" meta={null} actions={null}>
          <SurfaceTable columns={COLUMNS}>
            {ORDERS.map((order) => (
              <SurfaceTableRow
                key={order.id}
                columns={COLUMNS}
                cells={[
                  order.id,
                  order.customer,
                  <BackofficeStatusDot tone={order.tone}>{order.status}</BackofficeStatusDot>,
                  order.total,
                ]}
              />
            ))}
          </SurfaceTable>
          <SurfacePagination
            summary={`Showing ${ORDERS.length} of 137 orders`}
            page={page}
            totalPages={46}
            loading={false}
            onPage={setPage}
          />
        </SurfaceSection>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
