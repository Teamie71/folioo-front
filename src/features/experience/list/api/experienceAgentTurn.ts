import {
  getMessagesApiV1ExperienceMapSessionsSessionIdMessagesGet as getMessages,
  getRequestStateApiV1ExperienceMapSessionsSessionIdRequestsRequestIdGet as getRequest,
  getSessionStateApiV1ExperienceMapSessionsSessionIdStateGet as getSessionState,
} from '@/api/ai/endpoints/experience-map/experience-map';
import type { CommitResult, RequestStateResponse } from '@/api/ai/models';
import type { AgentHistoryItem } from '../model/agentMessages';
import { issueAgentReadTicket } from './experienceAgentStatus';
import {
  agentResponseError,
  asRecord,
  ExperienceAgentError,
  normalizeAgentError,
} from './experienceAgentError';
import type { StreamEvent } from './experienceAgentStream';

export type AgentSession = Awaited<ReturnType<typeof issueAgentReadTicket>>;
export type ConfirmedCommit = Pick<CommitResult, 'request_id' | 'map_version'>;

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
    getTicket,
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
      const messages: AgentHistoryItem[] = [];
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
  onFound: () => void,
) {
  let result = await reader.request(requestId, signal);
  signal.throwIfAborted();
  onFound();
  while (result.status === 'running') {
    await waitForPoll(signal);
    result = await reader.request(requestId, signal);
  }
  signal.throwIfAborted();
  return result;
}

export type StreamedAgentTurn = {
  status?: RequestStateResponse['status'];
  commit?: ConfirmedCommit;
  error?: ExperienceAgentError;
  failedAttachmentIds?: string[];
};

export function consumeAgentTurnEvent(
  turn: StreamedAgentTurn,
  requestId: string,
  { data }: StreamEvent,
  onProgress: (phrase: string) => void,
  onAnswer: (answer: string) => void,
) {
  const event = asRecord(data);
  switch (event?.type) {
    case 'node_status':
      if (
        event.status === 'running' &&
        typeof event.phrase === 'string' &&
        event.phrase.trim()
      )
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
