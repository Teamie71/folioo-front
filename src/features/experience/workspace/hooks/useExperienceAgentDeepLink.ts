'use client';

import { useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAgentStatusStore } from '@/features/experience/list/model/agentStatusStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { WORKSPACE_ACTIVITY_PARAM } from '@/features/experience/workspace/model/workspaceView';

/** 맵 조회 후 카카오톡에서 전달된 활동 ID를 한 번만 적용한다. */
export function useExperienceAgentDeepLink(
  isLoading: boolean,
  onOpen?: (blockId: string) => void,
) {
  const blockId = useSearchParams().get(WORKSPACE_ACTIVITY_PARAM);
  const router = useRouter();
  const accessToken = useAuthStore((state) => state.accessToken);
  const sessionRestoreAttempted = useAuthStore(
    (state) => state.sessionRestoreAttempted,
  );
  const experiences = useExperienceListStore((state) => state.experiences);
  const selectExperience = useExperienceListStore(
    (state) => state.selectExperience,
  );
  const requested = useAgentStatusStore((s) => s.requestedChatId);
  useEffect(() => {
    if (!onOpen) return;
    return () => useAgentStatusStore.setState({ mobileChatId: null });
  }, [onOpen]);
  const handledId = useRef<string | null>(null);

  useEffect(() => {
    if (!blockId || !sessionRestoreAttempted || accessToken) return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    router.replace(`/login?redirect_to=${encodeURIComponent(returnTo)}`);
  }, [accessToken, blockId, router, sessionRestoreAttempted]);

  useEffect(() => {
    if (!blockId || !accessToken || isLoading || handledId.current === blockId)
      return;
    if (!experiences.some((experience) => experience.id === blockId)) return;

    handledId.current = blockId;
    selectExperience(blockId);
    onOpen?.(blockId);
  }, [accessToken, blockId, experiences, isLoading, onOpen, selectExperience]);

  useEffect(() => {
    if (!requested || !accessToken || isLoading) return;
    if (!experiences.some((e) => e.id === requested)) {
      useAgentStatusStore.setState({ requestedChatId: null });
      return;
    }
    if (onOpen) {
      onOpen(requested);
      useAgentStatusStore.setState({
        requestedChatId: null,
        mobileChatId: requested,
      });
      return;
    }
    selectExperience(requested);
    useExperienceListStore.setState({ agentOpen: true });
    useAgentStatusStore.setState({ requestedChatId: null });
    window.dispatchEvent(
      new CustomEvent('experience-agent:focus', { detail: requested }),
    );
  }, [
    requested,
    accessToken,
    isLoading,
    experiences,
    onOpen,
    selectExperience,
  ]);
}
