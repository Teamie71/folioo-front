'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAgentSidebarStatuses } from '../hooks/useAgentSidebarStatuses';
import { useAgentStatusStore } from '@/features/experience/list/model/agentStatusStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { AGENT_TOAST_DURATION_MS, AgentToast } from './agent/AgentToast';

export type AgentFloatingNoticeKind = 'success' | 'error' | 'selectionWaiting';

type AgentFloatingNotice = {
  experienceId: string;
  requestId: string;
  selectionId?: string;
  experienceName: string;
  kind: AgentFloatingNoticeKind;
};

export function formatAgentFloatingNoticeMessage(
  kind: AgentFloatingNoticeKind,
  experienceName: string,
): string {
  if (kind === 'error') {
    return `${experienceName} 에이전트가 작업을 완료하지 못했어요.`;
  }
  if (kind === 'selectionWaiting') {
    return `${experienceName} 에이전트가 경험 선택을 기다리고 있어요.`;
  }
  return `${experienceName} 에이전트가 작업을 완료했어요.`;
}

/** 다른 활동이나 화면을 보는 동안 완료·실패·경험 선택 대기 상태의 에이전트 응답을 알린다. */
export function AgentCompletionToastHost() {
  const pathname = usePathname();
  const router = useRouter();
  useAgentSidebarStatuses(pathname === '/experience/workspace');
  const [notices, setNotices] = useState<AgentFloatingNotice[]>([]);
  const notice = notices[0];
  const blockedEdit = useAgentStatusStore(({ blockedEdit, byExperienceId }) =>
    blockedEdit && byExperienceId[blockedEdit.id] === blockedEdit.status
      ? blockedEdit
      : null,
  );

  useEffect(() => {
    return useAgentStatusStore.subscribe((state, previous) => {
      if (
        state.byExperienceId === previous.byExperienceId &&
        state.viewingId === previous.viewingId
      )
        return;
      const additions: AgentFloatingNotice[] = [];
      for (const [experienceId, status] of Object.entries(
        state.byExperienceId,
      )) {
        const before = previous.byExperienceId[experienceId];
        const stoppedRequest =
          previous.pendingStopIds[experienceId] === status.requestId &&
          status.kind !== 'working';
        if (
          experienceId === state.viewingId ||
          (!stoppedRequest &&
            (before?.kind !== 'working' ||
              before.requestId !== status.requestId))
        )
          continue;
        if (
          status.kind === 'working' &&
          (!status.selectionId || status.selectionId === before.selectionId)
        )
          continue;
        const experience = useExperienceListStore
          .getState()
          .experiences.find((item) => item.id === experienceId);
        additions.push({
          experienceId,
          requestId: status.requestId,
          selectionId: status.selectionId,
          experienceName: experience?.name ?? '해당 활동',
          kind: status.kind === 'working' ? 'selectionWaiting' : status.kind,
        });
      }
      setNotices((current) => {
        const remaining = current.filter((item) => {
          const status = state.byExperienceId[item.experienceId];
          return (
            item.experienceId !== state.viewingId &&
            status?.requestId === item.requestId &&
            (item.kind === 'selectionWaiting'
              ? status.selectionId === item.selectionId
              : item.kind === status.kind)
          );
        });
        return !additions.length && remaining.length === current.length
          ? current
          : [...remaining, ...additions];
      });
    });
  }, []);

  const dismiss = () => setNotices((current) => current.slice(1));
  const confirm = () => {
    if (!notice) return;
    useAgentStatusStore.setState({ requestedChatId: notice.experienceId });
    if (pathname !== '/experience/workspace')
      router.push('/experience/workspace?view=list');
    dismiss();
  };

  if (blockedEdit) {
    return (
      <AgentToast
        key={`locked:${blockedEdit.id}:${blockedEdit.status.requestId}`}
        appearance='floating'
        placement='bottomRight'
        duration={AGENT_TOAST_DURATION_MS}
        showIcon
        message='AI 에이전트가 작업 중인 활동은 편집할 수 없어요.'
        onDismiss={() => useAgentStatusStore.setState({ blockedEdit: null })}
      />
    );
  }

  return notice ? (
    <AgentToast
      key={`${notice.experienceId}:${notice.requestId}:${notice.selectionId ?? notice.kind}`}
      appearance='floating'
      placement='bottomRight'
      duration={AGENT_TOAST_DURATION_MS}
      message={formatAgentFloatingNoticeMessage(
        notice.kind,
        notice.experienceName,
      )}
      action={{
        label: '확인하기',
        onClick: confirm,
      }}
      onDismiss={dismiss}
    />
  ) : null;
}
