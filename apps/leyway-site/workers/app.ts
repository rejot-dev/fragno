import { createRequestHandler } from "react-router";
import * as serverBuild from "virtual:react-router/server-build";

const handleRequest = createRequestHandler(serverBuild, import.meta.env.MODE);

export default {
  async fetch(request) {
    return await handleRequest(request);
  },
} satisfies ExportedHandler<CloudflareEnv>;
