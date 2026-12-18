import {
  AxiosError,
  AxiosHeaders,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios';
import { Readable } from 'stream';

import { OAuth2Token } from '../../index';
import * as utils from '../utils';
import { BuildReq, VertexClient } from '../vertex-client';

const BasePath = 'https://platform.example.com';
const Unauthorized = {
  errors: [{ status: '401', code: 'Unauthorized', title: 'Unauthorized' }],
};

interface Recorded {
  readonly url: string;
  readonly method: string;
  readonly authorization?: string;
  readonly body?: unknown;
}

interface Reply {
  readonly status: number;
  readonly data?: unknown;
}

type Responder = (req: Recorded) => Reply | Promise<Reply>;

interface FakeServer {
  readonly adapter: (
    config: InternalAxiosRequestConfig
  ) => Promise<AxiosResponse>;
  readonly api: () => Recorded[];
  readonly token: () => Recorded[];
}

function isTokenUrl(url: string): boolean {
  return url.endsWith('/oauth2/token');
}

function ccToken(n: number, expiresIn = 3600): OAuth2Token {
  return {
    access_token: `cc-${n}`,
    token_type: 'bearer',
    account_id: 'account',
    expires_in: expiresIn,
    scopes: [],
  };
}

/**
 * A fake HTTP layer. The token endpoint answers with numbered
 * client-credentials tokens; API calls answer with `respond`.
 */
function fakeServer(
  respond: Responder = () => ({ status: 200, data: { data: [] } }),
  respondToken?: Responder
): FakeServer {
  const requests: Recorded[] = [];
  let tokens = 0;

  const adapter = async (
    config: InternalAxiosRequestConfig
  ): Promise<AxiosResponse> => {
    const auth = AxiosHeaders.from(config.headers).get('Authorization');
    const req: Recorded = {
      url: config.url ?? '',
      method: (config.method ?? '').toUpperCase(),
      authorization: typeof auth === 'string' ? auth : undefined,
      body: config.data,
    };
    requests.push(req);

    const reply = isTokenUrl(req.url)
      ? respondToken
        ? await respondToken(req)
        : { status: 200, data: ccToken(++tokens) }
      : await respond(req);
    const response = {
      status: reply.status,
      statusText: String(reply.status),
      headers: {},
      config,
      data: reply.data ?? {},
      request: {},
    } as AxiosResponse;
    if (reply.status >= 400) {
      throw new AxiosError(
        `Request failed with status code ${reply.status}`,
        AxiosError.ERR_BAD_REQUEST,
        config,
        {},
        response
      );
    }
    return response;
  };

  return {
    adapter,
    api: () => requests.filter((r) => !isTokenUrl(r.url)),
    token: () => requests.filter((r) => isTokenUrl(r.url)),
  };
}

/** Answers 401 to every request that carries one of `rejected`. */
function rejectTokens(...rejected: string[]): Responder {
  return (req) =>
    rejected.some((t) => req.authorization === `Bearer ${t}`)
      ? { status: 401, data: Unauthorized }
      : { status: 200, data: { data: [] } };
}

function countingProvider(
  ...tokens: (OAuth2Token | string)[]
): jest.Mock<Promise<OAuth2Token | string>, []> {
  let i = 0;
  return jest.fn(() =>
    Promise.resolve(tokens[Math.min(i++, tokens.length - 1)])
  );
}

function delayed<T>(ms: number, value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

interface ClientError {
  readonly message: string;
  readonly cause?: unknown;
  readonly response?: { readonly status: number };
  readonly vertexError?: { readonly status: number };
  readonly vertexErrorMessage?: string;
}

function rejection(p: Promise<unknown>): Promise<ClientError> {
  return p.then(
    () => {
      throw new Error('Expected a rejection.');
    },
    (e: ClientError) => e
  );
}

function build(server: FakeServer, args: BuildReq = {}): Promise<VertexClient> {
  return VertexClient.build({
    basePath: BasePath,
    axiosOptions: { adapter: server.adapter },
    ...args,
  });
}

function getFiles(client: VertexClient): Promise<unknown> {
  return client.files.getFiles({ pageSize: 1 });
}

const savedEnv = { ...process.env };
let clockMs = 0;

beforeEach(() => {
  delete process.env.VERTEX_CLIENT_ID;
  delete process.env.VERTEX_CLIENT_SECRET;
  clockMs = 1_700_000_000_000;
  jest.spyOn(utils, 'nowEpochMs').mockImplementation(() => clockMs);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  process.env = { ...savedEnv };
  jest.restoreAllMocks();
});

describe('token only', () => {
  it('uses a string token as the Bearer token without client credentials', async () => {
    const server = fakeServer();
    const client = await build(server, { initialToken: 'str-token' });

    await getFiles(client);

    expect(server.token()).toHaveLength(0);
    expect(server.api()[0].authorization).toBe('Bearer str-token');
    expect(client.token.access_token).toBe('str-token');
  });

  it('uses an OAuth2Token object as the Bearer token without client credentials', async () => {
    const server = fakeServer();
    const client = await build(server, { initialToken: ccToken(7) });

    await getFiles(client);

    expect(server.token()).toHaveLength(0);
    expect(server.api()[0].authorization).toBe('Bearer cc-7');
  });

  it('never refreshes a string token before a request, even much later', async () => {
    const server = fakeServer();
    const client = await build(server, { initialToken: 'str-token' });

    clockMs += 24 * 60 * 60 * 1000;
    await getFiles(client);

    expect(server.token()).toHaveLength(0);
    expect(server.api()[0].authorization).toBe('Bearer str-token');
  });

  it('keeps using the token when it nears expiry and there is no source', async () => {
    const server = fakeServer();
    const client = await build(server, { initialToken: ccToken(1, 60) });

    await getFiles(client);

    expect(server.token()).toHaveLength(0);
    expect(server.api()[0].authorization).toBe('Bearer cc-1');
  });

  it('fails a 401 with a clear error when there is no token source', async () => {
    const server = fakeServer(rejectTokens('str-token'));
    const client = await build(server, { initialToken: 'str-token' });

    const error = await rejection(getFiles(client));

    expect(server.api()).toHaveLength(1);
    expect(error.response?.status).toBe(401);
    expect(error.vertexError?.status).toBe(401);
    expect(error.vertexErrorMessage).toMatch(
      /^Unauthorized, and no token source to refresh\.\nGET /
    );
  });

  it('rejects an empty initialToken', async () => {
    const server = fakeServer();

    await expect(build(server, { initialToken: '  ' })).rejects.toThrow(
      'initialToken must be a non-empty string'
    );
  });
});

describe('token plus tokenProvider', () => {
  it('uses initialToken first without calling the provider at build', async () => {
    const server = fakeServer();
    const provider = countingProvider('provided');
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: provider,
    });

    expect(provider).toHaveBeenCalledTimes(0);
    await getFiles(client);
    expect(server.api()[0].authorization).toBe('Bearer initial');
  });

  it('refreshes from the provider before a known expiry', async () => {
    const server = fakeServer();
    const provider = countingProvider('provided');
    const client = await build(server, {
      initialToken: ccToken(1, 900),
      tokenProvider: provider,
    });

    await getFiles(client);
    expect(provider).toHaveBeenCalledTimes(0);

    clockMs += 6 * 60 * 1000;
    await getFiles(client);

    expect(provider).toHaveBeenCalledTimes(1);
    expect(server.api().map((r) => r.authorization)).toEqual([
      'Bearer cc-1',
      'Bearer provided',
    ]);
  });

  it('refreshes from the provider after a 401 and retries once', async () => {
    const server = fakeServer(rejectTokens('initial'));
    const provider = countingProvider('provided');
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: provider,
    });

    await getFiles(client);

    expect(provider).toHaveBeenCalledTimes(1);
    expect(server.api().map((r) => r.authorization)).toEqual([
      'Bearer initial',
      'Bearer provided',
    ]);
    expect(client.token.access_token).toBe('provided');
  });
});

describe('tokenProvider only', () => {
  it('calls the provider at build for the first token', async () => {
    const server = fakeServer();
    const provider = countingProvider('first');
    const client = await build(server, { tokenProvider: provider });

    expect(provider).toHaveBeenCalledTimes(1);
    await getFiles(client);
    expect(server.api()[0].authorization).toBe('Bearer first');
    expect(server.token()).toHaveLength(0);
  });

  it('refreshes an OAuth2Token from the provider before its expiry', async () => {
    const server = fakeServer();
    const provider = countingProvider(
      { ...ccToken(0, 900), access_token: 'p-1' },
      { ...ccToken(0, 900), access_token: 'p-2' }
    );
    const client = await build(server, { tokenProvider: provider });

    clockMs += 6 * 60 * 1000;
    await getFiles(client);

    expect(provider).toHaveBeenCalledTimes(2);
    expect(server.api()[0].authorization).toBe('Bearer p-2');
  });
});

describe('tokenProvider with client credentials also present', () => {
  it('never uses client credentials, from client or the environment', async () => {
    process.env.VERTEX_CLIENT_ID = 'env-id';
    process.env.VERTEX_CLIENT_SECRET = 'env-secret';
    const server = fakeServer(rejectTokens('p-2'));
    const provider = countingProvider(
      { ...ccToken(0, 900), access_token: 'p-1' },
      { ...ccToken(0, 900), access_token: 'p-2' },
      'p-3'
    );
    const client = await build(server, {
      client: { id: 'id', secret: 'secret' },
      tokenProvider: provider,
    });

    clockMs += 6 * 60 * 1000;
    await getFiles(client);

    expect(provider).toHaveBeenCalledTimes(3);
    expect(server.token()).toHaveLength(0);
    expect(server.api().map((r) => r.authorization)).toEqual([
      'Bearer p-2',
      'Bearer p-3',
    ]);
  });
});

describe('tokenProvider failure', () => {
  const failures: [string, () => Promise<OAuth2Token | string>, RegExp][] = [
    [
      'rejects',
      () => Promise.reject(new Error('boom')),
      /^tokenProvider failed: boom$/,
    ],
    [
      'returns an empty string',
      () => Promise.resolve(''),
      /^tokenProvider failed: it returned an invalid token\.$/,
    ],
    [
      'returns an object with no access_token',
      () => Promise.resolve({} as OAuth2Token),
      /^tokenProvider failed: it returned an invalid token\.$/,
    ],
  ];

  it.each(failures)(
    'fails build with a clear error when the provider %s',
    async (_name, failing, message) => {
      const server = fakeServer();
      const provider = jest.fn(failing);

      await expect(build(server, { tokenProvider: provider })).rejects.toThrow(
        message
      );
      expect(provider).toHaveBeenCalledTimes(1);
      expect(server.api()).toHaveLength(0);
    }
  );

  it.each(failures)(
    'fails a refresh after a 401 with a clear error when the provider %s',
    async (_name, failing, message) => {
      const server = fakeServer(rejectTokens('initial'));
      const provider = jest.fn(failing);
      const client = await build(server, {
        initialToken: 'initial',
        tokenProvider: provider,
      });

      await expect(getFiles(client)).rejects.toThrow(message);
      expect(provider).toHaveBeenCalledTimes(1);
      expect(server.api()).toHaveLength(1);
    }
  );

  it('keeps the cause of a provider rejection', async () => {
    const server = fakeServer();
    const cause = new Error('boom');

    const error = await rejection(
      build(server, { tokenProvider: () => Promise.reject(cause) })
    );

    expect(error.cause).toBe(cause);
  });

  it('fails a refresh before expiry with a clear error when the provider rejects', async () => {
    const server = fakeServer();
    const provider = jest.fn(() => Promise.reject(new Error('boom')));
    const client = await build(server, {
      initialToken: ccToken(1, 60),
      tokenProvider: provider,
    });

    await expect(getFiles(client)).rejects.toThrow(
      'tokenProvider failed: boom'
    );
    expect(server.api()).toHaveLength(0);
  });
});

describe('tokenProvider timeout', () => {
  const never = (): Promise<string> => new Promise<string>(() => undefined);

  it('fails build after 30 seconds by default', async () => {
    const realSetTimeout = global.setTimeout;
    const delays: number[] = [];
    jest.spyOn(global, 'setTimeout').mockImplementation(((
      fn: () => void,
      ms?: number
    ) => {
      delays.push(ms ?? 0);
      return realSetTimeout(fn, ms === 30_000 ? 0 : ms);
    }) as typeof setTimeout);
    const server = fakeServer();

    const error = await rejection(build(server, { tokenProvider: never }));

    expect(delays).toContain(30_000);
    expect(error.message).toBe('tokenProvider timed out after 30000 ms.');
  });

  it('fails parallel refreshes after the custom tokenProviderTimeoutMs', async () => {
    const server = fakeServer(rejectTokens('initial'));
    const provider = jest.fn(never);
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: provider,
      tokenProviderTimeoutMs: 50,
    });

    const errors = await Promise.all(
      [1, 2, 3].map(() => rejection(getFiles(client)))
    );

    expect(provider).toHaveBeenCalledTimes(1);
    errors.forEach((e) =>
      expect(e.message).toBe('tokenProvider timed out after 50 ms.')
    );
  });

  it('tries the provider again on the next request after a timeout', async () => {
    const server = fakeServer(rejectTokens('initial'));
    const provider = jest
      .fn<Promise<string>, []>()
      .mockImplementationOnce(never)
      .mockImplementationOnce(() => Promise.resolve('fresh'));
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: provider,
      tokenProviderTimeoutMs: 50,
    });

    await expect(getFiles(client)).rejects.toThrow('timed out');
    await getFiles(client);

    expect(provider).toHaveBeenCalledTimes(2);
    expect(client.token.access_token).toBe('fresh');
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects a tokenProviderTimeoutMs of %p',
    async (ms) => {
      const server = fakeServer();

      await expect(
        build(server, { tokenProvider: never, tokenProviderTimeoutMs: ms })
      ).rejects.toThrow('tokenProviderTimeoutMs must be a positive number.');
    }
  );

  it('ignores a provider result that arrives after the timeout', async () => {
    const server = fakeServer();
    let resolveLate: (t: string) => void = () => undefined;
    const provider = jest.fn(
      () => new Promise<string>((resolve) => (resolveLate = resolve))
    );

    await expect(
      build(server, { tokenProvider: provider, tokenProviderTimeoutMs: 10 })
    ).rejects.toThrow('tokenProvider timed out after 10 ms.');
    resolveLate('late');
    await Promise.resolve();

    expect(server.api()).toHaveLength(0);
  });
});

describe('concurrent refresh', () => {
  it('shares one refresh among parallel requests on an expiring token', async () => {
    const server = fakeServer();
    const provider = jest.fn(() => delayed(20, 'fresh'));
    const client = await build(server, {
      initialToken: ccToken(1, 60),
      tokenProvider: provider,
    });

    await Promise.all([1, 2, 3, 4, 5].map(() => getFiles(client)));

    expect(provider).toHaveBeenCalledTimes(1);
    expect(server.api()).toHaveLength(5);
    server.api().forEach((r) => expect(r.authorization).toBe('Bearer fresh'));
  });

  it('shares one refresh among parallel requests that each get a 401', async () => {
    const server = fakeServer(rejectTokens('stale'));
    const provider = jest.fn(() => delayed(20, 'fresh'));
    const client = await build(server, {
      initialToken: 'stale',
      tokenProvider: provider,
    });

    await Promise.all([1, 2, 3, 4, 5].map(() => getFiles(client)));

    expect(provider).toHaveBeenCalledTimes(1);
    expect(server.api()).toHaveLength(10);
  });

  it('does not refresh again for a 401 that arrives after a refresh finished', async () => {
    let releaseSlow: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (releaseSlow = resolve));
    const server = fakeServer(async (req) => {
      if (req.authorization === 'Bearer stale') {
        if (req.url.includes('slow')) await slow;
        return { status: 401, data: Unauthorized };
      }
      return { status: 200, data: { data: [] } };
    });
    const provider = countingProvider('fresh', 'fresher');
    const client = await build(server, {
      initialToken: 'stale',
      tokenProvider: provider,
    });

    const slowCall = client.files.getFile({ id: 'slow' });
    await getFiles(client);
    releaseSlow();
    await slowCall;

    expect(provider).toHaveBeenCalledTimes(1);
    expect(server.api().map((r) => r.authorization)).toEqual([
      'Bearer stale',
      'Bearer stale',
      'Bearer fresh',
      'Bearer fresh',
    ]);
  });
});

describe('second 401 after the retry', () => {
  it('fails with a clear error and no further retries', async () => {
    const server = fakeServer(() => ({ status: 401, data: Unauthorized }));
    const provider = countingProvider('p-1', 'p-2', 'p-3');
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: provider,
    });

    const error = await rejection(getFiles(client));

    expect(server.api()).toHaveLength(2);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(error.response?.status).toBe(401);
    expect(error.vertexError?.status).toBe(401);
    expect(error.vertexErrorMessage).toMatch(
      /^Unauthorized after one token refresh and retry\.\nGET /
    );
  });
});

describe('stream request body', () => {
  it('refreshes but does not retry, and says why', async () => {
    const server = fakeServer(rejectTokens('initial'));
    const provider = countingProvider('fresh');
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: provider,
    });

    const error = await rejection(
      client.files.uploadFile({ id: 'f', body: Readable.from(['abc']) })
    );

    expect(server.api()).toHaveLength(1);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(client.token.access_token).toBe('fresh');
    expect(error.response?.status).toBe(401);
    expect(error.vertexErrorMessage).toMatch(
      /^Unauthorized, and not retried: a stream request body cannot be resent\./
    );
  });

  it('retries a Buffer body after a 401', async () => {
    const server = fakeServer(rejectTokens('initial'));
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: countingProvider('fresh'),
    });

    await client.files.uploadFile({ id: 'f', body: Buffer.from('abc') });

    expect(server.api()).toHaveLength(2);
    expect(server.api()[1].authorization).toBe('Bearer fresh');
  });

  it('retries a JSON body after a 401 with the same body', async () => {
    const server = fakeServer(rejectTokens('initial'));
    const client = await build(server, {
      initialToken: 'initial',
      tokenProvider: countingProvider('fresh'),
    });

    await client.files.createFile({
      createFileRequest: {
        data: { type: 'file', attributes: { name: 'a.txt' } },
      },
    });

    const [first, second] = server.api();
    expect(second.method).toBe('POST');
    expect(second.body).toEqual(first.body);
  });
});

describe('existing client-credentials path', () => {
  it('builds exactly as the README example does', async () => {
    const server = fakeServer();
    const client = await build(server, {
      client: { id: 'id', secret: 'secret' },
    });

    await getFiles(client);

    expect(server.token()).toHaveLength(1);
    expect(String(server.token()[0].body)).toContain(
      'grant_type=client_credentials'
    );
    expect(server.api()[0].authorization).toBe('Bearer cc-1');
  });

  it('reads credentials from the environment', async () => {
    process.env.VERTEX_CLIENT_ID = 'env-id';
    process.env.VERTEX_CLIENT_SECRET = 'env-secret';
    const server = fakeServer();
    const client = await build(server);

    await getFiles(client);

    expect(server.token()).toHaveLength(1);
    expect(server.api()[0].authorization).toBe('Bearer cc-1');
  });

  it('refreshes through the token endpoint before expiry', async () => {
    const server = fakeServer();
    const client = await build(server, {
      client: { id: 'id', secret: 'secret' },
    });

    clockMs += 51 * 60 * 1000;
    await getFiles(client);

    expect(server.token()).toHaveLength(2);
    expect(server.api()[0].authorization).toBe('Bearer cc-2');
  });

  it('refreshes through the token endpoint after a 401 and retries once', async () => {
    const server = fakeServer(rejectTokens('cc-1'));
    const client = await build(server, {
      client: { id: 'id', secret: 'secret' },
    });

    await getFiles(client);

    expect(server.token()).toHaveLength(2);
    expect(server.api().map((r) => r.authorization)).toEqual([
      'Bearer cc-1',
      'Bearer cc-2',
    ]);
  });

  it('does not retry a 401 from the token endpoint itself', async () => {
    const server = fakeServer(undefined, () => ({
      status: 401,
      data: Unauthorized,
    }));

    const error = await rejection(
      build(server, { client: { id: 'id', secret: 'bad' } })
    );

    expect(server.token()).toHaveLength(1);
    expect(error.response?.status).toBe(401);
  });
});

describe('no token source at all', () => {
  it('fails build with an error naming all three options', async () => {
    const server = fakeServer();

    await expect(build(server)).rejects.toThrow(
      /client credentials .*initialToken or a tokenProvider/
    );
    expect(server.api()).toHaveLength(0);
    expect(server.token()).toHaveLength(0);
  });

  it('counts a client with only an id as no credentials', async () => {
    const server = fakeServer();

    await expect(build(server, { client: { id: 'id' } })).rejects.toThrow(
      /initialToken or a tokenProvider/
    );
  });
});
