'use client';

import { useEffect, useRef } from 'react';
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
    if (!active) return;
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
  }, [active, id, status]);
}
