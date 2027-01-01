'use client';

import { useEffect } from 'react';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  experienceMapAiControllerGetActivityStatuses,
  useExperienceMapAiControllerGetActivityStatuses,
} from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import type { ActivityStatusResDTO } from '@/api/models/activityStatusResDTO';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { useAgentStatusStore } from '../model/agentStatusStore';
import { isAgentSelectionOpen } from '../model/agentSelection';
import {
  getSessionAgentReader,
  hasAgentReader,
  readAgentSelection,
  readCompletedCommit,
} from '../api/experienceAgentTurn';
import {
  refreshCommittedMap,
  refreshRevertEligibility,
} from '../api/experienceMapSync';

// BE의 running만으로는 선택 대기를 구분할 수 없다. 열린 채팅은 기존 SSE와 복구 로직에서 처리한다.
async function checkBackgroundSelection(
  client: QueryClient,
  session: number,
  { block_id: id, request_id: requestId }: ActivityStatusResDTO,
) {
  const observed = useAgentStatusStore.getState().byExperienceId[id];
  if (
    hasAgentReader(id) ||
    observed?.kind !== 'working' ||
    observed.requestId !== requestId
  )
    return;
  try {
    const detail = await client.fetchQuery({
      queryKey: ['experience-agent-selection', session, id, requestId],
      queryFn: ({ signal }) =>
        getSessionAgentReader(client, session, id).request(requestId, signal),
      staleTime: 0,
      retry: false,
    });
    const store = useAgentStatusStore.getState();
    if (
      session !== useAuthStore.getState().sessionVersion ||
      hasAgentReader(id) ||
      store.byExperienceId[id] !== observed ||
      detail.request_id !== requestId ||
      detail.status !== 'running'
    )
      return;
    const selection = readAgentSelection(detail.selection, requestId);
    store.setSelection(
      id,
      requestId,
      selection?.activity_id === id && isAgentSelectionOpen(selection)
        ? selection.selection_id
        : undefined,
    );
  } catch {
    // 일시적인 조회 실패로 잠금을 해제하지 않는다. 다음 상태 조회 시 다시 확인한다.
  }
}

// 열린 대화의 되돌리기 가능 여부는 해당 채팅에서 확인한다.
async function syncCompletedMap(
  client: QueryClient,
  session: number,
  { block_id: id, request_id: requestId }: ActivityStatusResDTO,
) {
  const background = !hasAgentReader(id);
  if (background)
    useExperienceListStore.getState().invalidatePreviousRevert(id, requestId);
  try {
    const commit = await client.fetchQuery({
      queryKey: ['experience-agent-commit', session, id, requestId],
      queryFn: async ({ signal }) => {
        if (session !== useAuthStore.getState().sessionVersion) return null;
        const reader = getSessionAgentReader(client, session, id);
        return (
          (await readCompletedCommit(id, requestId, signal, reader)) ?? null
        );
      },
      retry: 1,
    });
    if (session !== useAuthStore.getState().sessionVersion) return;
    if (commit) await refreshCommittedMap(commit);
    else if (background) await refreshRevertEligibility(id, requestId);
  } catch {
    if (session === useAuthStore.getState().sessionVersion)
      console.error('[experience-map] 활동 저장 결과 조회 실패', requestId);
  }
}

/** 워크스페이스 진입 시 조회하고, 진행 중인 활동이 있으면 다른 화면에서도 추적한다. */
export function useAgentSidebarStatuses(inWorkspace: boolean) {
  const client = useQueryClient();
  const authenticated = useAuthStore((s) => !!s.accessToken);
  const session = useAuthStore((s) => s.sessionVersion);
  const loading = useExperienceListStore((s) => s.isContentLoading);
  const running = useAgentStatusStore((s) =>
    Object.values(s.byExperienceId).some((status) => status.kind === 'working'),
  );
  useEffect(() => {
    if (!authenticated) useAgentStatusStore.getState().reset();
  }, [authenticated]);

  useExperienceMapAiControllerGetActivityStatuses({
    query: {
      enabled: authenticated && ((inWorkspace && !loading) || running),
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: false,
      refetchInterval: running ? 5000 : false,
      queryFn: async ({ signal }) => {
        const before = useAgentStatusStore.getState().byExperienceId;
        const response = await experienceMapAiControllerGetActivityStatuses(
          undefined,
          signal,
        );
        signal.throwIfAborted();
        if (
          !response.result ||
          session !== useAuthStore.getState().sessionVersion
        )
          return response;

        const store = useAgentStatusStore.getState();
        store.syncFromServer(response.result, before);
        for (const row of response.result) {
          const previous = store.byExperienceId[row.block_id];
          if (row.status === 'running')
            void checkBackgroundSelection(client, session, row);
          if (
            row.status === 'completed' &&
            previous?.kind === 'working' &&
            previous === before[row.block_id] &&
            previous.requestId === row.request_id
          )
            void syncCompletedMap(client, session, row);
        }
        return response;
      },
    },
  });
}
