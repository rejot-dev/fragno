# @leyway/client

Sign in to a Leyway server and call its scoped APIs from Node.js. The
[`leyway`](https://www.npmjs.com/package/leyway) CLI is built on it.

```bash
npm install @leyway/client
```

It signs in through the OAuth device flow, keeps one sign-in per server in a credential file, and
refreshes tokens as they expire. With a sign-in, it runs codemode and shell commands in a scope,
transfers files to and from a scope's filesystem, fetches the system prompt, and opens the scope's
Automations stream.

Set `LEYWAY_URL` to select a server and `LEYWAY_AUTH_FILE` to override the credential file location.
Without `LEYWAY_URL`, it looks for a Leyway dev server on localhost.
