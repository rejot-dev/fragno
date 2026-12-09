import type { BillingScopeUsage } from "@fragno-dev/backoffice-api/v0/billing";
import type { BackofficeContextScope } from "@fragno-dev/backoffice-api/v0/shared/scope";
import { DurableObject } from "cloudflare:workers";

import type { BillingCommands, BackofficeRpcContext } from "@/backoffice-runtime/object-registry";
import type {
  BillingAllocationBranch,
  BillingAllocationBranchInput,
  BillingAllocationNode,
  BillingAllocationNodeInput,
  BillingAllocationRoot,
  BillingEventInput,
  BillingRecordEventResult,
  BillingStatementInput,
  BillingStatement,
  BillingTrackerPageInput,
  BillingTrackerPage,
} from "@/fragno/billing";
import type {
  UsageLimitSetting,
  UsageLimitedMeter,
  UsageLimits,
} from "@/fragno/billing/usage-limits";

import type { BillingObject } from "./billing-object";

export class Billing extends DurableObject<CloudflareEnv> implements BillingCommands {
  #object!: BillingObject;

  constructor(state: DurableObjectState, env: CloudflareEnv) {
    super(state, env);
    // Imported on first use so that a cold isolate only evaluates the objects it wakes.
    void state.blockConcurrencyWhile(async () => {
      const { BillingObject } = await import("./billing-object");
      const { createCloudflareBackofficeObjectContext } =
        await import("./lib/cloudflare-backoffice-object-implementation");
      this.#object = new BillingObject(createCloudflareBackofficeObjectContext(state, env));
    });
  }

  async warm(): Promise<void> {
    await this.#object.warm();
  }

  async recordEvent(
    input: BillingEventInput,
    context?: BackofficeRpcContext,
  ): Promise<BillingRecordEventResult> {
    return await this.#object.recordEvent(input, context);
  }

  async getStatement(input: BillingStatementInput): Promise<BillingStatement> {
    return await this.#object.getStatement(input);
  }

  async getTrackers(input: BillingTrackerPageInput): Promise<BillingTrackerPage> {
    return await this.#object.getTrackers(input);
  }

  async getUsageLimits(): Promise<UsageLimits> {
    return await this.#object.getUsageLimits();
  }

  async setUsageLimit(input: {
    meter: UsageLimitedMeter;
    setting: UsageLimitSetting;
  }): Promise<UsageLimits> {
    return await this.#object.setUsageLimit(input);
  }

  async getAllocationRoots(period: string): Promise<BillingAllocationRoot[]> {
    return await this.#object.getAllocationRoots(period);
  }

  async getAllocationBranch(input: BillingAllocationBranchInput): Promise<BillingAllocationBranch> {
    return await this.#object.getAllocationBranch(input);
  }

  async getAllocationNode(input: BillingAllocationNodeInput): Promise<BillingAllocationNode> {
    return await this.#object.getAllocationNode(input);
  }

  async getScopeUsage(input: {
    scope: BackofficeContextScope;
    period: string;
  }): Promise<BillingScopeUsage> {
    return await this.#object.getScopeUsage(input);
  }

  async alarm(): Promise<void> {
    await this.#object.alarm();
  }

  async fetch(request: Request): Promise<Response> {
    return await this.#object.fetch(request);
  }
}
