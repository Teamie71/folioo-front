'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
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

type Notice =
  | AgentFloatingNotice
  | {
      kind: 'locked';
      edit: NonNullable<
        ReturnType<typeof useAgentStatusStore.getState>['blockedEdit']
      >;
    };

export function formatAgentFloatingNoticeMessage(
  kind: AgentFloatingNoticeKind,
  experienceName: string,
): string {
  if (kind === 'error') {
    return `${experienceName} 에이전트가 작업에 실패했어요.`;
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
  const [notices, setNotices] = useState<Notice[]>([]);
  const [focused, setFocused] = useState(false);
  const stack = useRef<HTMLDivElement>(null);
  const hasNotices = useRef(false);
  const reducedMotion = useReducedMotion();

  // inline 배치에서도 탭을 떠난 동안에는 자동 닫힘 시간을 세지 않는다.
  useEffect(() => {
    const update = () =>
      setFocused(document.visibilityState === 'visible' && document.hasFocus());
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
    };
  }, []);

  // 퇴장하는 알림의 자리를 페이드아웃이 끝날 때까지 유지한다.
  useLayoutEffect(() => {
    hasNotices.current = notices.length > 0;
    const container = stack.current;
    if (!container || !hasNotices.current) return;
    container.style.minHeight = `min(${container.offsetHeight}px, 100dvh - 48px)`;
  }, [notices]);

  const handleExitComplete = () => {
    // 퇴장 도중 새 알림이 도착했다면 현재 묶음의 높이를 유지한다.
    if (!hasNotices.current && stack.current)
      stack.current.style.minHeight = '';
  };

  useEffect(() => {
    return useAgentStatusStore.subscribe((state, previous) => {
      if (
        state.byExperienceId === previous.byExperienceId &&
        state.viewingId === previous.viewingId &&
        state.blockedEdit === previous.blockedEdit
      )
        return;
      const additions: Notice[] = [];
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
      if (state.blockedEdit && state.blockedEdit !== previous.blockedEdit)
        additions.push({ kind: 'locked', edit: state.blockedEdit });
      setNotices((current) => {
        const remaining = current.filter((item) => {
          if (item.kind === 'locked')
            return (
              item.edit === state.blockedEdit &&
              state.byExperienceId[item.edit.id] === item.edit.status
            );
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

  const dismiss = (notice: Notice) => {
    if (
      notice.kind === 'locked' &&
      useAgentStatusStore.getState().blockedEdit === notice.edit
    )
      useAgentStatusStore.setState({ blockedEdit: null });
    setNotices((current) => current.filter((item) => item !== notice));
  };
  const confirm = (notice: AgentFloatingNotice) => {
    useAgentStatusStore.setState({ requestedChatId: notice.experienceId });
    if (pathname !== '/experience/workspace')
      router.push('/experience/workspace?view=list');
    dismiss(notice);
  };

  return (
    <div
      ref={stack}
      className='pointer-events-none fixed right-[20px] bottom-[24px] z-[1000] flex max-h-[calc(100dvh-48px)] max-w-[calc(100vw-36px)] flex-col items-end gap-[8px]'
    >
      <AnimatePresence onExitComplete={handleExitComplete}>
        {notices.map((notice) => (
          <motion.div
            key={
              notice.kind === 'locked'
                ? `locked:${notice.edit.id}:${notice.edit.status.requestId}`
                : `${notice.experienceId}:${notice.requestId}:${notice.selectionId ?? notice.kind}`
            }
            layout={reducedMotion ? false : 'position'}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            transition={{ duration: reducedMotion ? 0 : 0.2 }}
            className={`flex max-w-full shrink-0 ${notice.kind !== 'locked' ? 'pointer-events-auto' : ''}`}
          >
            <AgentToast
              placement='inline'
              duration={focused ? AGENT_TOAST_DURATION_MS : null}
              showIcon={notice.kind === 'locked'}
              message={
                notice.kind === 'locked'
                  ? 'AI 에이전트가 작업 중인 활동은 편집할 수 없어요.'
                  : formatAgentFloatingNoticeMessage(
                      notice.kind,
                      notice.experienceName,
                    )
              }
              action={
                notice.kind === 'locked'
                  ? undefined
                  : {
                      label: '확인하기',
                      onClick: () => confirm(notice),
                    }
              }
              onDismiss={() => dismiss(notice)}
            />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
