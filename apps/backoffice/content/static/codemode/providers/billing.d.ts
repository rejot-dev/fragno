// Usage and cost: what a scope and its workflows used, and what an installed app allocated to its customers and tasks. Read when asked what something used or cost.
type BillingCodemodeProvider = {
  /**
   * Read what AI cost at one node of the tree an installed app allocates its usage on with the Leyway-Allocation header, in the ledger of the organization or user that owns the current scope, which paid for it: the node's cost in each period it is read in; and in each period its children are read in, which may be fewer, such as only the latest of a history, what of it is allocated to the node itself and what its costliest children over those periods cost, the rest summed; all by kind of work, in nano-USD. Reading a child's path reads that child in turn. Only an installed app's credential reads it, and only its own allocations.
   * Requires `billing.readAllocations`.
   * @remarks Read-only.
   */
  allocationBranch(input: BillingAllocationBranchInput): Promise<BillingAllocationBranchOutput>;
  /**
   * Deprecated: use billing.allocations.branch, which reads a node's children in fewer periods than the node. Read what AI cost at one node of the tree an installed app allocates its usage on with the Leyway-Allocation header, in the ledger of the organization or user that owns the current scope, which paid for it: for each period, the node's cost, what of it is allocated to the node itself, and the cost of its costliest children over the periods that rank them, the rest summed, all by kind of work, in nano-USD. Reading a child's path reads that child in turn. Only an installed app's credential reads it, and only its own allocations.
   * Requires `billing.readAllocations`.
   * @remarks Read-only.
   */
  allocationNode(input: BillingAllocationNodeInput): Promise<BillingAllocationNodeOutput>;
  /**
   * Read what the current scope used in a UTC month, from the ledger of the organization or person that owns it and pays for it: each meter's usage for work in this scope itself, not in its projects or apps, and what AI cost its costliest workflow files. Costs are in nano-USD. Read another scope's usage through its scoped context. Summing the scopes a caller reads totals only those: usage in scopes it cannot read or list, such as deleted projects, is in none of them.
   * Requires `billing.readUsage`.
   * @remarks Read-only.
   */
  scopeUsage(input: BillingScopeUsageInput): Promise<BillingScopeUsageOutput>;
};
declare const billing: BillingCodemodeProvider;

type BillingAllocationBranchInput = {
  /** The axis whose tree to read, such as client. */
  axis: string;
  /** The node's path on the axis, coarsest segment first; [] is the axis's root. */
  path: string[];
  /** The UTC months, YYYY-MM, to read the node's cost in. */
  periods: string[];
  /** Which children to return: the costliest over their `periods`, at most `limit`; the rest are summed. */
  children: {
    /** The UTC months, YYYY-MM, to read the children in, of those the node is read in; their cost in them, summed, ranks them. */
    periods: string[];
    limit: number;
  };
};
type BillingAllocationBranchOutput = {
  /** Each period the node is read in, in order. */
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
      /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
      transcription: {
        audioMs: string;
        nanoEur: string;
      };
    };
  }[];
  /** The cost allocated to the node's path itself, in none of its children, in each period the children are read in, in order. */
  own: {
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
      /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
      transcription: {
        audioMs: string;
        nanoEur: string;
      };
    };
  }[];
  /** The node's costliest children over the periods they are read in, costliest first, each with each of those periods. */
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
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    }[];
  }[];
  /** The node's other children that cost anything in the periods they are read in: how many, and what they cost together in each. */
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
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    }[];
  };
};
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
      /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
      transcription: {
        audioMs: string;
        nanoEur: string;
      };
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
      /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
      transcription: {
        audioMs: string;
        nanoEur: string;
      };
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
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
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
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    }[];
  };
};
type BillingScopeUsageInput = {
  /** The UTC month, YYYY-MM. */
  period: string;
};
type BillingScopeUsageOutput = {
  period: string;
  /** Usage recorded for work in this scope itself, not in its projects or apps. */
  meters: {
    /** Such as ai.cost.total, codemode.executions, or email.sent. */
    meter: string;
    /** Such as nano-usd for costs, ms, second, or email. */
    unit: string;
    /** An integer in the unit, which can outgrow JavaScript numbers. */
    quantity: string;
    /** How many usage events recorded it. */
    eventCount: string;
    firstOccurredAt: string;
    lastOccurredAt: string;
  }[];
  /** What AI cost each workflow file in the scope, as recorded since Backoffice labelled workflow usage. */
  workflows: {
    /** The costliest workflow files, costliest first. */
    files: {
      path: string;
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
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    }[];
    /** The other workflow files that cost anything: how many, and their cost. */
    otherFiles: {
      count: number;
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
        /** Speech-to-text: the audio transcribed, in milliseconds, and its cost at Reson8's price, in nano-EUR; not in `total`. */
        transcription: {
          audioMs: string;
          nanoEur: string;
        };
      };
    };
  };
};
