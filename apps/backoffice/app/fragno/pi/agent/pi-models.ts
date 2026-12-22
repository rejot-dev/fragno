import { bedrockConverseStreamApi } from "@earendil-works/pi-ai/api/bedrock-converse-stream.lazy";
import { registerLazyBedrockProvider } from "@earendil-works/pi-ai/lazy-bedrock-provider";
import {
  createModels,
  createProvider,
  getSupportedThinkingLevels,
  type Models,
  type ModelsImagesOptions,
  type ModelsSimpleStreamOptions,
  type MutableModels,
  type Provider,
} from "@earendil-works/pi-ai/models";
import { AMAZON_BEDROCK_MODELS } from "@earendil-works/pi-ai/providers/amazon-bedrock.models";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import {
  createWorkersAi,
  type WorkersAi,
  type WorkersAiBinding,
} from "@fragno-dev/cloudflare-fragment/workers-ai";
import { MODELS_EXTRACT_MODELS, type ModelsExtractModel } from "@leyway/api/v0/models";
import type { BackofficeJurisdiction } from "@leyway/api/v0/shared/scope";

import type {
  AssistantImages,
  ClassifierContext,
  ClassifierResult,
  FetchFunction,
  ImageContent,
  Model,
} from "@earendil-works/pi-ai";

import type { BackofficeRuntimeEnv } from "@/backoffice-runtime/backoffice-runtime-env";

import { piCurrentModel } from "./agent-definitions";
import {
  extractWithOpenAI,
  type PiExtraction,
  type PiExtractionRequest,
} from "./openai-extraction";
import { openAIImagesProvider, type OpenAIImageOptions } from "./openai-images";
import type { PiAvailableModel } from "./pi-agent-contract";

const BEDROCK = "amazon-bedrock";

/**
 * Models intentionally offered by Backoffice, in default-selection order. Claude runs on Bedrock,
 * named without an inference profile: `piAgentModels` picks the agent's.
 */
const PI_SUPPORTED_MODELS = [
  { provider: "openai", modelId: "gpt-6-luna", label: "GPT-6 Luna" },
  { provider: "openai", modelId: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
  { provider: BEDROCK, modelId: "anthropic.claude-opus-5-5", label: "Claude Opus 5.5" },
  { provider: BEDROCK, modelId: "anthropic.claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { provider: "google", modelId: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
] as const;

const BEDROCK_MODEL_IDS: ReadonlySet<string> = new Set(
  PI_SUPPORTED_MODELS.flatMap(({ provider, modelId }) => (provider === BEDROCK ? [modelId] : [])),
);

/** An inference profile's model ID prefix, and the region Backoffice calls it from. */
type BedrockProfile = { prefix: string; region: string };

// The inference profile that keeps a jurisdiction's prompts in its regions. A scope without one
// runs the global profile, which routes anywhere and costs less. The IAM policy in leyway-infra
// (`PROFILE_REGIONS`) allows each profile only from its region.
const BEDROCK_PROFILES: Record<BackofficeJurisdiction, BedrockProfile> = {
  eu: { prefix: "eu", region: "eu-central-1" },
  us: { prefix: "us", region: "us-east-1" },
};
const BEDROCK_GLOBAL_PROFILE: BedrockProfile = { prefix: "global", region: "us-east-1" };

type PiModelsEnv = Pick<
  BackofficeRuntimeEnv,
  | "OPENAI_API_KEY"
  | "GEMINI_API_KEY"
  | "BEDROCK_AWS_ACCESS_KEY_ID"
  | "BEDROCK_AWS_SECRET_ACCESS_KEY"
  | "BEDROCK_AWS_CREDENTIALS_URL"
>;

/** Builds durable Pi providers from Worker or Node credentials without filesystem auth lookup. */
export function createPiModels(env: PiModelsEnv): Models {
  const keys: Record<string, string | undefined> = {
    OPENAI_API_KEY: env.OPENAI_API_KEY,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
  };
  const models = createModels({
    authContext: {
      env: async (name) => keys[name],
      fileExists: async () => false,
    },
  });
  models.setProvider(openaiProvider());
  models.setProvider(googleProvider());
  models.setProvider(leywayBedrockProvider(env));
  // Checked up front, so a pi-ai release that drops a profile fails here rather than mid-turn.
  for (const modelId of BEDROCK_MODEL_IDS) {
    for (const { prefix } of [...Object.values(BEDROCK_PROFILES), BEDROCK_GLOBAL_PROFILE]) {
      if (!models.getModel(BEDROCK, `${prefix}.${modelId}`)) {
        throw new Error(`pi-ai no longer lists Bedrock's ${prefix}.${modelId}.`);
      }
    }
  }
  return models;
}

/**
 * Bedrock on Leyway's AWS account, signed with the access key of its `leyway-bedrock` IAM user
 * (rejot-dev/leyway-infra). `piAgentModels` names each call's region.
 */
function leywayBedrockProvider(
  env: Pick<
    BackofficeRuntimeEnv,
    "BEDROCK_AWS_ACCESS_KEY_ID" | "BEDROCK_AWS_SECRET_ACCESS_KEY" | "BEDROCK_AWS_CREDENTIALS_URL"
  >,
): Provider {
  // pi-ai imports its AWS SDK implementation through a specifier bundlers cannot follow, so a
  // Worker would not have it. This loader's literal import bundles it as a chunk, loaded on the
  // first Bedrock call.
  registerLazyBedrockProvider();
  const accessKeyId = env.BEDROCK_AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.BEDROCK_AWS_SECRET_ACCESS_KEY;
  const credentialsUrl = env.BEDROCK_AWS_CREDENTIALS_URL;
  return createProvider({
    id: BEDROCK,
    name: "Amazon Bedrock",
    models: Object.values(AMAZON_BEDROCK_MODELS),
    api: bedrockConverseStreamApi(),
    auth: {
      apiKey: {
        name: "Leyway's Bedrock access key",
        // pi-ai reads credentials from the resolved env before the process's.
        resolve: async () => {
          if (accessKeyId && secretAccessKey) {
            return {
              auth: {},
              env: { AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey },
              source: "BEDROCK_AWS_ACCESS_KEY_ID",
            };
          }
          if (!credentialsUrl) {
            return undefined;
          }
          // The dev server's AWS CLI credentials last minutes, so each call asks for them again.
          const response = await fetch(credentialsUrl);
          if (!response.ok) {
            return undefined;
          }
          const credentials = await response.json<{
            AccessKeyId: string;
            SecretAccessKey: string;
            SessionToken?: string;
          }>();
          return {
            auth: {},
            env: {
              AWS_ACCESS_KEY_ID: credentials.AccessKeyId,
              AWS_SECRET_ACCESS_KEY: credentials.SecretAccessKey,
              // An IAM user's own access key has no session token.
              ...(credentials.SessionToken ? { AWS_SESSION_TOKEN: credentials.SessionToken } : {}),
            },
            source: "BEDROCK_AWS_CREDENTIALS_URL",
          };
        },
      },
    },
  });
}

/**
 * `models` as an agent in `jurisdiction` runs them. A model Backoffice replaced runs its successor
 * (`piCurrentModel`), since Pi's conversations keep the model they were given. The Bedrock models
 * Backoffice offers go through that jurisdiction's inference profile, called from its region;
 * agents name them without one, so a choice means the same model wherever its agent runs.
 */
export function piAgentModels(models: Models, jurisdiction: BackofficeJurisdiction | null): Models {
  const profile = jurisdiction === null ? BEDROCK_GLOBAL_PROFILE : BEDROCK_PROFILES[jurisdiction];
  // pi-ai otherwise calls Bedrock from AWS_REGION when the process has one, before the catalog's
  // region, and the IAM policy refuses a profile called from elsewhere.
  function inProfileRegion(
    model: Model<string>,
    options: ModelsSimpleStreamOptions | undefined,
  ): ModelsSimpleStreamOptions | undefined {
    return model.provider === BEDROCK
      ? { ...options, env: { ...options?.env, AWS_REGION: profile.region } }
      : options;
  }
  const routed = {
    getModel: ((requestedProvider, requestedId) => {
      const { provider, modelId } = piCurrentModel({
        provider: requestedProvider,
        modelId: requestedId,
      });
      return models.getModel(
        provider,
        provider === BEDROCK && BEDROCK_MODEL_IDS.has(modelId)
          ? `${profile.prefix}.${modelId}`
          : modelId,
      );
    }) satisfies Models["getModel"],
    streamSimple: ((model, context, options) =>
      models.streamSimple(
        model,
        context,
        inProfileRegion(model, options),
      )) satisfies Models["streamSimple"],
    completeSimple: ((model, context, options) =>
      models.completeSimple(
        model,
        context,
        inProfileRegion(model, options),
      )) satisfies Models["completeSimple"],
  };
  return new Proxy(models, {
    get(target, key) {
      if (key === "getModel" || key === "streamSimple" || key === "completeSimple") {
        return routed[key];
      }
      // Models uses instance-owned credentials; forwarded methods must retain their original receiver.
      const value = target[key as keyof Models];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Answers typed questions about state and images; resolves to an error result instead of rejecting. */
export type PiClassifier = (context: PiClassificationRequest) => Promise<ClassifierResult>;

/** Resolved evidence: image bytes, never workspace paths, and the questions asked about it. */
export type PiClassificationRequest = Required<
  Pick<ClassifierContext, "state" | "images" | "questions">
>;

/** Classifies with OpenAI's Decisions API, which requires an OpenAI API key. */
export function createPiClassifier(
  env: Pick<BackofficeRuntimeEnv, "OPENAI_API_KEY">,
  fetch: FetchFunction,
): PiClassifier | null {
  if (!env.OPENAI_API_KEY) {
    return null;
  }
  const models = createOpenAIModels(env.OPENAI_API_KEY);
  models.setProvider(openaiProvider());
  const model = models.getModelOfType("classifier", "openai", "gpt-6-luna");
  if (!model) {
    throw new Error("pi-ai no longer lists OpenAI's gpt-6-luna classifier.");
  }
  return async (context) => await models.classify(model, context, { fetch });
}

/** Generates an image from a prompt; resolves to an error result instead of rejecting. */
export type PiImageGenerator = (request: PiImageGenerationRequest) => Promise<AssistantImages>;

/** A caller's image: the prompt, the reference images' bytes, and the Images API settings it is rendered with. */
export type PiImageGenerationRequest = OpenAIImageOptions & {
  prompt: string;
  references: ImageContent[];
};

/** Generates images with OpenAI's GPT Image 2.5 Flare, which requires an OpenAI API key. */
export function createPiImageGenerator(
  env: Pick<BackofficeRuntimeEnv, "OPENAI_API_KEY">,
  fetch: FetchFunction,
): PiImageGenerator | null {
  if (!env.OPENAI_API_KEY) {
    return null;
  }
  const models = createOpenAIModels(env.OPENAI_API_KEY);
  const provider = openAIImagesProvider();
  models.setProvider(provider);
  const model = models.getModelOfType("image", provider.id, "gpt-image-2.5-flare");
  if (!model) {
    throw new Error("The OpenAI Images provider no longer lists gpt-image-2.5-flare.");
  }
  return async ({ prompt, references, ...settings }) => {
    const options: ModelsImagesOptions & OpenAIImageOptions = { ...settings, fetch };
    return await models.generateImages(
      model,
      { input: [{ type: "text", text: prompt }, ...references] },
      options,
    );
  };
}

/** Reads files into an answer that matches a JSON Schema; resolves to an error result instead of rejecting. */
export type PiExtractor = (request: PiExtractionRequest) => Promise<PiExtraction>;

/** Extracts with an OpenAI Responses model, which requires an OpenAI API key. */
export function createPiExtractor(
  env: Pick<BackofficeRuntimeEnv, "OPENAI_API_KEY">,
  fetch: FetchFunction,
): PiExtractor | null {
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    return null;
  }
  const catalog = createOpenAIModels(apiKey);
  catalog.setProvider(openaiProvider());
  // Resolved up front, so a pi-ai release that drops a model fails here rather than mid-call.
  const models = Object.fromEntries(
    MODELS_EXTRACT_MODELS.map((name) => {
      const [provider, modelId] = name.split("/") as [string, string];
      const model = catalog.getModelOfType("chat", provider, modelId);
      if (model?.api !== "openai-responses") {
        throw new Error(`pi-ai no longer lists ${name} on OpenAI's Responses API.`);
      }
      return [name, model as Model<"openai-responses">];
    }),
  ) as Record<ModelsExtractModel, Model<"openai-responses">>;
  return async (request) => {
    const model = models[request.model];
    // OpenAI may name a level differently from pi.
    const effort = model.thinkingLevelMap?.[request.thinkingLevel] ?? request.thinkingLevel;
    return await extractWithOpenAI({ model, effort, apiKey, fetch, request });
  };
}

/** Runs Workers AI models on the account of this deployment's `AI` binding. */
export function createPiWorkersAi(
  binding: WorkersAiBinding | null,
  fetch: FetchFunction,
): WorkersAi | null {
  return binding ? createWorkersAi({ binding, fetch }) : null;
}

function createOpenAIModels(apiKey: string): MutableModels {
  return createModels({
    authContext: {
      env: async (name) => (name === "OPENAI_API_KEY" ? apiKey : undefined),
      fileExists: async () => false,
    },
  });
}

/** Lists supported chat models whose provider credentials are available to durable Pi. */
export async function listAvailablePiModels(models: Models): Promise<readonly PiAvailableModel[]> {
  const credentialAvailableModels = await models.getAvailable();
  return PI_SUPPORTED_MODELS.flatMap((supportedModel) => {
    const available = credentialAvailableModels.find(
      (model) => model.provider === supportedModel.provider && model.id === supportedModel.modelId,
    );
    return available
      ? [
          {
            ...supportedModel,
            contextWindow: available.contextWindow,
            thinkingLevels: getSupportedThinkingLevels(available),
          },
        ]
      : [];
  });
}
