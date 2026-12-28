# Files through integrations: downloads into blobs, uploads from blobs

Agents and workflows move files between services, such as an invoice from an Outlook attachment into
a SharePoint folder. A file never passes through the run: the run holds a blob key, and the bytes
stream between the service, storage, and the object that owns the credentials. This page follows a
file both ways and explains the API Fragment's URL body, which uploads one.

[Integrations](integrations.md) is the map of sources this page builds on. The contract details live
in `app/fragno/runtime-tools/families/integrations/README.md`.

## The big picture

```mermaid
flowchart LR
  RUN["Codemode run<br/>holds only blob keys"]

  subgraph Backoffice["Backoffice, in the run's scope"]
    CONN["Connector source<br/>connector-integration.ts"]
    API["API source<br/>api-integration.ts"]
  end

  subgraph Objects["Durable Objects of the scope"]
    BLOBS["BLOBS<br/>fragment-blobs"]
    APIO["API<br/>api-fragment<br/>holds the OAuth token"]
  end

  R2["R2"]
  GW["OOMOL gateway"]
  OUTLOOK["Outlook"]
  GRAPH["SharePoint<br/>Microsoft Graph"]

  RUN -- "download_attachment<br/>{ blobKey }" --> CONN
  CONN --> GW --> OUTLOOK
  CONN -- "transit URL, streamed" --> BLOBS
  RUN -- "request<br/>{ body: { type: 'blob', key } }" --> API
  API -- "blob metadata,<br/>presigned URL" --> BLOBS
  BLOBS <--> R2
  API -- "request<br/>{ body: { type: 'url' } }" --> APIO
  APIO -- "GET presigned URL" --> R2
  APIO -- "PUT with token,<br/>Content-Length" --> GRAPH
```

| Concern                        | Code                                                                      |
| ------------------------------ | ------------------------------------------------------------------------- |
| Downloads into blobs           | `app/fragno/runtime-tools/families/integrations/connector-integration.ts` |
| Blob bodies, as presigned URLs | `app/fragno/runtime-tools/families/integrations/api-integration.ts`       |
| The URL body                   | `packages/api-fragment/src/api-types.ts`, `apiRequestBodySchema`          |
| Reading it and sending it on   | `packages/api-fragment/src/services.ts`, `performApiRequest`              |
| Blob reads and writes          | `app/fragno/runtime-tools/families/blobs-runtime.ts`                      |

## Downloading: a file into a blob

A Connector action that downloads a file, such as `outlook.download_attachment`, takes one more
input than the gateway's: `blobKey`, where to store the file.

1. The source runs the action at the gateway, which answers with the file's name, type, size, and a
   short-lived `transitUrl`.
2. Under `upload.modify` on the key, the source fetches the transit URL and streams its body into
   `PUT /blobs/by-key` on the scope's Blobs object, with the size the gateway stated.
3. The run gets the file's metadata and the stored blob. The transit URL never reaches it.

## Uploading: a blob as a request's body

The API source's `request` action takes the API Fragment's bodies, JSON, text, none, or a URL, and
one the Fragment does not know: `{ type: "blob", key }`.

```mermaid
sequenceDiagram
  participant Run as Codemode run
  participant Src as API source (Backoffice)
  participant Blobs as BLOBS object
  participant Api as API object (api-fragment)
  participant R2 as R2
  participant Graph as Microsoft Graph

  Run->>Src: request { method: PUT, path, body: { type: blob, key } }
  Note over Src: kernel: upload.read on the blob
  Src->>Blobs: GET /blobs/by-key
  Blobs-->>Src: content type
  Src->>Blobs: GET /blobs/by-key/download-url
  Blobs-->>Src: presigned URL
  Note over Src: kernel: integrations.execute on the connection
  Src->>Api: POST /connections/:slug/request<br/>body: { type: url, url, contentType }
  Api->>Api: read connection and secrets, refresh the token if expired
  Api->>R2: GET presigned URL, no credentials
  R2-->>Api: bytes, Content-Length
  Api->>Graph: PUT with Authorization, Content-Type, Content-Length,<br/>body streamed from R2
  Graph-->>Api: 201 driveItem
  Api->>Api: store a refreshed token
  Api-->>Src: { ok, response, error }
  Src-->>Run: the same envelope
```

1. Under `upload.read` on the key, the source reads the blob's content type and asks the scope's
   Blobs object for a presigned download URL. A blob that does not exist fails with `BLOB_NOT_FOUND`
   before anything is sent.
2. Under `integrations.execute` on the connection, it calls the API object's usual request route,
   with the blob turned into the Fragment's URL body: `{ type: "url", url, contentType }`.
3. The API object reads the URL and streams its body to the provider with the stored authentication,
   and returns its usual envelope.

The bytes go from R2 to the API object to the provider: they pass through neither the run nor
Backoffice. The presigned URL names the blob's stored object, so a blob replaced or deleted before
the read fails it rather than sending another file.

## The API Fragment's URL body

`{ type: "url", url, contentType }` is a primitive of the Fragment, not of Backoffice: any caller
can upload a file it can name by a URL. The Fragment knows nothing of blobs, and agents may give a
URL body themselves, such as one from `blobs.createDownloadUrl`.

- **The URL authorizes itself.** It must be HTTP(S), as base URLs are; local storage serves its
  presigned URLs over HTTP. The Fragment reads it with no credentials of the connection and follows
  no redirect, so the stored token goes only to the provider.
- **The length comes from the source.** Providers such as Microsoft Graph refuse an upload without a
  length, so the bytes go out with the `Content-Length` the URL answered with rather than chunked. A
  URL that answers without one, or with an error, fails the request with `REQUEST_ERROR` before the
  provider is called.
- **Only in a POST, PUT, or PATCH.** A GET or DELETE with a URL body fails the same way.
- **Credentials as for every request.** The caller's `authorization` header is dropped and the
  stored one set. A connection that sends its key in the JSON body cannot send a file, and says so.
- **A retry reads the URL again.** A Fragno handler transaction re-runs when storing a refreshed
  token conflicts, sending the request again; unlike a stream, a URL can be read twice. Uploads that
  must not land twice should ask the provider to refuse a duplicate, as `conflictBehavior=fail` does
  for Graph.

## Authority

Two checks guard an upload, one for each thing it touches:

| Check                  | On             | Where                                                         |
| ---------------------- | -------------- | ------------------------------------------------------------- |
| `upload.read`          | the blob's key | the API source, before it mints the URL                       |
| `integrations.execute` | the connection | the API source, and again by the API object's route allowlist |

A delegated agent needs both: reading a file it may not read, or sending through a connection it may
not use, fails before any byte moves. The presigned URL never reaches the run.

## Example: an Outlook attachment into SharePoint

```js
async () => {
  const outlook = "connector#n_…"; // from integrations.list, by name
  const sharepoint = "api#dpc-sharepoint-graph";

  const file = await integrations.execute({
    connectionId: outlook,
    actionId: "outlook.download_attachment",
    input: { messageId, attachmentId, filename: "factuur.pdf", blobKey: "mail/factuur.pdf" },
  });

  return await integrations.execute({
    connectionId: sharepoint,
    actionId: "request",
    input: {
      method: "PUT",
      path: `/drives/${driveId}/items/${folderId}:/${encodeURIComponent(file.filename)}:/content`,
      // A file of that name already in the folder fails the upload instead of being replaced.
      query: { "@microsoft.graph.conflictBehavior": "fail" },
      body: { type: "blob", key: file.blob.key },
    },
  });
};
```

Graph's single-request upload takes files up to 250 MB; larger ones need an upload session.

## Limits

- **Only the scope's own blobs.** A blob another scope shares, under `/shared/<name>/`, is not sent.
- **Responses are still JSON or text.** A provider that answers with a file, such as a SharePoint
  download through `api#`, cannot store it as a blob yet. The same pattern in reverse would.
- **Uploads go through API connections.** Connector's own actions take JSON, so a Connector
  connection uploads a file only through an action that takes a blob key.

## Testing

- `packages/api-fragment/src/routes.test.ts` uploads from a URL to a recording `fetch` and checks
  what arrived, its length and type, that the token went only to the provider, and that an expired
  URL or a GET sends nothing to the provider.
- `api-integration.scenario.test.ts` writes a PDF blob in a Codemode run and uploads it through a
  connection, the API object reading the presigned URL from a fake R2, and checks the provider
  received the bytes as written; a missing blob and a GET are refused.
- `connector-integration.scenario.test.ts` covers downloads into blobs against the fake gateway.
