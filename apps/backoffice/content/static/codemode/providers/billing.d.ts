// Usage an installed app allocated to its customers and tasks, as recorded in the ledger that paid for it. Read when acting for an installed app that reports its usage.
type BillingCodemodeProvider = {
  /**
   * Read what AI cost at one node of the tree an installed app allocates its usage on with the Leyway-Allocation header, in the ledger of the organization or user that owns the current scope, which paid for it: for each period, the node's cost, what of it is allocated to the node itself, and the cost of its costliest children over the periods that rank them, the rest summed, all by kind of work, in nano-USD. Reading a child's path reads that child in turn. Only an installed app's credential reads it, and only its own allocations.
   * Requires `billing.readAllocations`.
   */
  allocationNode(input: BillingAllocationNodeInput): Promise<BillingAllocationNodeOutput>;
};
declare const billing: BillingCodemodeProvider;

type BillingAllocationNodeInput = {
  /** The axis whose tree to read, such as client. */
  axis: string;
  /** The node's path on the axis, coarsest segment first; [] is the axis's root. */
  path: string[];
  /** The UTC months, YYYY-MM. */
  periods: string[];
  /** Which children to return: the costliest over `rankedBy`, at most `limit`; the rest are summed. */
  children: {
    /** The periods whose cost, summed, ranks the children. */
    rankedBy: string[];
    limit: number;
  };
};
type BillingAllocationNodeOutput = {
  /** Each period asked for, in order. */
  periods: {
    period: string;
    /** The node's cost, everything under it included. */
    cost: {
      total: string;
      /** Agents' turns, such as a Pi agent answering a prompt. */
      agents: string;
      /** Model calls: classification, extraction, image generation. */
      models: string;
      workersAi: string;
      webSearch: string;
      /** Charged before Backoffice recorded kinds. */
      uncategorized: string;
    };
    /** The cost allocated to the node's path itself, in none of its children. */
    own: {
      total: string;
      /** Agents' turns, such as a Pi agent answering a prompt. */
      agents: string;
      /** Model calls: classification, extraction, image generation. */
      models: string;
      workersAi: string;
      webSearch: string;
      /** Charged before Backoffice recorded kinds. */
      uncategorized: string;
    };
  }[];
  /** The node's costliest children in the ranking period, costliest first, each with every period asked for. */
  children: {
    segment: string;
    periods: {
      period: string;
      cost: {
        total: string;
        /** Agents' turns, such as a Pi agent answering a prompt. */
        agents: string;
        /** Model calls: classification, extraction, image generation. */
        models: string;
        workersAi: string;
        webSearch: string;
        /** Charged before Backoffice recorded kinds. */
        uncategorized: string;
      };
    }[];
  }[];
  /** The node's other children that cost anything in the periods: how many, and what they cost together. */
  otherChildren: {
    count: number;
    periods: {
      period: string;
      cost: {
        total: string;
        /** Agents' turns, such as a Pi agent answering a prompt. */
        agents: string;
        /** Model calls: classification, extraction, image generation. */
        models: string;
        workersAi: string;
        webSearch: string;
        /** Charged before Backoffice recorded kinds. */
        uncategorized: string;
      };
    }[];
  };
};
