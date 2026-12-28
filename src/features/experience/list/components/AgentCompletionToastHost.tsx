'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAgentStatusStore } from '@/features/experience/list/model/agentStatusStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { AGENT_TOAST_DURATION_MS, AgentToast } from './agent/AgentToast';

export type AgentFloatingNoticeKind = 'success' | 'error' | 'selectionWaiting';

type AgentFloatingNotice = {
  experienceId: string;
  requestId: string;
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
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const [notices, setNotices] = useState<AgentFloatingNotice[]>([]);
  const notice = notices[0];

  useEffect(() => {
    return useAgentStatusStore.subscribe((state, previous) => {
      for (const [experienceId, status] of Object.entries(
        state.byExperienceId,
      )) {
        const before = previous.byExperienceId[experienceId];
        if (
          (status.kind !== 'success' && status.kind !== 'error') ||
          before?.kind !== 'working' ||
          before.requestId !== status.requestId
        )
          continue;

        const list = useExperienceListStore.getState();
        const alreadyViewing =
          pathnameRef.current === '/experience/workspace' &&
          list.agentOpen &&
          list.selection?.kind === 'experience' &&
          list.selection.id === experienceId;
        if (alreadyViewing) continue;

        const experience = list.experiences.find(
          (item) => item.id === experienceId,
        );
        setNotices((current) => [
          ...current,
          {
            experienceId,
            requestId: status.requestId,
            experienceName: experience?.name ?? '해당 활동',
            kind: status.kind === 'error' ? 'error' : 'success',
          },
        ]);
      }
    });
  }, []);

  const dismiss = () => setNotices((current) => current.slice(1));
  const confirm = () => {
    if (!notice) return;
    const list = useExperienceListStore.getState();
    if (!list.agentOpen) list.toggleAgent();
    list.selectExperience(notice.experienceId);
    if (pathname !== '/experience/workspace') {
      router.push('/experience/workspace?view=list');
    } else {
      window.dispatchEvent(
        new CustomEvent('experience-agent:focus', {
          detail: notice.experienceId,
        }),
      );
    }
    dismiss();
  };

  return notice ? (
    <AgentToast
      key={`${notice.experienceId}:${notice.requestId}:${notice.kind}`}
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
