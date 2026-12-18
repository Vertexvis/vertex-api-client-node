import axios, {
  AxiosError,
  AxiosInstance,
  AxiosRequestConfig,
  AxiosResponse,
} from 'axios';

import {
  AccountsApi,
  ApplicationsApi,
  BatchesApi,
  CollaborationContextsApi,
  Configuration,
  DocumentsApi,
  ExportsApi,
  FilesApi,
  GeometrySetsApi,
  HitsApi,
  Oauth2Api,
  OAuth2Token,
  PartRenditionsApi,
  PartRevisionInstancesApi,
  PartRevisionsApi,
  PartsApi,
  PermissionGrantsApi,
  PropertyEntriesApi,
  SceneAlterationsApi,
  SceneAnnotationsApi,
  SceneItemOverridesApi,
  SceneItemsApi,
  ScenesApi,
  SceneSynchronizationsApi,
  SceneViewsApi,
  SceneViewStatesApi,
  SearchSessionsApi,
  StreamKeysApi,
  TranslationInspectionsApi,
  UsersApi,
  WebhookSubscriptionsApi,
} from '../index';
import {
  BasePath,
  createToken,
  isFailure,
  nowEpochMs,
  prettyJson,
} from './index';
import { version } from './version';

/**
 * Static `build` function arguments.
 */
export interface BuildReq {
  /**
   * A {@link AxiosRequestConfig}. For example, to use HTTP keep-alive,
   *
   *  * @example
   * ```typescript
   * import { Agent } from 'https';from '@vertexvis/api-client-node';
   *
   * const main = async () => {
   *   const client = await VertexClient.build({
   *     axiosOptions: { httpsAgent: new Agent({ keepAlive: true }) }
   *   });
   * };
   *
   * main();
   * ```
   *
   * @see {@link https://github.com/axios/axios#request-config|Axios request config} for details.
   */
  readonly axiosOptions?: AxiosRequestConfig;

  /** Base path to use, @see {@link BasePath}. */
  readonly basePath?: BasePath;

  /**
   * Your Vertex API client ID and secret. Defaults to the
   * `VERTEX_CLIENT_ID` and `VERTEX_CLIENT_SECRET` environment variables.
   * Ignored when `tokenProvider` is set.
   */
  readonly client?: {
    readonly id?: string;
    readonly secret?: string;
  };

  /**
   * The first token to use, either an {@link OAuth2Token} or a Bearer access
   * token string. A string token has no known expiry, so it is only replaced
   * after an API call returns 401. When given, it is used before any token
   * from `tokenProvider` or client credentials.
   */
  readonly initialToken?: OAuth2Token | string;

  /**
   * An async function that returns a new token, either an
   * {@link OAuth2Token} or a Bearer access token string. When set, the client
   * gets every new token from it and never uses client credentials. It is
   * called for the first token when `initialToken` is not given, before a
   * known expiry, and once after an API call returns 401.
   *
   * @example
   * ```typescript
   * const client = await VertexClient.build({
   *   tokenProvider: async () => (await myTokenService.getToken()).accessToken,
   * });
   * ```
   */
  readonly tokenProvider?: TokenProvider;

  /**
   * How long to wait for `tokenProvider` before failing the API call, in
   * milliseconds. Defaults to 30000. The provider's own work is not cancelled,
   * and a result that arrives late is ignored.
   */
  readonly tokenProviderTimeoutMs?: number;
}

/**
 * An async function that returns a new token for {@link VertexClient}.
 */
export type TokenProvider = () => Promise<OAuth2Token | string>;

/**
 * {@link VertexClient} constructor arguments.
 */
interface CtorReq {
  readonly auth: Oauth2Api;
  readonly axiosInst: AxiosInstance;
  readonly basePath: string;
  readonly fetchToken?: () => Promise<OAuth2Token | string>;
  readonly token: OAuth2Token | string;
}

type RetryableConfig = AxiosRequestConfig & { _vertexTokenRetried?: boolean };

const TenMinsInMs = 600_000;
const SecToMs = 1000;
const DefaultTokenProviderTimeoutMs = 30_000;
const TokenPath = '/oauth2/token';

/**
 * The official API client for Vertex's API.
 *
 * @example
 * ```typescript
 * import {
 *   logError,
 *   prettyJson,
 *   VertexClient,
 * } from '@vertexvis/api-client-node';
 *
 * const main = async () => {
 *   try {
 *     // Shown with default values
 *     const client = await VertexClient.build({
 *       basePath: 'https://platform.vertexvis.com',
 *       client: {
 *         id: process.env.VERTEX_CLIENT_ID,
 *         secret: process.env.VERTEX_CLIENT_SECRET,
 *       },
 *     });
 *
 *     const getFilesRes = await client.files.getFiles({ pageSize: 1 });
 *
 *     console.log(prettyJson(getFilesRes.data));
 *   } catch (error) {
 *     logError(error, console.error);
 *   }
 * };
 *
 * main();
 * ```
 *
 * @see {@link https://developer.vertex3d.com/docs/guides|Developer Guides} to get started.
 */
export class VertexClient {
  public accounts: AccountsApi;
  public applications: ApplicationsApi;
  public batches: BatchesApi;
  public collaborationContexts: CollaborationContextsApi;
  public documents: DocumentsApi;
  public exports: ExportsApi;
  public files: FilesApi;
  public geometrySets: GeometrySetsApi;
  public hits: HitsApi;
  public oAuth2: Oauth2Api;
  public partRenditions: PartRenditionsApi;
  public partRevisions: PartRevisionsApi;
  public partRevisionInstances: PartRevisionInstancesApi;
  public parts: PartsApi;
  public permissionGrantsApi: PermissionGrantsApi;
  public propertyEntries: PropertyEntriesApi;
  public sceneAlterations: SceneAlterationsApi;
  public sceneAnnotations: SceneAnnotationsApi;
  public sceneItemOverrides: SceneItemOverridesApi;
  public sceneItems: SceneItemsApi;
  public scenes: ScenesApi;
  public sceneSynchronizations: SceneSynchronizationsApi;
  public sceneViews: SceneViewsApi;
  public sceneViewStates: SceneViewStatesApi;
  public searchSessions: SearchSessionsApi;
  public streamKeys: StreamKeysApi;
  public translationInspections: TranslationInspectionsApi;
  public users: UsersApi;
  public webhookSubscriptions: WebhookSubscriptionsApi;

  public axiosInstance: AxiosInstance;
  public config: Configuration;
  public token: OAuth2Token;

  private tokenExpiresAtMs?: number;
  private readonly fetchToken?: () => Promise<OAuth2Token | string>;
  private refreshing?: Promise<string>;

  private constructor({
    auth,
    axiosInst,
    basePath,
    fetchToken,
    token,
  }: CtorReq) {
    this.oAuth2 = auth;
    this.fetchToken = fetchToken;
    this.token = this.acceptToken(token);
    this.config = new Configuration({
      accessToken: this.accessTokenRefresher,
      basePath,
    });
    this.axiosInstance = axiosInst;
    axiosInst.interceptors.response.use(
      (response) => response,
      this.retryOnUnauthorized
    );
    this.accounts = new AccountsApi(this.config, undefined, axiosInst);
    this.applications = new ApplicationsApi(this.config, undefined, axiosInst);
    this.batches = new BatchesApi(this.config, undefined, axiosInst);
    this.collaborationContexts = new CollaborationContextsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.documents = new DocumentsApi(this.config, undefined, axiosInst);
    this.exports = new ExportsApi(this.config, undefined, axiosInst);
    this.files = new FilesApi(this.config, undefined, axiosInst);
    this.geometrySets = new GeometrySetsApi(this.config, undefined, axiosInst);
    this.hits = new HitsApi(this.config, undefined, axiosInst);
    this.partRenditions = new PartRenditionsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.partRevisions = new PartRevisionsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.partRevisionInstances = new PartRevisionInstancesApi(
      this.config,
      undefined,
      axiosInst
    );
    this.parts = new PartsApi(this.config, undefined, axiosInst);
    this.permissionGrantsApi = new PermissionGrantsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.propertyEntries = new PropertyEntriesApi(
      this.config,
      undefined,
      axiosInst
    );
    this.sceneAlterations = new SceneAlterationsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.sceneAnnotations = new SceneAnnotationsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.sceneItemOverrides = new SceneItemOverridesApi(
      this.config,
      undefined,
      axiosInst
    );
    this.sceneItems = new SceneItemsApi(this.config, undefined, axiosInst);
    this.scenes = new ScenesApi(this.config, undefined, axiosInst);
    this.sceneSynchronizations = new SceneSynchronizationsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.sceneViews = new SceneViewsApi(this.config, undefined, axiosInst);
    this.sceneViewStates = new SceneViewStatesApi(
      this.config,
      undefined,
      axiosInst
    );
    this.searchSessions = new SearchSessionsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.streamKeys = new StreamKeysApi(this.config, undefined, axiosInst);
    this.translationInspections = new TranslationInspectionsApi(
      this.config,
      undefined,
      axiosInst
    );
    this.users = new UsersApi(this.config, undefined, axiosInst);
    this.webhookSubscriptions = new WebhookSubscriptionsApi(
      this.config,
      undefined,
      axiosInst
    );
  }

  /**
   * Build a VertexClient.
   *
   * The client needs at least one of: client credentials (from `client` or
   * the environment), `initialToken` or `tokenProvider`. It uses tokens in
   * this order:
   *
   * 1. `initialToken`, when given, is the first token.
   * 2. `tokenProvider`, when set, supplies every new token. Client
   *    credentials are then never used.
   * 3. Otherwise, client credentials supply new tokens, when present.
   *
   * The client gets a new token within 10 minutes of a known expiry. When an
   * API call returns 401, it gets one new token and retries the call once; a
   * second 401 fails. A call whose body is a stream is not retried, because
   * the stream cannot be sent twice. With no source for a new token, a 401
   * fails.
   *
   * @param args - {@link BuildReq}.
   */
  public static build = async (args?: BuildReq): Promise<VertexClient> => {
    if (typeof window !== 'undefined') {
      throw new Error(
        '@vertexvis/api-client-node is not supported in browser environments. ' +
          'For details on how your application should communicate with the ' +
          'Vertex platform, visit https://developer.vertex3d.com/docs/guides/platform-architecture.'
      );
    }

    const basePath = args?.basePath
      ? args?.basePath.endsWith('/')
        ? args?.basePath.slice(0, -1)
        : args?.basePath
      : `https://platform.vertexvis.com`;
    const axiosInst = axios.create({
      headers: { 'user-agent': `vertex-api-client-node/${version}` },
      ...createAxiosOptions(args?.axiosOptions),
    });

    axiosInst.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.isAxiosError && error?.response?.config) {
          const r = error.response;
          const c = r.config;
          const m = c.method ? c.method.toUpperCase() : 'undefined';
          const octetStream =
            c.headers['Content-Type'] === 'application/octet-stream';
          if (isFailure(r.data)) {
            error.vertexError = {
              method: m,
              req: octetStream ? undefined : c.data,
              res: r.data,
              status: r.status,
              url: c.url,
            };
          }
          error.vertexErrorMessage = `${m} '${c.url}' error.\n${
            c.data && !octetStream ? `Req: ${c.data}\n` : ''
          }Res: ${prettyJson(r.data)}`;
        }
        return Promise.reject(error);
      }
    );

    const tokenProvider = args?.tokenProvider;
    const id = args?.client?.id ?? process?.env?.VERTEX_CLIENT_ID;
    const secret = args?.client?.secret ?? process?.env?.VERTEX_CLIENT_SECRET;
    const useCredentials = !tokenProvider && Boolean(id) && Boolean(secret);
    const tokenProviderTimeoutMs =
      args?.tokenProviderTimeoutMs ?? DefaultTokenProviderTimeoutMs;
    if (args?.initialToken === undefined && !tokenProvider && !useCredentials) {
      throw new Error(
        'VertexClient.build needs client credentials (client.id and ' +
          'client.secret, or VERTEX_CLIENT_ID and VERTEX_CLIENT_SECRET), an ' +
          'initialToken or a tokenProvider.'
      );
    }
    if (args?.initialToken !== undefined && !isValidToken(args.initialToken)) {
      throw new Error(
        'initialToken must be a non-empty string or have a non-empty access_token.'
      );
    }
    if (
      !(tokenProviderTimeoutMs > 0) ||
      !Number.isFinite(tokenProviderTimeoutMs)
    ) {
      throw new Error('tokenProviderTimeoutMs must be a positive number.');
    }

    const auth = new Oauth2Api(
      new Configuration({
        basePath,
        username: useCredentials ? id : undefined,
        password: useCredentials ? secret : undefined,
      }),
      basePath,
      axiosInst
    );

    const fetchToken = tokenProvider
      ? createProviderFetch(tokenProvider, tokenProviderTimeoutMs)
      : useCredentials
        ? () => createToken(auth)
        : undefined;

    const token =
      args?.initialToken ??
      (await (fetchToken as () => Promise<OAuth2Token | string>)());

    return new VertexClient({ auth, axiosInst, basePath, fetchToken, token });
  };

  private accessTokenRefresher = (): Promise<string> => {
    const expiresAtMs = this.tokenExpiresAtMs;
    const tokenValid =
      expiresAtMs === undefined || nowEpochMs() + TenMinsInMs < expiresAtMs;
    if (tokenValid || !this.fetchToken) {
      return Promise.resolve(this.token.access_token);
    }

    return this.refreshToken(this.token.access_token);
  };

  private acceptToken(token: OAuth2Token | string): OAuth2Token {
    const t: OAuth2Token =
      typeof token === 'string'
        ? ({ access_token: token, token_type: 'bearer' } as OAuth2Token)
        : token;
    this.tokenExpiresAtMs =
      typeof t.expires_in === 'number' && Number.isFinite(t.expires_in)
        ? nowEpochMs() + t.expires_in * SecToMs
        : undefined;
    return t;
  }

  /**
   * Get a new token, sharing one fetch between concurrent callers. When the
   * token has already changed since `staleAccessToken` was used, the current
   * token is returned without fetching again.
   */
  private refreshToken = (staleAccessToken: string): Promise<string> => {
    if (this.token.access_token !== staleAccessToken) {
      return Promise.resolve(this.token.access_token);
    }
    const fetchToken = this.fetchToken;
    if (!fetchToken) {
      return Promise.reject(new Error('No token source to refresh.'));
    }
    if (!this.refreshing) {
      console.log('Refreshing access token');
      this.refreshing = fetchToken()
        .then((token) => {
          this.token = this.acceptToken(token);
          return this.token.access_token;
        })
        .finally(() => {
          this.refreshing = undefined;
        });
    }
    return this.refreshing;
  };

  private retryOnUnauthorized = async (
    error: AxiosError
  ): Promise<AxiosResponse> => {
    const config = error?.config as RetryableConfig | undefined;
    if (
      !error?.isAxiosError ||
      error.response?.status !== 401 ||
      !config ||
      isTokenRequest(config.url)
    ) {
      throw error;
    }

    if (config._vertexTokenRetried) {
      throw withCause(error, 'Unauthorized after one token refresh and retry');
    }
    if (!this.fetchToken) {
      throw withCause(error, 'Unauthorized, and no token source to refresh');
    }

    const stale = bearerToken(config) ?? this.token.access_token;
    const fresh = await this.refreshToken(stale);

    if (isStream(config.data)) {
      throw withCause(
        error,
        'Unauthorized, and not retried: a stream request body cannot be resent'
      );
    }

    return this.axiosInstance.request({
      ...config,
      _vertexTokenRetried: true,
      headers: {
        ...toPlainHeaders(config.headers),
        Authorization: `Bearer ${fresh}`,
      },
    } as RetryableConfig);
  };
}

function createProviderFetch(
  provider: TokenProvider,
  timeoutMs: number
): () => Promise<OAuth2Token | string> {
  return async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () =>
          reject(new Error(`tokenProvider timed out after ${timeoutMs} ms.`)),
        timeoutMs
      );
      if (typeof timer.unref === 'function') timer.unref();
    });

    try {
      const token = await Promise.race([callProvider(provider), timeout]);
      if (!isValidToken(token)) {
        throw new Error('tokenProvider failed: it returned an invalid token.');
      }
      return token;
    } finally {
      clearTimeout(timer);
    }
  };
}

async function callProvider(
  provider: TokenProvider
): Promise<OAuth2Token | string> {
  try {
    return await provider();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw Object.assign(new Error(`tokenProvider failed: ${message}`), {
      cause: e,
    });
  }
}

function isValidToken(token: unknown): token is OAuth2Token | string {
  if (typeof token === 'string') return token.trim().length > 0;
  if (token === null || typeof token !== 'object') return false;
  const accessToken = (token as { access_token?: unknown }).access_token;
  return typeof accessToken === 'string' && accessToken.trim().length > 0;
}

function isTokenRequest(url?: string): boolean {
  if (!url) return false;
  return url.split('?')[0].endsWith(TokenPath);
}

function isStream(data: unknown): boolean {
  return (
    data !== null &&
    typeof data === 'object' &&
    typeof (data as { pipe?: unknown }).pipe === 'function'
  );
}

function bearerToken(config: AxiosRequestConfig): string | undefined {
  const value = toPlainHeaders(config.headers).Authorization;
  return typeof value === 'string' && value.startsWith('Bearer ')
    ? value.slice('Bearer '.length)
    : undefined;
}

function toPlainHeaders(headers: unknown): Record<string, unknown> {
  if (!headers) return {};
  const h = headers as { toJSON?: () => Record<string, unknown> };
  return typeof h.toJSON === 'function'
    ? h.toJSON()
    : { ...(headers as Record<string, unknown>) };
}

function withCause(
  error: AxiosError & { vertexErrorMessage?: string },
  cause: string
): AxiosError {
  error.vertexErrorMessage = error.vertexErrorMessage
    ? `${cause}.\n${error.vertexErrorMessage}`
    : `${cause}.`;
  return error;
}

/**
 * Create Axios client options.
 *
 * @param args - {@link AxiosRequestConfig}.
 * @returns {@link AxiosRequestConfig} with defaults.
 */
function createAxiosOptions(args?: AxiosRequestConfig): AxiosRequestConfig {
  return {
    validateStatus: (status: number) => status < 400,
    maxContentLength: Number.POSITIVE_INFINITY, // Rely on API's limit instead
    maxBodyLength: Number.POSITIVE_INFINITY, // Rely on API's limit instead
    ...(args ?? {}),
  };
}
