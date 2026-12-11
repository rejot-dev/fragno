// The state bucket's R2 key pair, as an AWS `credential_process` prints it: scripts/pulumi.ts
// derives the keys from CLOUDFLARE_API_TOKEN and hands them to Pulumi's environment, and the
// `leyway-pulumi-state` profile runs this to read them, so they never reach a file.
console.log(
  JSON.stringify({
    Version: 1,
    AccessKeyId: process.env["LEYWAY_STATE_ACCESS_KEY_ID"],
    SecretAccessKey: process.env["LEYWAY_STATE_SECRET_ACCESS_KEY"],
  }),
);
