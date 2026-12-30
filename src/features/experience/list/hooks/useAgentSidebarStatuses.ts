'use client';

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useExperienceMapAiControllerGetActivityStatuses } from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { useAgentStatusStore } from '@/features/experience/list/model/agentStatusStore';
import { readCompletedCommit } from '../api/experienceAgentTurn';
import { refreshCommittedMap } from '@/features/experience/list/api/experienceMapSync';

/** 양쪽 활동 목록에 표시할 상태를 한 번에 읽고, 작업 중일 때만 재조회한다. */
export function useAgentSidebarStatuses() {
  const queryClient = useQueryClient();
  const accessToken = useAuthStore((state) => state.accessToken);
  const isContentLoading = useExperienceListStore(
    (state) => state.isContentLoading,
  );
  const statuses = useAgentStatusStore((state) => state.byExperienceId);
  const syncFromServer = useAgentStatusStore((state) => state.syncFromServer);
  const reset = useAgentStatusStore((state) => state.reset);
  const query = useExperienceMapAiControllerGetActivityStatuses({
    query: {
      enabled: Boolean(accessToken) && !isContentLoading,
      staleTime: Infinity,
      refetchOnMount: 'always',
      refetchOnWindowFocus: false,
      retry: false,
      refetchInterval: (current) =>
        current.state.data?.result?.some((item) => item.status === 'running') ||
        Object.values(statuses).some((status) => status.kind === 'working')
          ? 5000
          : false,
    },
  });

  useEffect(() => {
    if (!accessToken) reset();
  }, [accessToken, reset]);

  useEffect(() => {
    if (!accessToken || !query.data?.result) return;
    const currentStatuses = useAgentStatusStore.getState().byExperienceId;
    const completed = query.data.result.filter((item) => {
      const previous = currentStatuses[item.block_id];
      return (
        item.status === 'completed' &&
        previous?.kind === 'working' &&
        previous.requestId === item.request_id
      );
    });
    syncFromServer(query.data.result);
    // completed에는 일반 대화도 포함된다. 실제 저장 결과가 있는 요청만 맵에 반영한다.
    const session = useAuthStore.getState().sessionVersion;
    for (const { block_id, request_id } of completed) {
      void queryClient
        .fetchQuery({
          queryKey: ['experience-agent-commit', session, block_id, request_id],
          queryFn: async ({ signal }) => {
            if (session !== useAuthStore.getState().sessionVersion) return null;
            return (
              (await readCompletedCommit(block_id, request_id, signal)) ?? null
            );
          },
          retry: 1,
        })
        .then((commit) => {
          if (commit && session === useAuthStore.getState().sessionVersion)
            return refreshCommittedMap(commit);
        })
        .catch(() => {
          // 조회 실패를 편집 저장 실패로 표시하거나 복구 사본을 덮어쓰지 않는다.
          if (session === useAuthStore.getState().sessionVersion)
            console.error(
              '[experience-map] 활동 저장 결과 조회 실패',
              request_id,
            );
        });
    }
  }, [accessToken, query.data, queryClient, syncFromServer]);
}
