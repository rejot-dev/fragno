import { PageHeading } from "@leyway/design-system/layout/page-heading";
import { Panel } from "@leyway/design-system/layout/panel";
import { Link, useSearchParams } from "react-router";

import type { EntityUse, EntityView, StoreView } from "../../src/explore/view.ts";
import { useReport } from "./data.tsx";
import { EndpointLink, LocusName, Table, Tag } from "./parts.tsx";

const COLUMNS = [
  { label: "Entity", align: "start" },
  { label: "Read by", align: "end" },
  { label: "Written by", align: "end" },
] as const;

/**
 * Each store's entities: who reads and writes them, on request or in the background, through which
 * indexes, and whether a replica carries them to a client. Verdicts, like writes clients never
 * receive, are the findings'.
 */
export function StoresPage() {
  const report = useReport();
  const [params] = useSearchParams();
  const selected =
    report.stores.find((store) => store.id === params.get("store")) ?? report.stores[0] ?? null;
  const entity = selected?.entities.find(({ name }) => name === params.get("entity")) ?? null;

  return (
    <div className="gap-space-300 flex flex-col">
      <PageHeading
        eyebrow="Stores"
        title="Who touches which data"
        meta={`${report.stores.length} stores · ${report.stores.reduce((total, store) => total + store.entities.length, 0)} entities`}
        actions={null}
      />
      <div className="gap-space-300 grid lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Stores" className="gap-space-025 flex flex-col">
          {report.stores.map((store) => (
            <Link
              key={store.id}
              to={`?store=${encodeURIComponent(store.id)}`}
              aria-current={store.id === selected?.id ? "page" : undefined}
              className={`gap-space-100 px-space-100 py-space-050 flex items-center justify-between rounded-[4px] border font-mono text-xs ${store.id === selected?.id ? "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] shadow-[var(--bo-selected-shadow)]" : "border-transparent text-[var(--bo-muted)] hover:text-[var(--bo-fg)]"}`}
            >
              <span className="truncate">{store.id}</span>
              <span className="text-[var(--bo-muted-2)] tabular-nums">{store.entities.length}</span>
            </Link>
          ))}
        </nav>
        {selected ? (
          <div className="gap-space-500 flex min-w-0 flex-col">
            <Store store={selected} />
            {entity ? <Entity store={selected} entity={entity} /> : null}
          </div>
        ) : (
          <p className="text-sm text-[var(--bo-muted)]">Choose a store.</p>
        )}
      </div>
    </div>
  );
}

function Store({ store }: { store: StoreView }) {
  return (
    <section className="gap-space-100 flex flex-col">
      <div>
        <h2 className="font-mono text-lg font-semibold">{store.id}</h2>
        <p className="mt-space-050 text-sm text-[var(--bo-muted)]">
          {store.loci.length === 0 ? (
            "No endpoint touches it."
          ) : (
            <>
              In{" "}
              {store.loci.map((locus, index) => (
                <span key={locus}>
                  {index > 0 ? ", " : null}
                  <LocusName id={locus} />
                </span>
              ))}
            </>
          )}
        </p>
      </div>
      <Table
        columns={COLUMNS}
        empty="The store declares no entities."
        rows={store.entities.map((entity) => ({
          key: entity.name,
          cells: [
            <div key="name" className="gap-space-050 flex flex-col">
              <span className="gap-space-100 inline-flex flex-wrap items-center">
                <Link
                  to={`?store=${encodeURIComponent(store.id)}&entity=${encodeURIComponent(entity.name)}`}
                  className="font-mono font-semibold hover:underline"
                >
                  {entity.name}
                </Link>
                {entity.replicated ? (
                  <Tag tone="live" title="A replica carries it to a client.">
                    replicated
                  </Tag>
                ) : null}
              </span>
              {entity.indexes.length > 0 ? (
                <span className="gap-space-050 flex flex-wrap">
                  {entity.indexes.map((index) => (
                    <Tag
                      key={index.name}
                      tone={index.used ? "muted" : index.unique ? "violet" : "waiting"}
                      title={
                        index.used
                          ? "Read through"
                          : index.unique
                            ? "Unique: worth its writes without reads"
                            : "No endpoint reads through it"
                      }
                    >
                      {index.name}
                    </Tag>
                  ))}
                </span>
              ) : null}
            </div>,
            <UseCount key="reads" uses={entity.reads} />,
            <UseCount key="writes" uses={entity.writes} />,
          ],
        }))}
      />
    </section>
  );
}

function UseCount({ uses }: { uses: readonly EntityUse[] }) {
  const background = uses.filter((use) => use.background).length;
  return (
    <span>
      {uses.length - background || ""}
      {background > 0 ? (
        <span className="text-[var(--bo-violet)]" title="In the background">
          {" "}
          +{background} bg
        </span>
      ) : null}
    </span>
  );
}

function Entity({ store, entity }: { store: StoreView; entity: EntityView }) {
  return (
    <div className="gap-space-300 grid lg:grid-cols-2">
      <Uses title={`Reads of ${store.id}.${entity.name}`} uses={entity.reads} />
      <Uses title={`Writes to ${store.id}.${entity.name}`} uses={entity.writes} />
    </div>
  );
}

function Uses({ title, uses }: { title: string; uses: readonly EntityUse[] }) {
  return (
    <Panel title={title} leading={null} footer={null}>
      {uses.length === 0 ? (
        <p className="py-space-150 text-sm text-[var(--bo-muted)]">None.</p>
      ) : (
        <ul className="divide-y divide-[color:var(--bo-border)]">
          {uses.map((use) => (
            <li
              key={`${use.endpoint} ${use.background}`}
              className="gap-space-100 py-space-100 flex items-center justify-between text-sm"
            >
              <EndpointLink id={use.endpoint} />
              {use.background ? (
                <Tag tone="violet" title="In background work the endpoint starts">
                  background
                </Tag>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
