'use client';

import { useAgentTextDraft } from '@/features/experience/list/model/agentStatusStore';
import { ExperienceAgentMain } from '@/features/experience/list/components/ExperienceAgentMain';
import { useAgentSeen } from '@/features/experience/list/hooks/useAgentSeen';
import { useExperienceAgent } from '@/features/experience/list/hooks/useExperienceAgent';
import { useAgentAttachments } from '@/features/experience/list/hooks/useAgentAttachments';
import type { WorkspaceView } from '@/features/experience/workspace/model/workspaceView';
import { useAuthStore } from '@/store/useAuthStore';

type Props = {
  experienceId: string;
  view: WorkspaceView;
  sheetReady: boolean;
};

export function MobileConnectedAgent({
  experienceId,
  view,
  sheetReady,
}: Props) {
  const agent = useExperienceAgent(experienceId, view);
  const accessToken = useAuthStore((state) => state.accessToken);
  const sessionRestoreAttempted = useAuthStore(
    (state) => state.sessionRestoreAttempted,
  );
  const [input, setInput] = useAgentTextDraft(experienceId);
  const attachments = useAgentAttachments(experienceId, setInput);

  useAgentSeen(experienceId, true);

  return (
    <ExperienceAgentMain
      mobile
      conversation={{
        ...agent.conversation,
        actionError: sheetReady
          ? (attachments.actionError ?? agent.conversation.actionError)
          : undefined,
      }}
      input={input}
      onInputChange={setInput}
      {...attachments.composerProps(agent.send)}
      onStop={agent.stop}
      ready={agent.ready}
      historyLoading={
        !sessionRestoreAttempted ||
        (Boolean(accessToken) && !agent.historyLoaded)
      }
      isWorking={agent.isWorking}
      error={agent.error}
    />
  );
}
