# Vertex API Client for Node.js

[![Version](https://img.shields.io/npm/v/@vertexvis/api-client-node.svg)](https://www.npmjs.com/package/@vertexvis/api-client-node)
[![MIT License](https://img.shields.io/github/license/vertexvis/vertex-api-client-node)](https://github.com/Vertexvis/vertex-api-client-node/blob/main/LICENSE)

[TypeDoc Documentation](https://vertexvis.github.io/vertex-api-client-node/)

If you're ready to integrate Vertex into your application, this is the place! For more background on the Vertex platform, start with our [Developer Portal](https://developer.vertex3d.com/).

The Vertex REST API client for Node.js is generated using [`openapi-generator`](https://github.com/OpenAPITools/openapi-generator), so it's always up-to-date. On top of the generated code, we've added a higher-level client and helpers in the `./client` directory.

## Usage

If you're not an existing Vertex customer, [sign up for a free account](https://aws.amazon.com/marketplace/pp/B08PP264Z1?stl=true).

Install the client and export your credentials.

```bash
# Install client
npm install --save @vertexvis/api-client-node

# Export your Vertex REST API client ID and secret
export VERTEX_CLIENT_ID=[YOUR_CLIENT_ID]
export VERTEX_CLIENT_SECRET=[YOUR_CLIENT_SECRET]
```

Then, create a client and start using the Vertex API.

```ts
import { logError, prettyJson, VertexClient } from '@vertexvis/api-client-node';

const main = async () => {
  try {
    // Shown with default values
    const client = await VertexClient.build({
      basePath: 'https://platform.vertexvis.com',
      client: {
        id: process.env.VERTEX_CLIENT_ID,
        secret: process.env.VERTEX_CLIENT_SECRET,
      },
    });

    const getFilesRes = await client.files.getFiles({ pageSize: 1 });

    console.log(prettyJson(getFilesRes.data));
  } catch (error) {
    logError(error, console.error);
  }
};

main();
```

### Authenticate with an API token

Instead of a client ID and secret, you can build a client from an API token, and give it an async `tokenProvider` that returns a new token. Both may be an `OAuth2Token` or a plain Bearer access token string.

```ts
import { VertexClient } from '@vertexvis/api-client-node';

const client = await VertexClient.build({
  // Optional: the first token to use.
  initialToken: process.env.VERTEX_ACCESS_TOKEN,
  // Optional: called for each new token.
  tokenProvider: async () => (await myTokenService.getToken()).accessToken,
  // Optional: how long to wait for tokenProvider, in milliseconds.
  tokenProviderTimeoutMs: 30_000,
});
```

The client uses tokens in this order:

1. `initialToken`, when given, is the first token.
2. `tokenProvider`, when set, supplies every new token, including the first one when there is no `initialToken`. Client credentials are then never used, even when they are set.
3. Otherwise, client credentials (`client`, or `VERTEX_CLIENT_ID` and `VERTEX_CLIENT_SECRET`) supply new tokens, when present.

`build()` fails when it is given none of these.

When it gets new tokens:

- An `OAuth2Token` with `expires_in` is replaced within 10 minutes of its expiry. A string token has no known expiry.
- When an API call returns 401, the client gets one new token and retries the call once. A second 401 fails. This applies to client credentials too.
- A call whose body is a stream, such as a file upload from a `ReadStream`, is not retried after a 401, because a stream cannot be sent twice. The client still gets a new token, and the call fails with an error that says why.
- With no source for a new token, the client keeps using the token it has, and a 401 fails.
- Concurrent calls that need a new token share a single request for it.
- When `tokenProvider` rejects, returns an empty token or does not answer within `tokenProviderTimeoutMs` (30 seconds by default), the call fails with an error that says so.

## Local Development

`nvm use` will select a known compatible node.js version from `.nvmrc`. corepack and Yarn 4 are expected to be installed. If Corepack is missing, see https://yarnpkg.com/corepack for using it to manage Yarn versions.

```bash
corepack enable

# Install dependencies
yarn install --immutable

# Transpile TypeScript to JavaScript
yarn build

# Build, run tests, and verify the generated client
yarn verify

# Format code
yarn format
```

## Publishing

```bash
# Generate latest
yarn generate

# Generate using latest OpenAPI spec, version, and open GitHub PR
yarn push:version [patch|minor|major (default: patch)]
```
