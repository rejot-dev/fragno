import { resolveFragnoInternalUrls } from "@fragno-dev/db/outbox";

import { registeredSchemaName } from "./layout";
import type {
  LofiSqlitePort,
  LofiSqliteRequest,
  LofiSqliteResponse,
  LofiSqliteTabMessage,
  LofiSqliteTabPost,
  LofiSqliteViewRequest,
  LofiSqliteViewResponse,
} from "./protocol";
import { registrationsNamingReplica } from "./rebuild";
import {
  LofiSqliteBackendReplacedError,
  openLofiSqliteReplicaOn,
  type LofiSqliteReplica,
  type LofiSqliteReplicaOptions,
} from "./replica";
import type { LofiSqliteSyncDatabase } from "./sync-connection";
import type { LofiSqliteViewEngine, LofiSqliteViews } from "./views";

export type LofiSqliteHostOptions = {
  replica: LofiSqliteReplicaOptions;
  /** The engines of the views pages ask for, such as `readViewEngine`'s. */
  engines: LofiSqliteViewEngine[];
  /**
   * When the code serving the views was built, in epoch milliseconds. Tabs share a leader only with
   * tabs of their own build: a tab steps aside once it hears of a newer build, and ignores older ones.
   */
  build: number;
  /** Where the page's requests arrive and its views' data goes. */
  port: LofiSqlitePort;
  openDatabase(options: { databaseName: string }): Promise<LofiSqliteSyncDatabase>;
  /** How often the leader tells the other tabs it still runs. */
  heartbeatIntervalMs: number;
  /** How long a tab waits without hearing the leader before it takes the lead. */
  leaderTimeoutMs: number;
};

export type LofiSqliteHost = {
  /** The replica, once this tab first leads. Only the leader opens it. */
  readonly leading: Promise<LofiSqliteReplica>;
  /** Stops answering the page and, if this tab leads, closes the replica and hands over. */
  close(): Promise<void>;
};

type SubscribeRequest = Extract<LofiSqliteViewRequest, { type: "subscribe" }>;

/**
 * How a tab's turn at the leader lock ended: `timed out` if the leader went silent, `unavailable`
 * if the tab could not open the replica but may later, and `failed` if it never will.
 */
type Turn = "ended" | "unavailable" | "failed" | "timed out";

/** The leader's side: one replica, and one instance of each engine for the views of every tab. */
type Leader = {
  replica: LofiSqliteReplica;
  handle(tab: string, request: LofiSqliteViewRequest): void;
  receive(message: LofiSqliteTabMessage): void;
  close(): Promise<void>;
};

/**
 * Serves the page on the other end of `port` the live views it asks for, of the kinds `engines`
 * maintain. One tab at a time, elected with a Web Lock, opens the replica and
 * maintains every tab's views as outbox entries arrive. The other tabs relay their page's requests
 * to it over a BroadcastChannel and open no database. When the leader closes, the next tab opens
 * the replica and every tab sends its views again.
 *
 * The leader sends heartbeats. A tab that waits for the lock and hears nothing for
 * `leaderTimeoutMs` steals it, and the deposed leader closes its replica once it runs again. A frozen
 * leader keeps the database's OPFS access handles, so its successor opens the replica only when it
 * resumes or is discarded.
 *
 * Tabs of different builds run different views over the same database, and a page reads only what
 * its own build's views return. So a tab that hears of a newer build steps aside: it hands over the
 * lead, answers no more views, and tells the page it was superseded. Tabs ignore messages of older
 * builds, and steal the lead from an older leader that does not step aside.
 */
const DATABASE_HELD_MESSAGE =
  "This site is open in another tab or a paused page, which keeps this page from loading its data. Close the site's other tabs, or restart the browser.";

export function serveLofiSqlite(options: LofiSqliteHostOptions): LofiSqliteHost {
  const engines = new Map(options.engines.map((engine) => [engine.kind, engine] as const));
  if (engines.size !== options.engines.length) {
    throw new Error("Two view engines maintain views of the same kind.");
  }
  const group = tabGroupName(options.replica);
  const tab = crypto.randomUUID();
  const lifetime = new AbortController();
  const channel = new BroadcastChannel(group);
  const ownChannel = new BroadcastChannel(tabChannelName(group, tab));
  const postToPage = (response: LofiSqliteResponse) => {
    options.port.postMessage(response);
  };
  const tell = (message: LofiSqliteTabMessage) => {
    channel.postMessage({ build: options.build, message } satisfies LofiSqliteTabPost);
  };

  // The page's live views, which every new leader is sent.
  const views = new Map<number, SubscribeRequest>();
  let leader: Leader | null = null;
  // Why this tab, leading, cannot open the database yet; tabs that join meanwhile are told too.
  let databaseHeld: string | null = null;
  // Whether this tab stepped aside for a tab of a newer build.
  let superseded = false;

  options.port.onmessage = (event: MessageEvent<LofiSqliteRequest>) => {
    const request = event.data;
    if (request.type === "close") {
      void host.close().then(() => {
        postToPage({ type: "closed" });
      });
      return;
    }
    if (superseded) {
      return;
    }
    if (request.type === "subscribe") {
      views.set(request.id, request);
    } else {
      views.delete(request.id);
    }
    if (leader) {
      leader.handle(tab, request);
    } else {
      tell({ ...request, tab });
    }
  };
  ownChannel.onmessage = (event: MessageEvent<LofiSqliteViewResponse>) => {
    postToPage(event.data);
  };
  // When the tab last heard the leader, or began waiting for the lock.
  let leaderHeardAt = Date.now();
  // Aborts the tab's wait for the leader lock, which it then steals.
  let waiting: AbortController | null = null;
  const watchdog = setInterval(() => {
    if (waiting && Date.now() - leaderHeardAt > options.leaderTimeoutMs) {
      waiting.abort();
    }
  }, options.heartbeatIntervalMs);

  channel.onmessage = (event: MessageEvent<LofiSqliteTabPost>) => {
    const { build, message } = event.data;
    if (build !== options.build) {
      if (build > options.build) {
        void stepAside();
      }
      // Not even a heartbeat counts: a tab of a newer build takes the lead from an older leader
      // that never steps aside, as from a silent one.
      return;
    }
    if (
      message.type !== "hello" &&
      message.type !== "subscribe" &&
      message.type !== "unsubscribe"
    ) {
      leaderHeardAt = Date.now();
    }
    if (leader) {
      leader.receive(message);
      return;
    }
    switch (message.type) {
      case "status":
      case "failed":
      case "unavailable":
        postToPage(message);
        break;
      case "leader":
        for (const request of views.values()) {
          tell({ ...request, tab });
        }
        break;
      case "hello":
        // A leader still opening answers no hello, so a tab that joins while the database is held
        // would wait without a reason.
        if (databaseHeld !== null) {
          tell({ type: "unavailable", message: databaseHeld });
        }
        break;
      case "heartbeat":
      case "subscribe":
      case "unsubscribe":
        // For the leader.
        break;
    }
  };

  let resolveLeading: (replica: LofiSqliteReplica) => void;
  const leading = new Promise<LofiSqliteReplica>((resolve) => {
    resolveLeading = resolve;
  });
  const serve = async () => {
    // The tab holds its lock while it lives, so a leader that waits for the lock learns when the tab
    // is gone. It holds it before asking for anything.
    await new Promise<void>((held, failed) => {
      navigator.locks
        .request(tabLockName(group, tab), { signal: lifetime.signal }, async () => {
          held();
          await whenAborted(lifetime.signal);
        })
        .catch(failed);
    });
    tell({ type: "hello" });
    let turn: Turn = "ended";
    while (!lifetime.signal.aborted && turn !== "failed") {
      if (turn === "unavailable") {
        // Another tab may take the lead meanwhile.
        await sleep(options.replica.retryDelayMs, lifetime.signal);
      }
      leaderHeardAt = Date.now();
      turn = await takeTurn(turn === "timed out");
    }
  };

  /** Waits for the leader lock, or steals it, and leads while the tab holds it. */
  const takeTurn = async (steal: boolean): Promise<Turn> => {
    const wait = new AbortController();
    const deposed = new AbortController();
    const held: { term: Promise<Turn> | null } = { term: null };
    waiting = steal ? null : wait;
    try {
      await navigator.locks.request(
        leaderLockName(group),
        // A steal is granted at once, so it takes no signal.
        steal ? { steal: true } : { signal: AbortSignal.any([lifetime.signal, wait.signal]) },
        () => {
          waiting = null;
          held.term = lead(AbortSignal.any([lifetime.signal, deposed.signal]));
          return held.term;
        },
      );
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        throw error;
      }
      // Another tab stole the lock, or this tab stopped waiting for it.
      deposed.abort();
    } finally {
      waiting = null;
    }
    if (held.term) {
      return await held.term;
    }
    return wait.signal.aborted && !lifetime.signal.aborted ? "timed out" : "ended";
  };

  const lead = async (term: AbortSignal): Promise<Turn> => {
    // Chrome can grant a request whose signal was already aborted.
    if (term.aborted) {
      return "ended";
    }
    // Beats from the moment the tab holds the lock, so a slow open does not look like a frozen tab.
    const beat = () => {
      if (!term.aborted) {
        tell({ type: "heartbeat" });
      }
    };
    beat();
    const heartbeat = setInterval(beat, options.heartbeatIntervalMs);
    // A frozen tab keeps the database's OPFS access handles, and opening the database waits for
    // them without end, so an open that outlasts a silent leader says why every view still loads.
    // Only the database's own open counts: a slow backend is not a held database. The leader's first
    // status replaces the message once a frozen tab resumes or is discarded.
    const whileOpeningDatabase = async <T>(opening: Promise<T>): Promise<T> => {
      const held = setTimeout(() => {
        if (!term.aborted) {
          databaseHeld = DATABASE_HELD_MESSAGE;
          postToPage({ type: "unavailable", message: DATABASE_HELD_MESSAGE });
          tell({ type: "unavailable", message: DATABASE_HELD_MESSAGE });
        }
      }, options.leaderTimeoutMs);
      try {
        return await opening;
      } finally {
        clearTimeout(held);
        databaseHeld = null;
      }
    };
    try {
      let opened: Leader;
      try {
        opened = await openLeader(options, {
          engines,
          group,
          tab,
          postToPage,
          tell,
          signal: term,
          whileOpeningDatabase,
        });
      } catch (error) {
        // Either way the tab releases the lock, so another tab tries.
        const message = errorMessage(error);
        if (error instanceof LofiSqliteBackendReplacedError) {
          postToPage({ type: "failed", message });
          tell({ type: "failed", message });
          return "failed";
        }
        // A failed request, or a database a frozen tab still holds, may pass.
        options.replica.onError(error);
        postToPage({ type: "unavailable", message });
        tell({ type: "unavailable", message });
        return "unavailable";
      }
      if (!term.aborted) {
        leader = opened;
        resolveLeading(opened.replica);
        for (const request of views.values()) {
          opened.handle(tab, request);
        }
        tell({ type: "leader" });
        await whenAborted(term);
        leader = null;
        // The tab that took the lead may have announced it before this tab learned it lost the lock.
        if (!lifetime.signal.aborted) {
          for (const request of views.values()) {
            tell({ ...request, tab });
          }
        }
      }
      await opened.close();
      return "ended";
    } finally {
      clearInterval(heartbeat);
    }
  };
  const serving = serve().catch((error: unknown) => {
    if (!lifetime.signal.aborted) {
      options.replica.onError(error);
    }
  });

  /** Stops waiting for and holding the lead, closing the replica if this tab leads. */
  const stop = async () => {
    lifetime.abort();
    clearInterval(watchdog);
    // A closing leader's replica can still report its status, which it tells the other tabs.
    await serving;
    channel.close();
    ownChannel.close();
  };
  // The page keeps the views' last data, and still closes the worker as usual.
  const stepAside = async () => {
    if (superseded || lifetime.signal.aborted) {
      return;
    }
    superseded = true;
    await stop();
    postToPage({ type: "superseded" });
  };

  const host: LofiSqliteHost = {
    leading,
    async close() {
      options.port.onmessage = null;
      await stop();
    },
  };
  return host;
}

async function openLeader(
  options: LofiSqliteHostOptions,
  context: {
    engines: ReadonlyMap<string, LofiSqliteViewEngine>;
    group: string;
    tab: string;
    postToPage: (response: LofiSqliteResponse) => void;
    tell: (message: LofiSqliteTabMessage) => void;
    signal: AbortSignal;
    /** Wraps opening the database, which a frozen tab can hold up. */
    whileOpeningDatabase: <T>(opening: Promise<T>) => Promise<T>;
  },
): Promise<Leader> {
  const { replica, withViews } = await openReplicaViews(
    options,
    context.engines,
    context.whileOpeningDatabase,
  );
  /** By tab, the kind of each of the tab's views, by id. */
  const tabViews = new Map<string, Map<number, string>>([[context.tab, new Map()]]);
  const tabChannels = new Map<string, BroadcastChannel>();
  const respond = (tab: string, response: LofiSqliteViewResponse) => {
    if (tab === context.tab) {
      context.postToPage(response);
    } else {
      tabChannels.get(tab)?.postMessage(response);
    }
  };

  const dropTab = (tab: string) => {
    const kinds = tabViews.get(tab)!;
    tabViews.delete(tab);
    tabChannels.get(tab)?.close();
    tabChannels.delete(tab);
    withViews((views) => {
      for (const [id, kind] of kinds) {
        views.get(kind)?.destroy(viewKey(tab, id));
      }
    }).catch(options.replica.onError);
  };
  const watchTab = (tab: string) => {
    if (tabViews.has(tab)) {
      return;
    }
    tabViews.set(tab, new Map());
    tabChannels.set(tab, new BroadcastChannel(tabChannelName(context.group, tab)));
    // Granted once the tab is gone, since it holds the lock while it lives.
    navigator.locks
      .request(tabLockName(context.group, tab), { signal: context.signal }, () => {
        dropTab(tab);
      })
      .catch(() => {
        // The leader closed first.
      });
  };

  const handle = (tab: string, request: LofiSqliteViewRequest) => {
    watchTab(tab);
    const kinds = tabViews.get(tab)!;
    const key = viewKey(tab, request.id);
    if (request.type === "subscribe") {
      kinds.set(request.id, request.kind);
      withViews((views) => {
        const engine = views.get(request.kind);
        if (!engine) {
          throw new Error(`No view engine maintains views of kind "${request.kind}".`);
        }
        engine.materialize(
          key,
          request.query,
          (data) => {
            respond(tab, { type: "data", id: request.id, data });
          },
          (error) => {
            respond(tab, { type: "error", id: request.id, message: errorMessage(error) });
          },
        );
      }).catch((error: unknown) => {
        respond(tab, { type: "error", id: request.id, message: errorMessage(error) });
      });
    } else {
      const kind = kinds.get(request.id);
      kinds.delete(request.id);
      withViews((views) => {
        if (kind !== undefined) {
          views.get(kind)?.destroy(key);
        }
      }).catch(options.replica.onError);
    }
  };

  // Notifications that arrive while a refresh waits for the lock are covered by it, so the tables
  // they changed add up until it runs; null once one did not say which. Each engine has its own, so
  // an engine that fails to refresh gets its tables again with the next batch's, and the others
  // refresh regardless.
  let refreshQueued = false;
  const changed = new Map<string, Set<string> | null>();
  const addChanged = (kind: string, tables: Iterable<string> | null) => {
    const pending = changed.get(kind);
    if (tables === null || pending === null) {
      changed.set(kind, null);
      return;
    }
    const next = pending ?? new Set<string>();
    for (const table of tables) {
      next.add(table);
    }
    changed.set(kind, next);
  };
  const unsubscribe = replica.subscribe(({ tables }) => {
    for (const kind of context.engines.keys()) {
      addChanged(kind, tables);
    }
    if (refreshQueued) {
      return;
    }
    refreshQueued = true;
    withViews((views) => {
      refreshQueued = false;
      for (const [kind, engine] of views) {
        if (!changed.has(kind)) {
          continue;
        }
        const tables = changed.get(kind)!;
        changed.delete(kind);
        try {
          engine.refresh(tables);
        } catch (error) {
          addChanged(kind, tables);
          options.replica.onError(error);
        }
      }
    }).catch(options.replica.onError);
  });
  const reportStatus = () => {
    const status = replica.getStatus();
    context.postToPage({ type: "status", status });
    context.tell({ type: "status", status });
  };
  const unsubscribeStatus = replica.subscribeStatus(reportStatus);
  reportStatus();

  return {
    replica,
    handle,
    receive(message) {
      switch (message.type) {
        case "hello":
          context.tell({ type: "status", status: replica.getStatus() });
          break;
        case "subscribe":
        case "unsubscribe": {
          const { tab, ...request } = message;
          handle(tab, request);
          break;
        }
        case "leader":
        case "heartbeat":
        case "status":
        case "failed":
        case "unavailable":
          // Only a leader, or a tab that tried to lead, sends these.
          break;
      }
    },
    async close() {
      unsubscribe();
      unsubscribeStatus();
      for (const tabChannel of tabChannels.values()) {
        tabChannel.close();
      }
      await replica.close();
    },
  };
}

async function openReplicaViews(
  options: LofiSqliteHostOptions,
  engines: ReadonlyMap<string, LofiSqliteViewEngine>,
  whileOpeningDatabase: <T>(opening: Promise<T>) => Promise<T>,
) {
  let database: LofiSqliteSyncDatabase | undefined;
  const replica = await openLofiSqliteReplicaOn(options.replica, {
    openDatabase: async (open) =>
      (database = await whileOpeningDatabase(options.openDatabase(open))),
  });
  const { connection } = database!;
  const registrations = [...options.replica.schemas, ...options.replica.localSchemas];
  let views: Map<string, LofiSqliteViews> | undefined;
  return {
    replica,
    withViews: (operation: (views: ReadonlyMap<string, LofiSqliteViews>) => void) =>
      replica.read(async (locked) => {
        // A read takes the lock that the engines' synchronous statements need.
        await locked.execute(`SELECT 1 FROM "sqlite_schema" LIMIT 1`);
        views ??= new Map(
          [...engines].map(([kind, engine]) => [kind, engine.open({ connection, registrations })]),
        );
        operation(views);
      }),
  };
}

/**
 * Names the tabs that share a leader: those replicating one backend with the same schemas, which
 * open the same database. Tabs running another version of the schemas, or expecting another
 * backend identity, keep a replica of their own; tabs running another version of a rebuildable
 * projection share the leader's.
 */
function tabGroupName(options: LofiSqliteReplicaOptions): string {
  const schemas = registrationsNamingReplica(options)
    .map((registration) => `${registeredSchemaName(registration)}@${registration.schema.version}`)
    .sort((left, right) => left.localeCompare(right));
  return `fragno-lofi-sqlite:${JSON.stringify([
    resolveFragnoInternalUrls(options.baseUrl).baseUrl,
    options.adapterIdentity ?? null,
    schemas,
  ])}`;
}

function leaderLockName(group: string): string {
  return `${group}:leader`;
}

function tabLockName(group: string, tab: string): string {
  return `${group}:tab:${tab}`;
}

function tabChannelName(group: string, tab: string): string {
  return `${group}:tab:${tab}`;
}

function viewKey(tab: string, id: number): string {
  return `${tab}/${id}`;
}

function whenAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener(
      "abort",
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void whenAborted(signal).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
