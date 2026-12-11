import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

import { CLAUDE_MODELS, claudeProfiles } from "./bedrock-models.ts";

const INVOKE = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"];

/**
 * The IAM user whose access key Backoffice calls Bedrock with, allowed to run its Claude models
 * through their inference profiles and nothing else.
 *
 * Its permissions boundary, `LeywayBedrockBoundary`, is made by hand outside this stack (see
 * apps/infra/README.md#bedrock): the deployer may only create this user with it and cannot remove
 * it, so whatever policy a deploy writes, the user can do no more than invoke Anthropic models.
 */
export function leywayBedrock(accountId: string, provider: aws.Provider) {
  const profileArns = claudeProfiles().map(
    ({ region, profileId }) =>
      `arn:aws:bedrock:${region}:${accountId}:inference-profile/${profileId}`,
  );

  const user = new aws.iam.User(
    "leyway-bedrock",
    {
      name: "leyway-bedrock",
      permissionsBoundary: `arn:aws:iam::${accountId}:policy/LeywayBedrockBoundary`,
    },
    { provider },
  );

  new aws.iam.UserPolicy(
    "leyway-bedrock-invoke",
    {
      user: user.name,
      policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          { Sid: "InferenceProfiles", Effect: "Allow", Action: INVOKE, Resource: profileArns },
          // A profile forwards each call to the model in one of its regions; the global profile
          // names the model without a region. Only calls through the profiles above may reach a
          // model, so none runs outside the regions its profile keeps.
          {
            Sid: "ModelsBehindProfiles",
            Effect: "Allow",
            Action: INVOKE,
            Resource: CLAUDE_MODELS.flatMap((model) => [
              `arn:aws:bedrock:*::foundation-model/${model}`,
              `arn:aws:bedrock:::foundation-model/${model}`,
            ]),
            Condition: { StringEquals: { "bedrock:InferenceProfileArn": profileArns } },
          },
        ],
      }),
    },
    { provider },
  );

  const accessKey = new aws.iam.AccessKey("leyway-bedrock", { user: user.name }, { provider });
  return {
    accessKeyId: accessKey.id,
    secretAccessKey: pulumi.secret(accessKey.secret),
  };
}
