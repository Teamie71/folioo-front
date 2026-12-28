'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  experienceMapAiControllerIssueTicket,
  experienceMapAiControllerRevert,
} from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import { cancelRequestApiV1ExperienceMapSessionsSessionIdRequestsRequestIdCancelPost } from '@/api/ai/endpoints/experience-map/experience-map';
import { loadExperienceMap } from '@/features/experience/list/api/experienceMapSync';
import {
  streamExperienceAgentChat,
  streamExperienceAgentRetry,
  type StreamEvent,
} from '@/features/experience/list/api/experienceAgentStream';
import {
  agentHttpError,
  agentResponseError,
  ExperienceAgentError,
  normalizeAgentError,
} from '@/features/experience/list/api/experienceAgentError';
import {
  agentAuth,
  consumeAgentTurnEvent,
  createAgentReader,
  recoverAgentRequest,
  type AgentSession,
  type ConfirmedCommit,
  type StreamedAgentTurn,
} from '@/features/experience/list/api/experienceAgentTurn';
import type { AgentConversation } from '@/features/experience/list/components/ExperienceAgentConversation';
import {
  keepUnconfirmedAgentTurns,
  mergeAgentMessages,
  type AgentHistoryItem,
  type LiveAgentTurns,
} from '@/features/experience/list/model/agentMessages';
import type { ReadyAgentAttachment } from '@/features/experience/list/model/agentAttachments';
import {
  AGENT_BUSY_MESSAGE,
  useAgentStatusStore,
} from '@/features/experience/list/model/agentStatusStore';
import type { WorkspaceView } from '@/features/experience/workspace/model/workspaceView';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';

type AgentScope = {
  reader: ReturnType<typeof createAgentReader>;
  controller: AbortController | null;
  requestId: string | null;
  turnSession?: AgentSession;
  refreshedCommits: Set<string>;
};

type TurnInput =
  | {
      text: string;
      attachments: readonly ReadyAgentAttachment[];
      onAccepted: () => void;
    }
  | { requestId: string };

const REQUEST_FAILED = '작업 중 오류가 발생했어요.';

export function useExperienceAgent(
  blockId: string | undefined,
  view: WorkspaceView = 'list',
) {
  const authenticated = useAuthStore((state) => Boolean(state.accessToken));
  const sessionVersion = useAuthStore((state) => state.sessionVersion);
  const queryClient = useQueryClient();
  const historyKey = useMemo(
    () => ['experience-agent-messages', sessionVersion, blockId],
    [sessionVersion, blockId],
  );
  const revertibleRequestId = useExperienceListStore(
    (state) => state.revertibleRequestId,
  );
  const cachedHistory =
    queryClient.getQueryData<AgentHistoryItem[]>(historyKey);
  const [ready, setReady] = useState(false);
  const [items, setItems] = useState<AgentHistoryItem[]>(cachedHistory ?? []);
  const [historyLoaded, setHistoryLoaded] = useState(
    cachedHistory !== undefined,
  );
  const [workingRequestId, setWorkingRequestId] = useState<string | null>(null);
  const [workingText, setWorkingText] = useState<string>();
  const [failure, setFailure] = useState<{
    requestId: string;
    error: ExperienceAgentError;
  }>();
  const [error, setError] = useState<string | null>(null);
  const [liveTurns, setLiveTurns] = useState<LiveAgentTurns>({});
  const readerRef = useRef<{
    blockId: string;
    sessionVersion: number;
    reader: AgentScope['reader'];
  } | null>(null);
  const scopeRef = useRef<AgentScope | null>(null);

  const applyHistory = useCallback(
    (history: AgentHistoryItem[]) => {
      queryClient.setQueryData(historyKey, history);
      setItems(history);
      setHistoryLoaded(true);
      setLiveTurns((current) => keepUnconfirmedAgentTurns(history, current));
    },
    [historyKey, queryClient],
  );

  const resetTurn = useCallback((scope: AgentScope) => {
    scope.requestId = null;
    scope.turnSession = undefined;
    setWorkingRequestId(null);
    setWorkingText(undefined);
  }, []);

  const refreshCommittedMap = useCallback(
    async (scope: AgentScope, commit: ConfirmedCommit, signal: AbortSignal) => {
      const key = `${commit.request_id}:${commit.map_version}`;
      if (signal.aborted || scope.refreshedCommits.has(key)) return;
      scope.refreshedCommits.add(key);
      try {
        await loadExperienceMap();
      } catch {
        scope.refreshedCommits.delete(key);
        if (!signal.aborted)
          setError('저장은 완료됐지만 경험맵을 불러오지 못했어요.');
      }
    },
    [],
  );

  const finishTurn = useCallback(
    async (
      scope: AgentScope,
      requestId: string,
      result: StreamedAgentTurn,
      signal: AbortSignal,
    ) => {
      signal.throwIfAborted();
      if (result.status !== 'completed' && result.status !== 'failed') return;

      const failed = result.status === 'failed';
      const failureError = failed
        ? (result.error ?? new ExperienceAgentError(REQUEST_FAILED, 'request'))
        : undefined;
      resetTurn(scope);
      setError(null);
      setFailure(failureError ? { requestId, error: failureError } : undefined);
      if (failed) {
        setLiveTurns((current) =>
          current[requestId]
            ? {
                ...current,
                [requestId]: { ...current[requestId], answers: [] },
              }
            : current,
        );
      }
      if (blockId)
        useAgentStatusStore
          .getState()
          .finish(blockId, requestId, failed ? 'error' : 'success');

      await Promise.all([
        scope.reader
          .history(signal)
          .then((history) => {
            if (!signal.aborted) applyHistory(history);
          })
          .catch((cause) => {
            if (!signal.aborted && !failed)
              setError(normalizeAgentError(cause).message);
          }),
        result.commit && refreshCommittedMap(scope, result.commit, signal),
      ]);
    },
    [applyHistory, blockId, refreshCommittedMap, resetTurn],
  );

  useEffect(() => {
    const history = queryClient.getQueryData<AgentHistoryItem[]>(historyKey);
    setReady(false);
    setHistoryLoaded(history !== undefined);
    setError(null);
    setFailure(undefined);
    setWorkingRequestId(null);
    setWorkingText(undefined);
    setLiveTurns({});
    setItems(history ?? []);
    if (!blockId || !/^\d+$/.test(blockId) || !authenticated) {
      readerRef.current = null;
      return;
    }

    // Effect가 재실행돼도 같은 활동과 로그인 세션의 조회 티켓을 공유한다.
    if (
      readerRef.current?.blockId !== blockId ||
      readerRef.current.sessionVersion !== sessionVersion
    ) {
      readerRef.current = {
        blockId,
        sessionVersion,
        reader: createAgentReader(blockId),
      };
    }

    const scope: AgentScope = {
      reader: readerRef.current.reader,
      controller: null,
      requestId: null,
      refreshedCommits: new Set(),
    };
    scopeRef.current = scope;

    const restore = async () => {
      if (scope.controller) return;
      const controller = new AbortController();
      scope.controller = controller;
      const { signal } = controller;
      try {
        const [state, history] = await Promise.all([
          scope.reader.state(signal),
          scope.reader.history(signal),
        ]);
        signal.throwIfAborted();
        applyHistory(history);
        setReady(true);
        setError(null);

        const local = useAgentStatusStore.getState().byExperienceId[blockId];
        const requestId =
          scope.requestId ??
          state.active_request_id ??
          (local?.kind === 'working' ? local.requestId : undefined) ??
          (state.status === 'failed' ? history.at(-1)?.request_id : undefined);
        if (!requestId) return;

        scope.requestId = requestId;
        if (state.status === 'running') {
          setWorkingRequestId(requestId);
          if (local?.requestId !== requestId || local.kind !== 'working')
            useAgentStatusStore.getState().start(blockId, requestId);
        }
        const result = await recoverAgentRequest(
          scope.reader,
          requestId,
          signal,
          () => {
            setWorkingRequestId(requestId);
          },
        );
        await finishTurn(
          scope,
          requestId,
          {
            status: result.status,
            commit: result.result ?? undefined,
            error: agentResponseError(result.error, 'request'),
          },
          signal,
        );
      } catch (cause) {
        if (!signal.aborted) {
          const failure = normalizeAgentError(cause);
          if (failure.info.status === 404 && scope.requestId) {
            const store = useAgentStatusStore.getState();
            if (store.byExperienceId[blockId]?.requestId === scope.requestId)
              store.clear(blockId);
            resetTurn(scope);
          }
          setHistoryLoaded(true);
          setError(failure.message);
        }
      } finally {
        if (scope.controller === controller) scope.controller = null;
      }
    };

    const resume = () => {
      if (scope.requestId) void restore();
    };
    void restore();
    window.addEventListener('online', resume);
    window.addEventListener('focus', resume);
    return () => {
      window.removeEventListener('online', resume);
      window.removeEventListener('focus', resume);
      scope.controller?.abort();
      if (scopeRef.current === scope) scopeRef.current = null;
    };
  }, [
    applyHistory,
    authenticated,
    blockId,
    finishTurn,
    historyKey,
    queryClient,
    resetTurn,
    sessionVersion,
  ]);

  const runTurn = useCallback(
    async (input: TurnInput) => {
      const scope = scopeRef.current;
      if (!scope || !blockId) return;
      const store = useAgentStatusStore.getState();
      if (scope.controller || !store.reserve(blockId))
        throw new Error(AGENT_BUSY_MESSAGE);

      const controller = new AbortController();
      const { signal } = controller;
      scope.controller = controller;
      let requestId: string | undefined;
      let accepted = false;
      setError(null);

      try {
        const ticketInput = {
          block_id: blockId,
          ...('requestId' in input
            ? { request_id: input.requestId }
            : input.attachments.length
              ? {
                  attachment_ids: input.attachments.map(
                    (file) => file.attachmentId,
                  ),
                }
              : {}),
        };
        const response = await experienceMapAiControllerIssueTicket(
          ticketInput,
          undefined,
          signal,
        );
        signal.throwIfAborted();
        if (!response.result) throw agentHttpError(200, response);
        const { ticket, session_id: sessionId, request_id } = response.result;
        requestId = request_id;
        scope.requestId = requestId;
        scope.turnSession = { sessionId, ticket };
        store.start(blockId, requestId);
        store.release(blockId);
        setWorkingRequestId(requestId);
        setWorkingText(undefined);
        setFailure(undefined);

        const turn: StreamedAgentTurn = {};
        const onOpen = () => {
          if (accepted || signal.aborted) return;
          accepted = true;
          if ('text' in input) {
            setLiveTurns((current) => ({
              ...current,
              [request_id]: {
                text: input.text,
                answers: [],
                attachments: input.attachments,
              },
            }));
            input.onAccepted();
          }
        };
        const onEvent = (event: StreamEvent) => {
          if (signal.aborted) return;
          const previousCommit = turn.commit;
          const previousFailures = turn.failedAttachmentIds;
          consumeAgentTurnEvent(
            turn,
            request_id,
            event,
            setWorkingText,
            (answer) => {
              setLiveTurns((current) => ({
                ...current,
                [request_id]: {
                  ...current[request_id],
                  answers: [...(current[request_id]?.answers ?? []), answer],
                },
              }));
            },
          );
          const failedAttachmentIds = turn.failedAttachmentIds;
          if (failedAttachmentIds && failedAttachmentIds !== previousFailures) {
            setLiveTurns((current) => ({
              ...current,
              [request_id]: {
                ...current[request_id],
                answers: current[request_id]?.answers ?? [],
                failedAttachmentIds,
              },
            }));
          }
          if (turn.commit && turn.commit !== previousCommit)
            void refreshCommittedMap(scope, turn.commit, signal);
        };

        let streamError: ExperienceAgentError | undefined;
        try {
          const options = { sessionId, ticket, signal, onOpen, onEvent };
          if ('text' in input) {
            await streamExperienceAgentChat({
              ...options,
              requestId,
              text: input.text,
              contextExperienceId: blockId,
              view,
            });
          } else {
            await streamExperienceAgentRetry({
              ...options,
              body: { request_id: requestId },
            });
          }
        } catch (cause) {
          signal.throwIfAborted();
          streamError = normalizeAgentError(cause);
          const status = streamError.info.status;
          if (status && status >= 400 && status < 500 && status !== 401)
            throw streamError;
        }

        if (turn.status !== 'completed' && turn.status !== 'failed') {
          try {
            const result = await recoverAgentRequest(
              scope.reader,
              requestId,
              signal,
              onOpen,
            );
            turn.status = result.status;
            turn.commit = result.result ?? turn.commit;
            turn.error =
              agentResponseError(result.error, 'request') ?? turn.error;
          } catch (cause) {
            signal.throwIfAborted();
            const recoveryError = normalizeAgentError(cause);
            if (recoveryError.info.status === 404) {
              if (!accepted) throw streamError ?? turn.error ?? recoveryError;
              turn.status = 'failed';
              turn.error ??= streamError ?? recoveryError;
            } else {
              // 서버 작업은 계속될 수 있으므로 포커스 복귀나 재접속 시 조회를 이어간다.
              setError((turn.error ?? streamError ?? recoveryError).message);
              return;
            }
          }
        }

        await finishTurn(scope, requestId, turn, signal);
      } catch (cause) {
        signal.throwIfAborted();
        if (requestId && scope.requestId === requestId) {
          resetTurn(scope);
          if (
            useAgentStatusStore.getState().byExperienceId[blockId]
              ?.requestId === requestId
          )
            store.clear(blockId);
        }
        throw normalizeAgentError(cause);
      } finally {
        if (!requestId) store.release(blockId);
        if (scope.controller === controller) scope.controller = null;
      }
    },
    [blockId, finishTurn, refreshCommittedMap, resetTurn, view],
  );

  const send = useCallback(
    async (
      text: string,
      attachments: readonly ReadyAgentAttachment[],
      onAccepted: () => void,
    ) => {
      if ((!text.trim() && !attachments.length) || workingRequestId) return;
      await runTurn({ text, attachments, onAccepted });
    },
    [runTurn, workingRequestId],
  );

  const stop = useCallback(async () => {
    const scope = scopeRef.current;
    if (!scope?.requestId || !blockId) return;
    const requestId = scope.requestId;
    const session = scope.turnSession ?? (await scope.reader.getTicket());
    await cancelRequestApiV1ExperienceMapSessionsSessionIdRequestsRequestIdCancelPost(
      session.sessionId,
      requestId,
      agentAuth(session.ticket),
    );
    if (scopeRef.current !== scope || scope.requestId !== requestId) return;
    scope.controller?.abort();
    resetTurn(scope);
    useAgentStatusStore.getState().clear(blockId);
  }, [blockId, resetTurn]);

  const revert = useCallback(async (requestId: string) => {
    const response = await experienceMapAiControllerRevert({
      request_id: requestId,
    });
    if (!response.result) throw new Error('이전으로 되돌리지 못했어요.');
    await loadExperienceMap();
  }, []);

  const messages = mergeAgentMessages(items, liveTurns).map((message) => {
    if (
      message.role !== 'assistant' ||
      !revertibleRequestId ||
      !message.id.startsWith(`${revertibleRequestId}:`)
    )
      return message;
    return { ...message, onRevert: () => revert(revertibleRequestId) };
  });
  const conversation: AgentConversation = {
    messages,
    isWorking: Boolean(workingRequestId),
    workingText,
    ...(failure && {
      failure: {
        nodeId: failure.error.info.failedNode ?? 'unknown',
        code: failure.error.info.code,
        message: failure.error.message,
        retryable: failure.error.info.retryable ?? false,
        ...(failure.error.info.retryable && {
          onRetry: () => runTurn({ requestId: failure.requestId }),
        }),
      },
    }),
  };

  return {
    conversation,
    send,
    stop,
    ready,
    historyLoaded,
    isWorking: Boolean(workingRequestId),
    error,
  };
}
