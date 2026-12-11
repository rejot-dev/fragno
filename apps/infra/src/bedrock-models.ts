/**
 * The Claude models Backoffice offers on Bedrock: the `amazon-bedrock` entries of
 * `PI_SUPPORTED_MODELS` in apps/backoffice/app/fragno/pi/agent/pi-models.ts.
 */
export const CLAUDE_MODELS = ["anthropic.claude-opus-5-5", "anthropic.claude-sonnet-5-5"];

/**
 * The inference profiles Backoffice runs them through, by the region it calls each from
 * (`BEDROCK_PROFILE_REGIONS` in pi-models.ts). `eu.` and `us.` keep a jurisdiction's prompts in
 * its regions; `global.` serves scopes without one.
 */
export const PROFILE_REGIONS = { eu: "eu-central-1", us: "us-east-1", global: "us-east-1" };

/** Each inference profile Backoffice calls, as `{ region, profileId }`. */
export function claudeProfiles(): { region: string; profileId: string }[] {
  return Object.entries(PROFILE_REGIONS).flatMap(([profile, region]) =>
    CLAUDE_MODELS.map((model) => ({ region, profileId: `${profile}.${model}` })),
  );
}
