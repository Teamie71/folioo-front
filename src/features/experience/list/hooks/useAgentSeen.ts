'use client';

import { useEffect, useRef } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { getExperienceMapAiControllerGetActivityStatusesQueryKey } from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import { useAuthStore } from '@/store/useAuthStore';
import { markAgentStatusSeen } from '../api/experienceAgentStatus';
import {
  useAgentStatusStore,
  type AgentStatus,
} from '../model/agentStatusStore';

export function useAgentSeen(id: string, visible: boolean) {
  const active =
    useAuthStore((s) => !!s.accessToken) && visible && /^\d+$/.test(id);
  const status = useAgentStatusStore((s) => s.byExperienceId[id]);
  const fetchingStatuses = useIsFetching({
    queryKey: getExperienceMapAiControllerGetActivityStatusesQueryKey(),
  });
  const marked = useRef<{ id: string; result?: AgentStatus } | null>(null);

  useEffect(() => {
    if (!active) {
      marked.current = null;
      return;
    }
    useAgentStatusStore.setState({ viewingId: id });
    return () => {
      if (useAgentStatusStore.getState().viewingId === id)
        useAgentStatusStore.setState({ viewingId: null });
    };
  }, [active, id]);

  useEffect(() => {
    // 진입 전에 시작한 상태 조회가 늦게 도착해 같은 결과를 다시 확인하지 않도록 한다.
    if (!active || (!status && fetchingStatuses > 0)) return;
    const result = status?.kind === 'working' ? undefined : status;
    if (
      marked.current?.id === id &&
      (!result || marked.current.result === result)
    )
      return;
    const mark = { id, result };
    marked.current = mark;
    void markAgentStatusSeen(id)
      .then(() => {
        const store = useAgentStatusStore.getState();
        // 재시도는 같은 요청 ID를 사용한다. 새 실행의 결과를 지우지 않는다.
        if (result && store.byExperienceId[id] === result)
          store.acknowledge(id, result.requestId);
      })
      .catch(() => {
        if (marked.current === mark) marked.current = null;
      });
  }, [active, id, status, fetchingStatuses]);
}
