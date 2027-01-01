import { isAxiosError } from 'axios';

type ErrorSource = 'http' | 'sse' | 'request' | 'connection';

export class ExperienceAgentError extends Error {
  constructor(
    message: string,
    readonly source: ErrorSource,
    readonly info: {
      /** 서버 문구가 없을 때 컴포넌트 기본 문구를 사용할 수 있도록 구분한다. */
      serverMessage?: string;
      status?: number;
      code?: string;
      retryable?: boolean;
      failedNode?: string;
      candidateIds?: string[];
    } = {},
  ) {
    super(message);
    this.name = 'ExperienceAgentError';
  }
}

function hasMessage(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function asRecord(value: unknown) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function agentHttpError(status: number, body: unknown) {
  const response = asRecord(body);
  const error =
    asRecord(response?.error) ?? asRecord(response?.detail) ?? response;
  const code = error?.errorCode ?? error?.code;
  const serverMessage = [error?.reason, error?.message, response?.detail].find(
    hasMessage,
  );
  return new ExperienceAgentError(
    serverMessage ??
      (status === 429
        ? '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.'
        : '에이전트 연결에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.'),
    'http',
    {
      serverMessage,
      status,
      code: typeof code === 'string' ? code : undefined,
      retryable:
        typeof error?.retryable === 'boolean' ? error.retryable : undefined,
      failedNode:
        typeof error?.failed_node === 'string' ? error.failed_node : undefined,
    },
  );
}

export function agentResponseError(body: unknown, source: 'sse' | 'request') {
  const error = asRecord(body);
  if (typeof error?.code !== 'string') return undefined;
  // 중지 완료는 문구가 누락돼도 일반 작업 실패로 처리하지 않는다.
  const message =
    error.message ?? (error.code === 'cancelled' ? '' : undefined);
  if (typeof message !== 'string') return undefined;
  const candidateIds = asRecord(error.details)?.candidate_ids;
  return new ExperienceAgentError(message, source, {
    serverMessage: hasMessage(message) ? message : undefined,
    code: error.code,
    retryable: error.retryable === true,
    failedNode:
      typeof error.failed_node === 'string' ? error.failed_node : undefined,
    candidateIds: Array.isArray(candidateIds)
      ? candidateIds.filter((id): id is string => typeof id === 'string')
      : undefined,
  });
}

export function canRetryAgentFailure(error: ExperienceAgentError) {
  return (
    error.info.retryable === true &&
    error.info.code !== 'context_budget_exceeded' &&
    error.info.code !== 'cancelled'
  );
}

export function normalizeAgentError(cause: unknown) {
  if (cause instanceof ExperienceAgentError) return cause;
  if (isAxiosError(cause) && cause.response)
    return agentHttpError(cause.response.status, cause.response.data);
  return new ExperienceAgentError(
    '에이전트에 연결할 수 없어요. 잠시 후 다시 확인해 주세요.',
    'connection',
  );
}
