'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { experienceMapAiControllerIssueTicket } from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import type { IssueTicketReqDTO } from '@/api/models';
import { cancelRequestApiV1ExperienceMapSessionsSessionIdRequestsRequestIdCancelPost } from '@/api/ai/endpoints/experience-map/experience-map';
import type {
  MessageItem,
  RequestStateResponse,
  SelectionRequiredEvent,
} from '@/api/ai/models';
import {
  refreshCommittedMap,
  refreshRevertEligibility,
  revertAgentCommit,
} from '@/features/experience/list/api/experienceMapSync';
import {
  streamExperienceAgentChat,
  streamExperienceAgentRetry,
  streamExperienceAgentSelection,
  type StreamEvent,
} from '@/features/experience/list/api/experienceAgentStream';
import {
  agentHttpError,
  agentResponseError,
  canRetryAgentFailure,
  ExperienceAgentError,
  normalizeAgentError,
} from '@/features/experience/list/api/experienceAgentError';
import {
  agentAuth,
  consumeAgentTurnEvent,
  getSessionAgentReader,
  isAgentTurnAccepted,
  isMatchingCommit,
  registerAgentReader,
  readAgentSelection,
  recoverAgentRequest,
  type ConfirmedCommit,
  type StreamedAgentTurn,
} from '@/features/experience/list/api/experienceAgentTurn';
import type { AgentConversation } from '@/features/experience/list/components/ExperienceAgentConversation';
import {
  findRevertibleAnswer,
  getRetryAttachmentIds,
  hasFinalAgentMessage,
  keepUnconfirmedAgentTurns,
  mergeAgentMessages,
  type LiveAgentTurns,
} from '@/features/experience/list/model/agentMessages';
import type { ReadyAgentAttachment } from '@/features/experience/list/model/agentAttachments';
import {
  isAgentSelectionOpen,
  validCandidateIds,
} from '@/features/experience/list/model/agentSelection';
import {
  AGENT_BUSY_MESSAGE,
  useActivityLocked,
  useAgentStatusStore,
} from '@/features/experience/list/model/agentStatusStore';
import type { WorkspaceView } from '@/features/experience/workspace/model/workspaceView';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';

type AgentScope = {
  reader: ReturnType<typeof getSessionAgentReader>;
  controller: AbortController | null;
  observer?: AbortController;
  cancelController?: AbortController;
  requestId: string | null;
  selection: SelectionRequiredEvent | null;
  retiredSelections: Set<string>;
  stopView?: AbortController;
};

type TurnInput =
  | {
      text: string;
      attachments: readonly ReadyAgentAttachment[];
      onAccepted: () => void;
    }
  | { requestId: string; attachmentIds: string[] }
  | { selection: SelectionRequiredEvent; candidateIds: string[] };

type SelectionIssue = { message: string; candidateIds?: string[] };

const REQUEST_FAILED = '작업 중 오류가 발생했어요.';

function discardLiveAnswers(turns: LiveAgentTurns, id: string) {
  return turns[id]?.answers.length
    ? { ...turns, [id]: { ...turns[id], answers: [] } }
    : turns;
}

function canDisplaySelection(
  scope: AgentScope,
  blockId: string | undefined,
  selection: SelectionRequiredEvent | undefined,
): selection is SelectionRequiredEvent {
  return Boolean(
    selection &&
    selection.request_id === scope.requestId &&
    selection.activity_id === blockId &&
    !scope.retiredSelections.has(selection.selection_id) &&
    isAgentSelectionOpen(selection),
  );
}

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
  const locked = useActivityLocked(blockId);
  const revertibleRequestId = useExperienceListStore((state) =>
    blockId ? state.activityMetaById[blockId]?.revertibleRequestId : null,
  );
  const mapSnapshotId = useExperienceListStore((state) => state.mapSnapshotId);
  const [revertedMessageId, setRevertedMessageId] = useState<string>();
  const cachedHistory = queryClient.getQueryData<MessageItem[]>(historyKey);
  const [ready, setReady] = useState(false);
  const [items, setItems] = useState<MessageItem[]>(cachedHistory ?? []);
  const [historyLoaded, setHistoryLoaded] = useState(
    cachedHistory !== undefined,
  );
  const [loadError, setLoadError] = useState<AgentConversation['loadError']>();
  const [workingRequestId, setWorkingRequestId] = useState<string | null>(null);
  const [stoppableRequestId, setStoppableRequestId] = useState<string | null>(
    null,
  );
  const [workingText, setWorkingText] = useState<string>();
  const [activeSelection, setActiveSelection] =
    useState<SelectionRequiredEvent | null>(null);
  const [selectionIssue, setSelectionIssue] = useState<SelectionIssue>();
  const [stopping, setStopping] = useState(false);
  const [stopped, setStopped] = useState<AgentConversation['stopped']>();
  const [actionError, setActionError] = useState<string>();
  const [failure, setFailure] = useState<{
    requestId: string;
    error: ExperienceAgentError;
  }>();
  const [error, setError] = useState<string | null>(null);
  const [liveTurns, setLiveTurns] = useState<LiveAgentTurns>({});
  const scopeRef = useRef<AgentScope | null>(null);

  const applyHistory = useCallback(
    (history: MessageItem[]) => {
      queryClient.setQueryData(historyKey, history);
      setItems(history);
      setHistoryLoaded(true);
      setLiveTurns((current) => keepUnconfirmedAgentTurns(history, current));
    },
    [historyKey, queryClient],
  );

  const setTurnSelection = useCallback(
    (scope: AgentScope, selection: SelectionRequiredEvent | null) => {
      if (scope.selection?.selection_id === selection?.selection_id) return;
      if (scope.selection)
        scope.retiredSelections.add(scope.selection.selection_id);
      scope.selection = selection;
      if (blockId && scope.requestId)
        useAgentStatusStore
          .getState()
          .setSelection(blockId, scope.requestId, selection?.selection_id);
      if (selection) setStoppableRequestId(selection.request_id);
      setActiveSelection(selection);
      setSelectionIssue(undefined);
    },
    [blockId],
  );

  const resetTurn = useCallback(
    (scope: AgentScope) => {
      scope.requestId = null;
      setTurnSelection(scope, null);
      scope.retiredSelections.clear();
      setWorkingRequestId(null);
      setStoppableRequestId(null);
      setWorkingText(undefined);
      setStopping(false);
    },
    [setTurnSelection],
  );

  const reportActionError = useCallback((action: string, cause: unknown) => {
    const { serverMessage } = normalizeAgentError(cause).info;
    if (serverMessage) setError(serverMessage);
    else setActionError(action);
  }, []);

  const reportSelectionError = useCallback((error: ExperienceAgentError) => {
    const { serverMessage, candidateIds } = error.info;
    if (serverMessage)
      setSelectionIssue({ message: serverMessage, candidateIds });
    else setActionError('전송');
  }, []);

  const syncTurnMap = useCallback(
    async (
      requestId: string,
      commit: ConfirmedCommit | undefined,
      signal: AbortSignal,
      noticeSignal = signal,
    ) => {
      if (
        signal.aborted ||
        !blockId ||
        (commit && !isMatchingCommit(commit, blockId, requestId))
      )
        return;
      try {
        if (commit) await refreshCommittedMap(commit);
        else await refreshRevertEligibility(blockId, requestId);
      } catch (cause) {
        if (!noticeSignal.aborted) reportActionError('경험맵 조회', cause);
      }
    },
    [blockId, reportActionError],
  );

  const finishTurn = useCallback(
    async (
      scope: AgentScope,
      requestId: string,
      result: StreamedAgentTurn,
      signal: AbortSignal,
      historyCurrent = false,
    ) => {
      signal.throwIfAborted();
      if (result.status !== 'completed' && result.status !== 'failed') return;

      const failed = result.status === 'failed';
      const failureError = failed
        ? (result.error ?? new ExperienceAgentError(REQUEST_FAILED, 'request'))
        : undefined;
      const cancelled = failureError?.info.code === 'cancelled';
      resetTurn(scope);
      setError(null);
      setStopped(
        cancelled ? { message: failureError.info.serverMessage } : undefined,
      );
      setFailure(
        failureError && !cancelled
          ? { requestId, error: failureError }
          : undefined,
      );
      if (failed)
        setLiveTurns((current) => discardLiveAnswers(current, requestId));
      if (blockId) {
        if (!failed)
          useExperienceListStore
            .getState()
            .invalidatePreviousRevert(blockId, requestId);
        const store = useAgentStatusStore.getState();
        if (cancelled) {
          if (store.byExperienceId[blockId]?.requestId === requestId)
            store.clear(blockId, 'cancelled');
        } else {
          store.finish(blockId, requestId, failed ? 'error' : 'success');
        }
      }

      await Promise.all([
        !historyCurrent &&
          scope.reader
            .history(signal)
            .then((history) => {
              if (!signal.aborted) applyHistory(history);
            })
            .catch((cause) => {
              if (!signal.aborted && !failed)
                reportActionError('대화 조회', cause);
            }),
        (!failed || result.commit) &&
          syncTurnMap(requestId, result.commit, signal),
      ]);
    },
    [applyHistory, blockId, syncTurnMap, reportActionError, resetTurn],
  );

  // 접수 직후 입력/편집은 허용한다. 선행 저장 확인은 새 전송과 독립적으로 이어간다.
  const confirmStop = useCallback(
    async (scope: AgentScope, requestId: string) => {
      if (!blockId || scope.stopView) return;
      const stopView = new AbortController();
      scope.stopView = stopView;
      setLiveTurns((current) => discardLiveAnswers(current, requestId));
      setStopped({});
      try {
        const result = await queryClient.fetchQuery({
          queryKey: [...historyKey, 'stop', requestId],
          gcTime: 0,
          staleTime: 0,
          retry: false,
          queryFn: async ({ signal }) => {
            const state = await recoverAgentRequest(
              scope.reader,
              requestId,
              signal,
            );
            signal.throwIfAborted();
            if (
              state.request_id !== requestId ||
              sessionVersion !== useAuthStore.getState().sessionVersion
            )
              return null;
            if (state.status === 'completed' && state.result)
              await syncTurnMap(
                requestId,
                state.result,
                signal,
                stopView.signal,
              );
            const kind =
              state.status === 'completed'
                ? 'success'
                : state.error?.code === 'cancelled'
                  ? 'cancelled'
                  : 'error';
            useAgentStatusStore
              .getState()
              .resolveStop(blockId, requestId, kind);
            return state;
          },
        });
        if (!result || stopView.signal.aborted || scope.requestId) return;
        await finishTurn(
          scope,
          requestId,
          {
            status: result.status,
            error: agentResponseError(result.error, 'request'),
          },
          stopView.signal,
        );
      } catch (cause) {
        if (!stopView.signal.aborted)
          reportActionError('작업 결과 조회', cause);
      } finally {
        if (scope.stopView === stopView) scope.stopView = undefined;
      }
    },
    [
      syncTurnMap,
      blockId,
      finishTurn,
      historyKey,
      queryClient,
      reportActionError,
      sessionVersion,
    ],
  );

  const reconcileRequest = useCallback(
    async (
      scope: AgentScope,
      requestId: string,
      signal: AbortSignal,
      options?: {
        onFound?: (result: RequestStateResponse) => void;
        streamed?: StreamedAgentTurn;
        restoredMessage?: MessageItem;
      },
    ) => {
      const { streamed, onFound } = options ?? {};
      let restoredMessage = options?.restoredMessage;
      const result = await recoverAgentRequest(
        scope.reader,
        requestId,
        signal,
        (state) => {
          if (
            state.status === 'running' &&
            state.request_id === requestId &&
            scope.requestId === requestId
          ) {
            setStoppableRequestId(requestId);
          }
          // 폴링 중 같은 ID로 재시도한 결과가 달라질 수 있다.
          if (state.status === 'running') restoredMessage = undefined;
          onFound?.(state);
        },
        (state) =>
          canDisplaySelection(
            scope,
            blockId,
            readAgentSelection(state.selection, requestId),
          ),
      );
      const selectionResult = result.selection_result;
      if (selectionResult) {
        setLiveTurns((current) => ({
          ...current,
          [requestId]: {
            ...current[requestId],
            answers: current[requestId]?.answers ?? [],
            selectionResult,
          },
        }));
      }
      const selection = readAgentSelection(result.selection, requestId);
      if (
        result.status === 'running' &&
        canDisplaySelection(scope, blockId, selection)
      ) {
        setTurnSelection(scope, selection);
        return;
      }
      await finishTurn(
        scope,
        requestId,
        {
          status: result.status,
          commit: result.result ?? streamed?.commit,
          error: agentResponseError(result.error, 'request') ?? streamed?.error,
        },
        signal,
        hasFinalAgentMessage(restoredMessage, result),
      );
    },
    [blockId, finishTurn, setTurnSelection],
  );

  const reportRecoveryError = useCallback(
    (scope: AgentScope, cause: unknown) => {
      const error = normalizeAgentError(cause);
      if (blockId && error.info.status === 404 && scope.requestId) {
        const store = useAgentStatusStore.getState();
        if (store.byExperienceId[blockId]?.requestId === scope.requestId)
          store.clear(blockId);
        resetTurn(scope);
      }
      setHistoryLoaded(true);
      reportActionError('작업 결과 조회', error);
    },
    [blockId, reportActionError, resetTurn],
  );

  const resumeRequest = useCallback(
    async (scope: AgentScope, requestId: string) => {
      if (
        scopeRef.current !== scope ||
        scope.controller ||
        scope.requestId !== requestId
      )
        return;
      const controller = new AbortController();
      scope.controller = controller;
      scope.observer = controller;
      try {
        await reconcileRequest(scope, requestId, controller.signal);
      } catch (cause) {
        if (!controller.signal.aborted) reportRecoveryError(scope, cause);
      } finally {
        if (scope.controller === controller) scope.controller = null;
        if (scope.observer === controller) scope.observer = undefined;
      }
    },
    [reconcileRequest, reportRecoveryError],
  );

  useEffect(() => {
    const history = queryClient.getQueryData<MessageItem[]>(historyKey);
    setReady(false);
    setRevertedMessageId(undefined);
    setHistoryLoaded(history !== undefined);
    setLoadError(undefined);
    setError(null);
    setFailure(undefined);
    setWorkingRequestId(null);
    setStoppableRequestId(null);
    setWorkingText(undefined);
    setActiveSelection(null);
    setSelectionIssue(undefined);
    setStopping(false);
    setStopped(undefined);
    setActionError(undefined);
    setLiveTurns({});
    setItems(history ?? []);
    if (!blockId || !/^\d+$/.test(blockId) || !authenticated) {
      return;
    }

    const scope: AgentScope = {
      reader: getSessionAgentReader(queryClient, sessionVersion, blockId),
      controller: null,
      requestId: null,
      selection: null,
      retiredSelections: new Set(),
    };
    scopeRef.current = scope;
    const unregister = registerAgentReader(blockId, scope.reader);

    const restore = async () => {
      if (scopeRef.current !== scope || scope.controller) return;
      const controller = new AbortController();
      scope.controller = controller;
      scope.observer = controller;
      const { signal } = controller;
      let sessionLoaded = false;
      try {
        const [state, history] = await Promise.all([
          scope.reader.state(signal),
          scope.reader.history(signal),
        ]);
        signal.throwIfAborted();
        sessionLoaded = true;
        applyHistory(history);
        setLoadError(undefined);
        setReady(true);
        setError(null);

        const store = useAgentStatusStore.getState();
        const local = store.byExperienceId[blockId];
        const stopId = store.pendingStopIds[blockId];
        if (
          stopId &&
          (!state.active_request_id || state.active_request_id === stopId) &&
          (!local || local.requestId === stopId)
        ) {
          void confirmStop(scope, stopId);
          return;
        }
        const requestId =
          scope.requestId ??
          state.active_request_id ??
          (local?.kind === 'working' ? local.requestId : undefined) ??
          (state.status === 'failed' ? history.at(-1)?.request_id : undefined);
        if (!requestId) return;

        scope.stopView?.abort();
        scope.stopView = undefined;
        scope.requestId = requestId;
        if (state.status === 'running') {
          setWorkingRequestId(requestId);
          if (state.active_request_id === requestId)
            setStoppableRequestId(requestId);
          if (local?.requestId !== requestId || local.kind !== 'working')
            useAgentStatusStore.getState().start(blockId, requestId);
          const selection = readAgentSelection(state.selection, requestId);
          if (canDisplaySelection(scope, blockId, selection))
            setTurnSelection(scope, selection);
        }
        await reconcileRequest(scope, requestId, signal, {
          restoredMessage:
            state.status === 'running' ? undefined : history.at(-1),
        });
      } catch (cause) {
        if (signal.aborted) return;
        if (sessionLoaded) {
          reportRecoveryError(scope, cause);
          return;
        }
        // 병렬 조회 중 남은 요청을 취소하고, 턴을 재전송하지 않고 조회만 재시도한다.
        controller.abort();
        setReady(false);
        setHistoryLoaded(true);
        setError(null);
        setLoadError({
          message: normalizeAgentError(cause).info.serverMessage,
          onRetry: restore,
        });
      } finally {
        if (scope.controller === controller) scope.controller = null;
        if (scope.observer === controller) scope.observer = undefined;
      }
    };

    const resume = () => {
      if (scope.requestId) void resumeRequest(scope, scope.requestId);
      else {
        const pending = useAgentStatusStore.getState().pendingStopIds[blockId];
        if (pending && !scope.controller) void confirmStop(scope, pending);
      }
    };
    // 다른 탭에서 시작한 작업을 상태 조회(편집 충돌 후 재조회 포함)가 먼저 발견한 경우.
    const unsubscribe = useAgentStatusStore.subscribe((state, prev) => {
      const status = state.byExperienceId[blockId];
      const previous = prev.byExperienceId[blockId];
      if (
        previous?.kind === 'working' &&
        previous.requestId === scope.requestId &&
        status?.kind !== 'working' &&
        !scope.controller
      ) {
        resume();
        return;
      }
      if (
        status?.kind === 'working' &&
        status.requestId !== previous?.requestId &&
        !scope.controller &&
        !scope.requestId
      )
        void restore();
    });
    void restore();
    window.addEventListener('online', resume);
    window.addEventListener('focus', resume);
    return () => {
      unsubscribe();
      unregister();
      window.removeEventListener('online', resume);
      window.removeEventListener('focus', resume);
      scope.controller?.abort();
      scope.cancelController?.abort();
      scope.stopView?.abort();
      if (scopeRef.current === scope) scopeRef.current = null;
    };
  }, [
    applyHistory,
    authenticated,
    blockId,
    confirmStop,
    historyKey,
    queryClient,
    reconcileRequest,
    reportRecoveryError,
    resumeRequest,
    sessionVersion,
    setTurnSelection,
  ]);

  useEffect(() => {
    const scope = scopeRef.current;
    if (!scope || !activeSelection) return;
    const timeout = window.setTimeout(
      () => {
        if (
          scopeRef.current !== scope ||
          scope.selection?.selection_id !== activeSelection.selection_id
        )
          return;
        setTurnSelection(scope, null);
        setWorkingText('선택 결과를 확인하고 있어요.');
        void resumeRequest(scope, activeSelection.request_id);
      },
      Math.max(0, Date.parse(activeSelection.expires_at) - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [activeSelection, resumeRequest, setTurnSelection]);

  const runTurn = useCallback(
    async (input: TurnInput) => {
      const scope = scopeRef.current;
      if (!scope || !blockId) return;
      const store = useAgentStatusStore.getState();
      const submittedSelection =
        'selection' in input ? input.selection : undefined;
      if (
        submittedSelection &&
        (scope.selection?.selection_id !== submittedSelection.selection_id ||
          !canDisplaySelection(scope, blockId, submittedSelection))
      )
        return;
      // 활성 카드 제출은 재진입·포커스 복귀의 조회보다 우선한다.
      if (
        submittedSelection &&
        scope.observer &&
        scope.controller === scope.observer &&
        !scope.cancelController
      ) {
        scope.observer.abort();
        scope.controller = null;
      }
      if (
        scope.controller ||
        scope.cancelController ||
        (!submittedSelection && !store.reserve(blockId))
      )
        throw new Error(AGENT_BUSY_MESSAGE);

      const controller = new AbortController();
      const { signal } = controller;
      scope.controller = controller;
      let requestId = submittedSelection?.request_id;
      let session: { sessionId: string; ticket: string } | undefined;
      let streamOpened = false;
      let accepted = false;
      setError(null);
      setActionError(undefined);
      if (submittedSelection) setSelectionIssue(undefined);

      try {
        if (!('selection' in input)) {
          const attachmentIds =
            'text' in input
              ? input.attachments.map((file) => file.attachmentId)
              : input.attachmentIds;
          const ticketInput: IssueTicketReqDTO = {
            block_id: blockId,
            ...('requestId' in input && { request_id: input.requestId }),
            ...(attachmentIds.length && { attachment_ids: attachmentIds }),
          };
          const response = await experienceMapAiControllerIssueTicket(
            ticketInput,
            undefined,
            signal,
          );
          signal.throwIfAborted();
          if (!response.result) throw agentHttpError(200, response);
          const { ticket, session_id: sessionId, request_id } = response.result;
          if ('requestId' in input && input.requestId !== request_id)
            throw new ExperienceAgentError(
              '같은 요청의 재시도 티켓을 받지 못했어요.',
              'request',
            );
          requestId = request_id;
          session = { sessionId, ticket };
          scope.stopView?.abort();
          scope.stopView = undefined;
          scope.requestId = requestId;
          store.start(blockId, requestId);
          store.release(blockId);
          setStoppableRequestId(null);
          setWorkingRequestId(requestId);
          setWorkingText(undefined);
          setStopped(undefined);
          if ('text' in input) setFailure(undefined);
        }
        if (!requestId) return;

        const id = requestId;
        const turn: StreamedAgentTurn = {};
        const acceptTurn = () => {
          if (accepted || signal.aborted) return;
          accepted = true;
          if ('text' in input) {
            setLiveTurns((current) => ({
              ...current,
              [id]: {
                text: input.text,
                answers: [],
                attachments: input.attachments,
              },
            }));
            input.onAccepted();
          } else if ('requestId' in input) {
            setFailure(undefined);
            setItems((current) =>
              current.map((item) =>
                item.request_id === id
                  ? { ...item, selection: null, ai_responses: [] }
                  : item,
              ),
            );
            setLiveTurns((current) => ({
              ...current,
              [id]: {
                text: current[id]?.text,
                attachments: current[id]?.attachments,
                answers: [],
              },
            }));
          }
        };
        const onOpen = () => {
          streamOpened = true;
          // 새 메시지만 실제 처리 근거가 생길 때까지 입력과 첨부를 유지한다.
          if (!('text' in input)) acceptTurn();
        };
        const onEvent = (event: StreamEvent) => {
          if (signal.aborted) return;
          const previousExecution = turn.execution;
          const previousCommit = turn.commit;
          const previousSelection = turn.selection;
          const previousFailures = turn.failedAttachmentIds;
          consumeAgentTurnEvent(turn, id, event, setWorkingText, (answer) => {
            acceptTurn();
            setLiveTurns((current) => ({
              ...current,
              [id]: {
                ...current[id],
                answers: [...(current[id]?.answers ?? []), answer],
              },
            }));
          });
          if (isAgentTurnAccepted(turn)) acceptTurn();
          if (
            turn.execution === 'running' &&
            previousExecution !== 'running' &&
            scope.requestId === id
          )
            setStoppableRequestId(id);
          if (
            turn.selection !== previousSelection &&
            canDisplaySelection(scope, blockId, turn.selection)
          )
            setTurnSelection(scope, turn.selection);
          const failedAttachmentIds = turn.failedAttachmentIds;
          if (failedAttachmentIds && failedAttachmentIds !== previousFailures) {
            setLiveTurns((current) => ({
              ...current,
              [id]: {
                ...current[id],
                answers: current[id]?.answers ?? [],
                failedAttachmentIds,
              },
            }));
          }
          if (turn.commit && turn.commit !== previousCommit)
            void syncTurnMap(id, turn.commit, signal);
        };

        let streamError: ExperienceAgentError | undefined;
        try {
          const options = { signal, onOpen, onEvent };
          if ('selection' in input) {
            await scope.reader.withTicket(
              (readSession) =>
                streamExperienceAgentSelection({
                  ...options,
                  ...readSession,
                  requestId: id,
                  selectionId: input.selection.selection_id,
                  candidateIds: input.candidateIds,
                }),
              signal,
            );
          } else if (session && 'text' in input) {
            await streamExperienceAgentChat({
              ...options,
              ...session,
              requestId: id,
              text: input.text,
              contextExperienceId: blockId,
              view,
            });
          } else if (session) {
            await streamExperienceAgentRetry({ ...options, ...session });
          }
        } catch (cause) {
          signal.throwIfAborted();
          streamError = normalizeAgentError(cause);
          const status = streamError.info.status;
          if (status && status >= 400 && status < 500 && status !== 401)
            throw streamError;
        }

        if (turn.status === 'completed') {
          await finishTurn(scope, id, turn, signal);
          return;
        }

        if (
          submittedSelection &&
          scope.selection?.selection_id === submittedSelection.selection_id &&
          canDisplaySelection(scope, blockId, submittedSelection) &&
          turn.error?.info.code === 'selection_overlap'
        ) {
          reportSelectionError(turn.error);
          return;
        }

        if (
          turn.status === 'running' &&
          canDisplaySelection(scope, blockId, turn.selection)
        ) {
          if (
            submittedSelection?.selection_id === turn.selection.selection_id &&
            turn.error
          ) {
            reportSelectionError(turn.error);
          }
          return;
        }

        try {
          await reconcileRequest(scope, id, signal, {
            onFound: (result) => {
              if (result.request_id !== id) return;
              if ('text' in input || result.status !== 'failed') acceptTurn();
            },
            streamed: turn,
          });
          const selectionError = turn.error ?? streamError;
          if (
            submittedSelection &&
            scope.selection?.selection_id === submittedSelection.selection_id &&
            selectionError
          ) {
            reportSelectionError(selectionError);
          }
        } catch (cause) {
          signal.throwIfAborted();
          const recoveryError = normalizeAgentError(cause);
          if (recoveryError.info.status === 404 && !streamOpened && !accepted)
            throw streamError ?? turn.error ?? recoveryError;
          if (turn.status === 'failed' || recoveryError.info.status === 404) {
            const error = turn.error ?? streamError ?? recoveryError;
            await finishTurn(
              scope,
              id,
              {
                status: 'failed',
                error: new ExperienceAgentError(error.message, error.source, {
                  ...error.info,
                  retryable: false,
                }),
              },
              signal,
            );
          } else {
            // 포커스 복귀나 재접속에서 같은 요청의 조회를 이어간다.
            reportActionError(
              submittedSelection ? '전송' : '작업 결과 조회',
              turn.error ?? streamError ?? recoveryError,
            );
          }
        }
      } catch (cause) {
        signal.throwIfAborted();
        const error = normalizeAgentError(cause);
        if (!submittedSelection && requestId && scope.requestId === requestId) {
          resetTurn(scope);
          if (
            useAgentStatusStore.getState().byExperienceId[blockId]
              ?.requestId === requestId
          )
            store.clear(blockId);
        }
        if (
          'requestId' in input &&
          (error.info.code === 'retry_not_allowed' ||
            error.info.code === 'retry_expired' ||
            error.info.status === 410)
        )
          setFailure({ requestId: input.requestId, error });
        throw error;
      } finally {
        if (!submittedSelection && !requestId) store.release(blockId);
        if (scope.controller === controller) scope.controller = null;
      }
    },
    [
      blockId,
      finishTurn,
      reconcileRequest,
      syncTurnMap,
      reportActionError,
      reportSelectionError,
      resetTurn,
      setTurnSelection,
      view,
    ],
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
    if (
      !blockId ||
      !scope?.requestId ||
      scope.requestId !== stoppableRequestId ||
      scope.cancelController
    )
      return;
    const requestId = scope.requestId;
    const controller = new AbortController();
    scope.cancelController = controller;
    setStopping(true);
    try {
      await scope.reader.withTicket(
        ({ sessionId, ticket }) =>
          cancelRequestApiV1ExperienceMapSessionsSessionIdRequestsRequestIdCancelPost(
            sessionId,
            requestId,
            agentAuth(ticket),
            controller.signal,
          ),
        controller.signal,
      );
      if (scopeRef.current !== scope || scope.requestId !== requestId) return;
      scope.controller?.abort();
      scope.controller = null;
      resetTurn(scope);
      useAgentStatusStore.getState().acceptStop(blockId, requestId);
      void confirmStop(scope, requestId);
    } catch (cause) {
      if (!controller.signal.aborted && scope.requestId === requestId) {
        setStopping(false);
        throw normalizeAgentError(cause);
      }
    } finally {
      if (scope.cancelController === controller)
        scope.cancelController = undefined;
    }
  }, [blockId, confirmStop, resetTurn, stoppableRequestId]);

  const submitSelection = useCallback(
    async (selectionId: string, ids: readonly string[]) => {
      const selection = scopeRef.current?.selection;
      if (!selection || selection.selection_id !== selectionId) return;
      const candidateIds = validCandidateIds(selection, ids);
      if (candidateIds.length) await runTurn({ selection, candidateIds });
    },
    [runTurn],
  );

  const messages = mergeAgentMessages(items, liveTurns);
  if (revertedMessageId) {
    const reverted = messages.find(
      (message) => message.id === revertedMessageId,
    );
    if (reverted) reverted.reverted = true;
  }
  const target = findRevertibleAnswer(messages, revertibleRequestId);
  if (
    blockId &&
    ready &&
    !locked &&
    !stopped &&
    revertibleRequestId &&
    target &&
    !target.reverted
  ) {
    // 되돌리기 실패 후 같은 버전을 다시 받아도 서버가 허용한 마지막 턴의 편집 기준을 갱신한다.
    const messageId = target.id;
    target.id = `${messageId}:map:${mapSnapshotId}`;
    target.onRevert = async () => {
      const scope = scopeRef.current;
      setError(null);
      try {
        await revertAgentCommit(blockId, revertibleRequestId);
        if (scope === scopeRef.current) setRevertedMessageId(messageId);
      } catch (cause) {
        if (scope === scopeRef.current && cause instanceof ExperienceAgentError)
          setError(cause.info.serverMessage ?? null);
        throw cause;
      }
    };
  }
  const conversation: AgentConversation = {
    messages,
    loadError,
    isWorking: Boolean(workingRequestId),
    workingText,
    stopping,
    stopped,
    actionError: actionError
      ? { action: actionError, onDismiss: () => setActionError(undefined) }
      : undefined,
    ...(activeSelection && {
      activeSelection: {
        selection: activeSelection,
        issue: selectionIssue,
        onSubmit: submitSelection,
      },
    }),
    ...(failure && {
      failure: {
        nodeId: failure.error.info.failedNode ?? 'unknown',
        code: failure.error.info.code,
        message: failure.error.info.serverMessage,
        retryable: canRetryAgentFailure(failure.error),
        ...(canRetryAgentFailure(failure.error) && {
          onRetry: () =>
            runTurn({
              requestId: failure.requestId,
              attachmentIds: getRetryAttachmentIds(
                failure.requestId,
                items,
                liveTurns,
              ),
            }),
        }),
      },
    }),
  };

  return {
    conversation,
    send,
    stop:
      stoppableRequestId !== null && stoppableRequestId === workingRequestId
        ? stop
        : undefined,
    ready,
    historyLoaded,
    isWorking: Boolean(workingRequestId),
    error,
  };
}
