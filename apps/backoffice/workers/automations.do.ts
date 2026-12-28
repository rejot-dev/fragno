import type {
  AutomationForwardAcceptCreateInput,
  AutomationForwardAcceptUpdateInput,
} from "@leyway/api/v0/automation";
import type { AutomationEvent, AutomationEventDefinitionUpdateInput } from "@leyway/api/v0/events";
import type {
  MarketplaceIngestionRequestInput,
  PackagesImportLegacyInput,
} from "@leyway/api/v0/marketplace";
import type { MarketplaceScope } from "@leyway/api/v0/marketplace";
import type { BackofficeRoutableScope } from "@leyway/api/v0/shared/scope";
import type { SharedContents } from "@leyway/api/v0/shares";
import { DurableObject } from "cloudflare:workers";

import type {
  AutomationsCommands,
  BackofficeRpcContext,
  BackofficeActionRpcContext,
  AutomationsDurableHookFragment,
} from "@/backoffice-runtime/object-registry";
import type { AutomationEventSourceInput } from "@/fragno/automation/event-sources";
import type {
  BindExternalIdentityInput,
  RevokeExternalIdentityInput,
  GetExternalIdentityBindingInput,
  ListExternalIdentityBindingsInput,
} from "@/fragno/automation/external-identities";
import type { PackageInstallationInput } from "@/fragno/automation/package-installations";
import type { ProjectWiringTelling } from "@/fragno/automation/project-wiring";
import type { DurableHookQueueOptions } from "@/fragno/durable-hooks";
import type { GitHubInstallationMoveParams } from "@/fragno/github-installation-move-workflow";
import type { MarketplacePackagePublishRequest } from "@/fragno/marketplace/package-publishing";
import type { OnboardingAnswer } from "@/fragno/onboarding/contracts";

import type { AutomationsObject } from "./automations-object";
import type { SqlQuery } from "./lib/backoffice-object-implementation";
import { acceptsBrotli, compressStreamingResponse } from "./lib/flushing-brotli-response";

export class Automations extends DurableObject<CloudflareEnv> implements AutomationsCommands {
  #object!: AutomationsObject;

  constructor(state: DurableObjectState, env: CloudflareEnv) {
    super(state, env);
    // Imported on first use so that a cold isolate only evaluates the objects it wakes.
    void state.blockConcurrencyWhile(async () => {
      const { AutomationsObject } = await import("./automations-object");
      const { createCloudflareBackofficeObjectContext } =
        await import("./lib/cloudflare-backoffice-object-implementation");
      this.#object = new AutomationsObject(createCloudflareBackofficeObjectContext(state, env));
    });
  }

  async alarm() {
    await this.#object.alarm();
  }

  async triggerIngestEvent(event: AutomationEvent, context?: BackofficeRpcContext) {
    return await this.#object.triggerIngestEvent(event, context);
  }

  async ingestEvent(event: AutomationEvent, context?: BackofficeRpcContext) {
    return await this.#object.ingestEvent(event, context);
  }

  async getRouteForAuthority(input: { id: string }) {
    return await this.#object.getRouteForAuthority(input);
  }

  async reportIntegrationSetUp(
    input: Parameters<AutomationsCommands["reportIntegrationSetUp"]>[0],
  ) {
    await this.#object.reportIntegrationSetUp(input);
  }

  async getRouteProvenance(input: { id: string }) {
    return await this.#object.getRouteProvenance(input);
  }

  async getWorkflowCapabilityGrants(
    input: Parameters<AutomationsCommands["getWorkflowCapabilityGrants"]>[0],
  ) {
    return await this.#object.getWorkflowCapabilityGrants(input);
  }

  async seedStarterAutomationRoutes() {
    return await this.#object.seedStarterAutomationRoutes();
  }

  async askProjectsForWiring() {
    return await this.#object.askProjectsForWiring();
  }

  async publishProjectWiring() {
    await this.#object.publishProjectWiring();
  }

  async recordProjectWiring(telling: ProjectWiringTelling) {
    await this.#object.recordProjectWiring(telling);
  }

  async startUserOnboarding(input: { userId: string }) {
    return await this.#object.startUserOnboarding(input);
  }

  async answerUserOnboarding(input: { userId: string; answer: OnboardingAnswer }) {
    await this.#object.answerUserOnboarding(input);
  }

  async startGitHubInstallationMove(input: {
    signInState: string;
    move: GitHubInstallationMoveParams;
  }) {
    return await this.#object.startGitHubInstallationMove(input);
  }

  async readGitHubInstallationMove(input: { instanceId: string }) {
    return await this.#object.readGitHubInstallationMove(input);
  }

  async requestMarketplacePackagePublish(
    request: MarketplacePackagePublishRequest,
    context: BackofficeActionRpcContext,
  ): Promise<boolean> {
    return await this.#object.requestMarketplacePackagePublish(request, context);
  }

  async requestStaticMarketplacePublications(input?: { force?: boolean }) {
    return await this.#object.requestStaticMarketplacePublications(input);
  }

  async requestMarketplaceIngestion(
    input: MarketplaceIngestionRequestInput,
    context: BackofficeActionRpcContext,
  ) {
    return await this.#object.requestMarketplaceIngestion(input, context);
  }

  async restartMarketplaceIngestion(
    input: MarketplaceIngestionRequestInput,
    context: BackofficeActionRpcContext,
  ) {
    return await this.#object.restartMarketplaceIngestion(input, context);
  }

  async getMarketplaceIngestionStatus(input: {
    workflowInstanceId: string;
    targetScope: BackofficeRoutableScope;
  }) {
    return await this.#object.getMarketplaceIngestionStatus(input);
  }

  async getMarketplacePublicationStatus(input: {
    workflowInstanceId: string;
    marketplace: MarketplaceScope;
  }) {
    return await this.#object.getMarketplacePublicationStatus(input);
  }

  async bindExternalIdentity(
    input: BindExternalIdentityInput,
    context: BackofficeActionRpcContext,
  ) {
    return await this.#object.bindExternalIdentity(input, context);
  }

  async revokeExternalIdentity(
    input: RevokeExternalIdentityInput,
    context: BackofficeActionRpcContext,
  ) {
    return await this.#object.revokeExternalIdentity(input, context);
  }

  async resolveExternalIdentity(
    input: GetExternalIdentityBindingInput,
    context: BackofficeActionRpcContext,
  ) {
    return await this.#object.resolveExternalIdentity(input, context);
  }

  async listExternalIdentityBindings(
    input: ListExternalIdentityBindingsInput,
    context: BackofficeActionRpcContext,
  ) {
    return await this.#object.listExternalIdentityBindings(input, context);
  }

  async listEventsOfType(input: { source: string; eventType: string; cursor: string | null }) {
    return await this.#object.listEventsOfType(input);
  }

  async listRecordedPiAgentDefinitions() {
    return await this.#object.listRecordedPiAgentDefinitions();
  }

  async listIntegrationConnections() {
    return await this.#object.listIntegrationConnections();
  }

  async listEventSources() {
    return await this.#object.listEventSources();
  }

  async getEventSource(input: { source: string }) {
    return await this.#object.getEventSource(input);
  }

  async ensureEventSource(input: AutomationEventSourceInput) {
    return await this.#object.ensureEventSource(input);
  }

  async listEventDefinitions() {
    return await this.#object.listEventDefinitions();
  }

  async getEventDefinition(input: { source: string; eventType: string }) {
    return await this.#object.getEventDefinition(input);
  }

  async updateEventDefinition(input: AutomationEventDefinitionUpdateInput) {
    return await this.#object.updateEventDefinition(input);
  }

  async resolveProjectForExecution(input: { projectId?: string; slug?: string }) {
    return await this.#object.resolveProjectForExecution(input);
  }

  async listPackageInstallations() {
    return await this.#object.listPackageInstallations();
  }

  async getPackageInstallation(input: { listingId: string }) {
    return await this.#object.getPackageInstallation(input);
  }

  async getPackageInstallationRecord(input: { listingId: string }) {
    return await this.#object.getPackageInstallationRecord(input);
  }

  async createShare(input: {
    shareId: string;
    of: SharedContents;
    target: BackofficeRoutableScope;
  }) {
    return await this.#object.createShare(input);
  }

  async getShare(input: { shareId: string }) {
    return await this.#object.getShare(input);
  }

  async listShares() {
    return await this.#object.listShares();
  }

  async deleteShare(input: { shareId: string }) {
    return await this.#object.deleteShare(input);
  }

  async acceptShare(input: {
    shareId: string;
    name: string;
    source: BackofficeRoutableScope;
    of: SharedContents;
  }) {
    return await this.#object.acceptShare(input);
  }

  async getAcceptedShareByName(input: { name: string }) {
    return await this.#object.getAcceptedShareByName(input);
  }

  async listAcceptedShares() {
    return await this.#object.listAcceptedShares();
  }

  async deleteAcceptedShare(input: { shareId: string }) {
    return await this.#object.deleteAcceptedShare(input);
  }

  async listForwardAccepts() {
    return await this.#object.listForwardAccepts();
  }

  async createForwardAccept(input: AutomationForwardAcceptCreateInput) {
    return await this.#object.createForwardAccept(input);
  }

  async updateForwardAccept(input: AutomationForwardAcceptUpdateInput) {
    return await this.#object.updateForwardAccept(input);
  }

  async deleteForwardAccept(input: { id: string }) {
    return await this.#object.deleteForwardAccept(input);
  }

  async applyPackageInstallation(input: PackageInstallationInput) {
    return await this.#object.applyPackageInstallation(input);
  }

  async uninstallPackage(input: { listingId: string }) {
    return await this.#object.uninstallPackage(input);
  }

  async importLegacyPackageInstallations(input: PackagesImportLegacyInput) {
    return await this.#object.importLegacyPackageInstallations(input);
  }

  async provisionAppProject(input: {
    appId: string;
    externalProjectId: string;
    name: string;
    createdByUserId: string;
  }) {
    return await this.#object.provisionAppProject(input);
  }

  async getDurableHookQueue(
    fragment: AutomationsDurableHookFragment,
    options?: DurableHookQueueOptions,
  ) {
    return await this.#object.getDurableHookQueue(fragment, options);
  }

  async getDurableHook(fragment: AutomationsDurableHookFragment, hookId: string) {
    return await this.#object.getDurableHook(fragment, hookId);
  }

  async failDurableHook(fragment: AutomationsDurableHookFragment, hookId: string) {
    return await this.#object.failDurableHook(fragment, hookId);
  }

  async wakeDurableHooks() {
    await this.#object.wakeDurableHooks();
  }

  async checkPageQueries(queries: SqlQuery[]) {
    return await this.#object.checkPageQueries(queries);
  }

  async fetch(request: Request): Promise<Response> {
    const response = await this.#object.fetch(request);
    // A first catch-up streams hundreds of megabytes, nearly all repeated GitHub payloads, from
    // this object through the web Worker to the edge. Compressing it here shrinks every hop.
    if (
      response.status !== 200 ||
      !new URL(request.url).pathname.endsWith("/_internal/outbox/stream") ||
      response.headers.has("content-encoding")
    ) {
      return response;
    }
    if (!acceptsBrotli(request)) {
      console.info("backoffice.outbox_stream.compression", {
        outcome: "uncompressed",
        acceptEncoding: request.headers.get("accept-encoding"),
      });
      return response;
    }
    return compressStreamingResponse(response, "backoffice.outbox_stream.compression");
  }
}
