# Catalog coverage

The Connect screen offers Connector catalog providers that the agent sets up as Leyway's own API
integration (`api#<service>`). Only providers in `WORKING_CATALOG_PROVIDERS`
(`app/routes/backoffice/integrations/working-catalog-providers.ts`) are offered. This file lists the
providers left out and the limitations of the API integration that keep them out.

## How the list was made

In December 2026 a sweep sent the agent the Connect screen's own prompt for every catalog provider
(1,663) and asked for a verdict. Each verdict was checked against the live setup check, whether the
base and docs URLs answered, and which secret fields setup accepted. The 25 providers that several
keys and empty Basic passwords unblocked were swept again once those shipped. Ten providers the
sweep called connectable were taken out afterwards because their credentials expire.

| Verdict                                                    | Providers |
| ---------------------------------------------------------- | --------- |
| Connects once the person supplies a key, token, or sign-in | 1,583     |
| Connects without credentials                               | 19        |
| Cannot connect with the current API integration            | 61        |

The 1,602 that connect form the allowlist. A provider whose base URL depends on the customer's own
subdomain (self-hosted or per-account) counts as connectable: the agent asks for the URL.

When the API integration gains a capability below, add the providers it unblocks to the allowlist
and remove them here.

## Limitations of the API integration

An API integration stores its credentials and attaches them unchanged to every request: a bearer
token, Basic username and password (either may be empty), one API key (`apiKey`), or two or three
keys (`apiKeys`), each in a header, query parameter, or top-level JSON body field
(`resolveApiOperationAuth` and `performApiRequest` in `packages/api-fragment/src/services.ts`). That
rules out:

1. **Per-request signing.** The signature is computed for each request from its method, path, query,
   body, and a timestamp, with HMAC, MD5, RSA, or a short-lived JWT. The stored credentials cannot
   see the request. AWS SigV4 alone covers several providers.
2. **A key with a prefix.** A key travels as stored, so a header such as
   `Authorization: Bearer <key>` beside another key cannot be expressed; only the `bearer` type adds
   the prefix, and it holds one token.
3. **A key nested in the body.** Body keys are top-level JSON fields.
4. **A secret in the URL path.** Webhook-style APIs whose URL is the credential.
5. **A key in a form-encoded body.** Only JSON bodies can carry keys.
6. **HTTP Digest authentication.**
7. **Non-HTTP protocols.** IMAP, MQTT, or a local SDK.
8. **Credentials that expire.** A stored token or key is sent until someone replaces it. The OAuth
   types refresh their own tokens, but nothing renews a JWT signed with the person's private key,
   exchanges an API key for a short-lived token, or renews a session. Such a provider connects and
   then fails once the credential expires.

Signing (1) is most of what remains.

## Providers that do not work

### Per-request signing (29)

| Provider                    | Service               | Scheme                                           |
| --------------------------- | --------------------- | ------------------------------------------------ |
| Alibaba Cloud ACK           | `aliyun_ack`          | AccessKey signature                              |
| Alibaba Cloud OSS           | `aliyun_oss`          | HMAC                                             |
| Alipay                      | `alipay`              | RSA2 with an application private key             |
| AWS S3                      | `aws_s3`              | AWS SigV4                                        |
| AWS STS                     | `aws_sts`             | AWS SigV4                                        |
| Bainiu                      | `bainiu`              | Timestamped MD5                                  |
| ClassMarker                 | `classmarker`         | Timestamped SHA-256                              |
| Coinbase                    | `coinbase`            | Signed JWT per request, valid two minutes        |
| Coupang                     | `coupang`             | HMAC-SHA256 Authorization header                 |
| DiDi                        | `didi`                | Timestamped signature                            |
| Foxit Cloud API             | `fuxin`               | MD5 over request parameters                      |
| HaiGuanJia                  | `hgj`                 | Token exchange plus MD5                          |
| Kingdee                     | `kingdee`             | HMAC                                             |
| Kuaidi100                   | `kuaidi100`           | Signature in a form-encoded body                 |
| Kuaimai ERP                 | `kuaimai`             | Signed with the app secret                       |
| Lingxing                    | `lingxing`            | Token acquisition plus MD5/AES                   |
| Livespace                   | `livespace`           | Fresh token, session ID, and SHA-1 per request   |
| McDonald's China            | `mcdonalds_cn`        | MD5                                              |
| Meituan                     | `meituan`             | Signed form-encoded requests                     |
| Mopinion                    | `mopinion`            | HMAC-SHA256 in `X-Auth-Token`                    |
| mymind                      | `mymind`              | HS256 JWT bound to method and path               |
| Neon Object Storage         | `neon_object_storage` | AWS SigV4, branch-specific endpoint              |
| Oracle Cloud Infrastructure | `oracle_cloud`        | RSA-SHA256                                       |
| Qichacha                    | `qichacha`            | Timestamped MD5 headers                          |
| SF Express                  | `sf_express`          | Signature or short-lived token in a form body    |
| Waffo Pancake               | `waffo`               | RSA-SHA256                                       |
| Wangdian ERP                | `wangdian`            | MD5 plus form-encoded parameters                 |
| Xiaohongshu Store           | `xiaohongshu_store`   | MD5 plus merchant authorization                  |
| Yunbiao                     | `iyunbiao`            | Timestamped MD5 plus session; per-deployment URL |

### Credentials that expire (10)

| Provider             | Service               | Why                                                     |
| -------------------- | --------------------- | ------------------------------------------------------- |
| App Store Connect    | `app_store_connect`   | JWT signed with a private key, valid 20 minutes at most |
| App Store Server API | `app_store_server`    | JWT signed with a private key, valid an hour at most    |
| Apple Notary         | `apple_notary`        | JWT signed with a private key, valid 20 minutes at most |
| Bluesky              | `bluesky`             | Session `accessJwt` expires; needs a refresh            |
| Diffy                | `diffy`               | API key exchanged for a JWT                             |
| Formaloo             | `formaloo`            | Protected endpoints need a JWT made from the API secret |
| Garmin Connect       | `garmin_connect`      | API key exchanged for a short-lived bearer token        |
| Kenjo                | `kenjo`               | API key exchanged for an expiring bearer token          |
| Pi-hole              | `pi_hole`             | Session ID (SID) expires                                |
| Walmart Marketplace  | `walmart_marketplace` | Access token expires after 15 minutes                   |

### Other unsupported auth (9)

| Provider          | Service             | Why                                                          |
| ----------------- | ------------------- | ------------------------------------------------------------ |
| Elevio            | `elevio`            | `x-api-key` header plus `Authorization: Bearer <JWT>`        |
| Feishu Custom Bot | `feishu_custom_bot` | Secret in the webhook URL path                               |
| flomo             | `flomo`             | Secret in the webhook URL path                               |
| Karbon            | `karbon`            | `Authorization: Bearer <token>` plus an `AccessKey` header   |
| Kraken.io         | `kraken_io`         | Two keys nested in a JSON `auth` object                      |
| ShowDoc           | `showdoc`           | Key and token pair in a form-encoded body                    |
| TiDB Cloud        | `tidb`              | HTTP Digest with a key pair                                  |
| WebinarJam        | `webinarjam`        | Key in a form-encoded body                                   |
| Z-API             | `z_api`             | `Client-Token` header plus an instance token in the URL path |

### No usable HTTP API (7)

| Provider           | Service        | Why                                          |
| ------------------ | -------------- | -------------------------------------------- |
| IMAP Mailbox       | `generic_imap` | IMAP is a TCP protocol                       |
| Leina              | `leina`        | No public API                                |
| MQTT               | `mqtt`         | Not HTTP; needs a specific broker's HTTP API |
| NetEase Mail       | `netease_mail` | IMAP/SMTP and an identity-only OAuth API     |
| Tongdaxin          | `tongdaxin`    | Local SDK and a localhost-only endpoint      |
| TOTP Authenticator | `totp`         | No public API                                |
| Z-Library          | `zlibrary`     | Only unofficial docs; no stable base URL     |

### Shut down or unreachable (6)

| Provider        | Service           | Status in December 2026            |
| --------------- | ----------------- | ---------------------------------- |
| Blocknative     | `blocknative`     | API shut down after June 19, 2026  |
| Delighted       | `delighted`       | Service discontinued               |
| FinChina        | `finchina`        | Docs answer HTTP 418               |
| Orbit           | `orbit`           | Docs and API fail with DNS errors  |
| Pivotal Tracker | `pivotal_tracker` | Shut down April 30, 2025           |
| profileAPI      | `profileapi`      | Endpoint now redirects to Truebase |
