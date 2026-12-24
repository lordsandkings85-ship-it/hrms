import {
  GmailOAuthCredentials,
  MailboxProvider,
  MicrosoftOAuthCredentials,
} from '../email-integration.config';

export type ProviderOAuthCredentials = GmailOAuthCredentials | MicrosoftOAuthCredentials;

export interface ProviderAuthUrlParams {
  state: string;
  codeChallenge: string;
  loginHint?: string;
  credentials?: ProviderOAuthCredentials;
}

export interface ProviderTokenBundle {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  grantedScopes: string;
  rawCacheJson?: string | null;
}

export interface ProviderIdentity {
  email: string;
  subjectId: string;
}

export interface ProviderSendRequest {
  accessToken: string;
  authenticatedFrom: string;
  fromDisplayName?: string;
  replyTo?: string;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  text: string;
}

export interface ProviderSendResult {
  providerMessageId: string | null;
  /** Gmail returns synchronous send acceptance (SENT); Graph returns HTTP 202 (ACCEPTED_BY_PROVIDER). */
  deliveryStage: 'SENT' | 'ACCEPTED_BY_PROVIDER';
}

export class EmailProviderError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly kind: 'RETRYABLE' | 'REAUTH_REQUIRED' | 'PERMANENT' | 'RATE_LIMITED',
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'EmailProviderError';
  }
}

export interface EmailProviderAdapter {
  readonly provider: MailboxProvider;
  isConfigured(): boolean;
  getAuthorizationUrl(params: ProviderAuthUrlParams): Promise<string>;
  exchangeAuthorizationCode(params: {
    code: string;
    codeVerifier: string;
    credentials?: ProviderOAuthCredentials;
  }): Promise<ProviderTokenBundle>;
  getAuthenticatedMailbox(accessToken: string): Promise<ProviderIdentity>;
  refreshAccessToken(params: {
    encryptedCacheOrRefreshToken: string;
    currentAccessToken?: string | null;
    credentials?: ProviderOAuthCredentials;
  }): Promise<ProviderTokenBundle>;
  sendMessage(req: ProviderSendRequest): Promise<ProviderSendResult>;
  revokeAuthorization(tokenOrRefreshToken?: string | null): Promise<void>;
  validateConnection(accessToken: string): Promise<boolean>;
}
