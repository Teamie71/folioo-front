import type { QueryClient } from '@tanstack/react-query';
import {
  getMessagesApiV1ExperienceMapSessionsSessionIdMessagesGet as getMessages,
  getRequestStateApiV1ExperienceMapSessionsSessionIdRequestsRequestIdGet as getRequest,
  getSessionStateApiV1ExperienceMapSessionsSessionIdStateGet as getSessionState,
} from '@/api/ai/endpoints/experience-map/experience-map';
import type {
  CommitResult,
  MessageItem,
  RequestStateResponse,
  SelectionOption,
  SelectionRequiredEvent,
} from '@/api/ai/models';
import { issueAgentReadTicket } from './experienceAgentStatus';
import {
  agentResponseError,
  asRecord,
  ExperienceAgentError,
  normalizeAgentError,
} from './experienceAgentError';
import type { StreamEvent } from './experienceAgentStream';

export type AgentSession = Awaited<ReturnType<typeof issueAgentReadTicket>>;
export type ConfirmedCommit = Pick<
  CommitResult,
  'request_id' | 'map_version' | 'activity_id'
>;

export function agentAuth(ticket: string) {
  return { headers: { Authorization: `Bearer ${ticket}` } };
}

export function createAgentReader(blockId: string) {
  let ticket: Promise<AgentSession> | undefined;
  function getTicket() {
    return (ticket ??= issueAgentReadTicket(blockId).catch((cause) => {
      ticket = undefined;
      throw cause;
    }));
  }

  async function read<T>(
    run: (session: AgentSession) => Promise<T>,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    const current = getTicket();
    const session = await current;
    signal.throwIfAborted();
    try {
      return await run(session);
    } catch (cause) {
      signal.throwIfAborted();
      const error = normalizeAgentError(cause);
      if (error.info.status !== 401) throw error;
      if (ticket === current) ticket = undefined;
      const renewed = await getTicket();
      signal.throwIfAborted();
      return run(renewed);
    }
  }

  return {
    withTicket: read,
    state: (signal: AbortSignal) =>
      read(
        ({ sessionId, ticket }) =>
          getSessionState(sessionId, agentAuth(ticket), signal),
        signal,
      ),
    request: (requestId: string, signal: AbortSignal) =>
      read(
        ({ sessionId, ticket }) =>
          getRequest(sessionId, requestId, agentAuth(ticket), signal),
        signal,
      ),
    async history(signal: AbortSignal) {
      const messages: MessageItem[] = [];
      let cursor: string | null | undefined;
      do {
        const page = await read(
          ({ sessionId, ticket }) =>
            getMessages(
              sessionId,
              { limit: 200, ...(cursor ? { cursor } : {}) },
              agentAuth(ticket),
              signal,
            ),
          signal,
        );
        messages.push(...page.messages);
        cursor = page.next_cursor;
      } while (cursor);
      return messages.sort((a, b) => a.created_at.localeCompare(b.created_at));
    },
  };
}

// 상태 조회와 채팅 진입 사이에도 티켓을 공유한다. 로그아웃 시 쿼리 캐시와 함께 삭제된다.
export function getSessionAgentReader(
  client: QueryClient,
  session: number,
  blockId: string,
) {
  const key = ['experience-agent-reader', session, blockId];
  const cached = client.getQueryData<ReturnType<typeof createAgentReader>>(key);
  if (cached) return cached;
  const reader = createAgentReader(blockId);
  client.setQueryData(key, reader);
  return reader;
}

const activeReaders = new Map<string, ReturnType<typeof createAgentReader>>();

export function hasAgentReader(id: string) {
  return activeReaders.has(id);
}

export function registerAgentReader(
  blockId: string,
  reader: ReturnType<typeof createAgentReader>,
) {
  activeReaders.set(blockId, reader);
  return () => {
    if (activeReaders.get(blockId) === reader) activeReaders.delete(blockId);
  };
}

export function isMatchingCommit(
  commit: ConfirmedCommit,
  blockId: string,
  requestId: string,
) {
  return (
    commit.request_id === requestId &&
    (commit.activity_id == null || commit.activity_id === blockId) &&
    Number.isSafeInteger(commit.map_version) &&
    commit.map_version >= 0
  );
}

export async function readCompletedCommit(
  blockId: string,
  requestId: string,
  signal: AbortSignal,
  fallback?: ReturnType<typeof createAgentReader>,
) {
  const reader =
    activeReaders.get(blockId) ?? fallback ?? createAgentReader(blockId);
  const state = await reader.request(requestId, signal);
  signal.throwIfAborted();
  if (
    state.request_id === requestId &&
    state.status === 'completed' &&
    state.result &&
    isMatchingCommit(state.result, blockId, requestId)
  )
    return state.result;
}

function waitForPoll(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timeout);
      reject(signal.reason);
    };
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 2000);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function recoverAgentRequest(
  reader: Pick<ReturnType<typeof createAgentReader>, 'request'>,
  requestId: string,
  signal: AbortSignal,
  onFound?: (result: RequestStateResponse) => void,
  shouldPause?: (result: RequestStateResponse) => boolean,
) {
  let result = await reader.request(requestId, signal);
  signal.throwIfAborted();
  onFound?.(result);
  while (result.status === 'running' && !shouldPause?.(result)) {
    await waitForPoll(signal);
    result = await reader.request(requestId, signal);
  }
  signal.throwIfAborted();
  return result;
}

function isSelectionOption(value: unknown): value is SelectionOption {
  const option = asRecord(value);
  return (
    typeof option?.candidate_id === 'string' &&
    option.candidate_id.length > 0 &&
    typeof option.summary === 'string' &&
    option.summary.length > 0
  );
}

function isSelectionRequiredEvent(
  value: unknown,
): value is SelectionRequiredEvent {
  const event = asRecord(value);
  return (
    event?.type === 'experience_selection_required' &&
    typeof event.request_id === 'string' &&
    typeof event.activity_id === 'string' &&
    typeof event.activity_name === 'string' &&
    typeof event.selection_id === 'string' &&
    typeof event.expires_at === 'string' &&
    Array.isArray(event.candidates) &&
    event.candidates.length > 0 &&
    event.candidates.every(isSelectionOption) &&
    Array.isArray(event.notices) &&
    event.notices.every((notice) => typeof notice === 'string')
  );
}

export function readAgentSelection(
  value: unknown,
  requestId: string,
): SelectionRequiredEvent | undefined {
  const data = asRecord(value);
  if (data?.request_id !== requestId) return;

  // 재조회 응답에서 생략될 수 있는 기본값을 SSE와 동일하게 처리한다.
  const event = { type: 'experience_selection_required', notices: [], ...data };
  if (isSelectionRequiredEvent(event)) return event;
}

export type StreamedAgentTurn = {
  execution?: 'started' | 'running';
  status?: RequestStateResponse['status'];
  commit?: ConfirmedCommit;
  error?: ExperienceAgentError;
  selection?: SelectionRequiredEvent;
  failedAttachmentIds?: string[];
};

// HTTP 200과 processing_started 뒤에도 같은 활동의 기존 요청 때문에 전송이 거절될 수 있다.
export function isAgentTurnAccepted(turn: StreamedAgentTurn) {
  return Boolean(
    turn.execution === 'running' ||
    turn.selection ||
    turn.commit ||
    turn.status === 'completed',
  );
}

export function consumeAgentTurnEvent(
  turn: StreamedAgentTurn,
  requestId: string,
  { data }: StreamEvent,
  onProgress: (phrase: string) => void,
  onAnswer: (answer: string) => void,
) {
  const event = asRecord(data);
  switch (event?.type) {
    case 'processing_started':
      // 시작 이벤트 직후에는 AI가 아직 중지할 요청을 찾지 못할 수 있다.
      if (event.request_id === requestId) turn.execution ??= 'started';
      break;
    case 'experience_selection_required':
      turn.selection = readAgentSelection(event, requestId) ?? turn.selection;
      break;
    case 'node_status':
      if (event.status !== 'running') break;
      // node_status에는 일반적으로 요청 ID가 없어 같은 스트림의 시작 이벤트와 연결한다.
      if (event.request_id !== undefined && event.request_id !== requestId)
        break;
      if (turn.execution === 'started' && typeof event.node === 'string')
        turn.execution = 'running';
      if (typeof event.phrase === 'string' && event.phrase.trim())
        onProgress(event.phrase.trim());
      break;
    case 'message_complete': {
      const message = asRecord(event.message);
      if (
        message?.request_id === requestId &&
        typeof message.ai_response === 'string'
      )
        onAnswer(message.ai_response);
      break;
    }
    case 'commit_result': {
      const commit = asRecord(event.result);
      if (
        commit?.request_id === requestId &&
        typeof commit.map_version === 'number'
      )
        turn.commit = {
          request_id: requestId,
          map_version: commit.map_version,
          ...(typeof commit.activity_id === 'string' && {
            activity_id: commit.activity_id,
          }),
        };
      break;
    }
    case 'processing_complete':
      if (
        event.request_id === requestId &&
        (event.status === 'running' ||
          event.status === 'completed' ||
          event.status === 'failed')
      ) {
        turn.status = event.status;
        if (Array.isArray(event.failed_attachment_ids)) {
          turn.failedAttachmentIds = event.failed_attachment_ids.filter(
            (id): id is string => typeof id === 'string',
          );
        }
      }
      break;
    case 'error':
      turn.error = agentResponseError(event.error, 'sse') ?? turn.error;
      break;
  }
}
