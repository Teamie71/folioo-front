'use client';

import { useEffect, useRef } from 'react';
import { isAxiosError } from 'axios';
import { useExperienceMapAiControllerGetActivityStatuses } from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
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
  const session = useAuthStore((s) => s.sessionVersion);
  // 패널이 처음부터 열려 있으면 상태 조회가 시작되기 전에도 마운트될 수 있다.
  // 기존 사이드바 쿼리의 첫 결과를 구독하되 여기서 GET을 추가로 시작하지 않는다.
  const { isFetched, isFetching } =
    useExperienceMapAiControllerGetActivityStatuses({
      query: { enabled: false },
    });
  const marked = useRef<{
    id: string;
    session: number;
    result?: AgentStatus;
  } | null>(null);
  const retryTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!active) {
      marked.current = null;
      return;
    }
    useAgentStatusStore.setState({ viewingId: id });
    return () => {
      window.clearTimeout(retryTimer.current);
      if (useAgentStatusStore.getState().viewingId === id)
        useAgentStatusStore.setState({ viewingId: null });
    };
  }, [active, id, session]);

  useEffect(() => {
    // 진입 전에 시작한 상태 조회가 늦게 도착해 같은 결과를 다시 확인하지 않도록 한다.
    if (!active || (!status && (!isFetched || isFetching))) return;
    const result = status?.kind === 'working' ? undefined : status;
    if (
      marked.current?.id === id &&
      marked.current.session === session &&
      (!result || marked.current.result === result)
    )
      return;
    const mark = { id, result, session };
    marked.current = mark;
    const confirm = async (retry: boolean) => {
      try {
        await markAgentStatusSeen(id);
        const store = useAgentStatusStore.getState();
        // 재시도는 같은 요청 ID를 사용한다. 새 실행의 결과를 지우지 않는다.
        if (result && store.byExperienceId[id] === result)
          store.acknowledge(id, result.requestId);
      } catch (error) {
        // seen은 최신 결과에 적용되므로 같은 채팅과 결과를 보고 있을 때만 한 번 재시도한다.
        if (
          !retry ||
          !result ||
          !isAxiosError(error) ||
          (error.response && error.response.status < 500)
        )
          return;
        const stillViewing = () => {
          const store = useAgentStatusStore.getState();
          return (
            marked.current === mark &&
            useAuthStore.getState().sessionVersion === session &&
            store.viewingId === id &&
            store.byExperienceId[id] === result
          );
        };
        if (!stillViewing()) return;
        retryTimer.current = window.setTimeout(() => {
          if (stillViewing()) void confirm(false);
        }, 1000);
      }
    };
    void confirm(true);
  }, [active, id, session, status, isFetched, isFetching]);
}
