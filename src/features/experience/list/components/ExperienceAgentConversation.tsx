'use client';

import { Fragment, useRef, useState } from 'react';
import type { SelectionRequiredEvent, SelectionResult } from '@/api/ai/models';
import styles from '@/styles/experience-agent.module.css';
import { AGENT_BUSY_MESSAGE } from '@/features/experience/list/model/agentStatusStore';
import type { AgentMessageAttachment as StoredAttachment } from '../model/agentAttachments';
import { AgentActionButton } from './agent/AgentActionButton';
import { AgentErrorState } from './agent/AgentErrorState';
import { formatAgentActionErrorMessage } from './agent/AgentToast';
import {
  AgentResponseTurn,
  type AgentSelectedExperiencesData,
  type AgentSelectionCardData,
} from './agent/AgentResponseTurn';
import {
  AgentUserMessage,
  type AgentMessageAttachment,
} from './agent/AgentUserMessage';
import {
  AgentWorkingIndicator,
  DEFAULT_WORKING_DESCRIPTION,
} from './agent/AgentWorkingIndicator';

export type AgentChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** 서버가 카카오톡 전송 출처를 제공하면 표시한다. */
  source?: 'kakao';
  /** 기존 단일 첨부 호환 필드 */
  attachment?: { name: string; size?: number };
  /** v.3A 다중 파일 첨부 (`default` · `uploading` · `error`) */
  attachments?: readonly (AgentMessageAttachment &
    Pick<StoredAttachment, 'attachmentId' | 'failed'>)[];
  /** 성공 응답에만 제공. 실제 복원이 성공한 뒤 resolve해야 한다. */
  onRevert?: () => Promise<void>;
  reverted?: boolean;
  /** 되돌리기 진행 중 상태 표시 */
  reverting?: boolean;
  /** 중지된 요청 상태 표시 */
  stopped?: boolean;
  /** 경험 선택 질문 카드 */
  selectionCard?: AgentSelectionCardData;
  selectionResult?: SelectionResult;
  /** 선택 완료 후 `선택된 경험` 인라인 아코디언 */
  selectedExperiences?: AgentSelectedExperiencesData;
};

export type AgentConversation = {
  messages: readonly AgentChatMessage[];
  isWorking?: boolean;
  workingText?: string;
  /** 작업 중 보조 문구 (`null`이면 숨김) */
  workingDescription?: string | null;
  stopping?: boolean;
  notice?: string;
  activeSelection?: {
    selection: SelectionRequiredEvent;
    issue?: { message: string; candidateIds?: string[] };
    onSubmit: (
      selectionId: string,
      candidateIds: readonly string[],
    ) => Promise<void>;
  };
  failure?: {
    nodeId: string;
    code?: string;
    message?: string;
    retryable?: boolean;
    /** 실패한 노드를 전달받아 재실행하고 대화 상태를 갱신한다. */
    onRetry?: (nodeId: string) => Promise<void>;
  };
  /** 채팅 내역 불러오기 실패 상태 */
  loadError?: {
    message?: string;
    onRetry?: () => void | Promise<void>;
  };
};

function getSelectionDescription({
  selection,
  issue,
}: NonNullable<AgentConversation['activeSelection']>) {
  const relatedIds = new Set(issue?.candidateIds);
  const summaries = selection.candidates
    .filter(({ candidate_id }) => relatedIds.has(candidate_id))
    .map(({ summary }) => summary)
    .join(', ');

  return (
    [issue?.message, summaries, ...(selection.notices ?? [])]
      .filter(Boolean)
      .join(' ') || undefined
  );
}

function AgentFailure({
  failure,
  onActionError,
}: {
  failure: NonNullable<AgentConversation['failure']>;
  onActionError?: (message: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [retryError, setRetryError] = useState<string>();
  const inFlight = useRef(false);

  const retry = async () => {
    if (!failure.onRetry || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setRetryError(undefined);
    try {
      await failure.onRetry(failure.nodeId);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (cause instanceof Error && cause.message === AGENT_BUSY_MESSAGE)
        onActionError?.(AGENT_BUSY_MESSAGE);
      else
        setRetryError(
          cause instanceof Error
            ? cause.message
            : '다시 시도하지 못했어요. 잠시 후 다시 시도해 주세요.',
        );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <div className={styles.failure}>
      <p role='alert' className={styles.assistantMessage}>
        {failure.message ?? '앗, 작업 중 오류가 발생했어요.'}
        {!failure.message && failure.onRetry && (
          <>
            <br />
            아래 버튼을 눌러 다시 시도해 주세요.
          </>
        )}
      </p>
      {failure.onRetry && (
        <AgentActionButton
          loading={pending}
          onClick={() => {
            void retry();
          }}
        >
          다시 시도하기
        </AgentActionButton>
      )}
      {retryError && (
        <p role='alert' className={styles.revertError}>
          {retryError}
        </p>
      )}
    </div>
  );
}

export function ExperienceAgentConversation({
  messages,
  isWorking = false,
  workingText = '입력 내용을 확인하고 있어요.',
  workingDescription = DEFAULT_WORKING_DESCRIPTION,
  stopping,
  notice,
  activeSelection,
  failure,
  loadError,
  onActionError,
  onReattach,
}: AgentConversation & {
  onActionError?: (message: string) => void;
  onReattach?: (file: StoredAttachment) => void;
}) {
  if (loadError) {
    return (
      <AgentErrorState
        message={loadError.message}
        onRetry={loadError.onRetry}
        className='min-h-[240px]'
      />
    );
  }

  const handleRevert = async (revert: () => Promise<void>) => {
    try {
      await revert();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        onActionError?.(formatAgentActionErrorMessage('되돌리기'));
      }
      // 응답 턴이 실패를 성공으로 표시하지 않도록 거부 상태를 유지한다.
      throw cause;
    }
  };

  return (
    <div className={styles.conversation}>
      <div
        role='log'
        aria-label='에이전트 대화'
        aria-relevant='additions text'
        className={styles.messages}
      >
        {messages.map((message, index) => {
          if (message.role === 'user') {
            const attachments: readonly AgentMessageAttachment[] | undefined =
              message.attachments?.map((file) => {
                if (!file.failed) return file;
                const { attachmentId, name, size } = file;
                return {
                  ...file,
                  status: 'error' as const,
                  onRetry:
                    attachmentId && onReattach
                      ? () =>
                          onReattach({
                            attachmentId,
                            name,
                            size: typeof size === 'number' ? size : undefined,
                          })
                      : undefined,
                };
              }) ?? (message.attachment ? [message.attachment] : undefined);
            const result = message.selectionResult;
            const selectedIds = new Set(result?.selected_candidate_ids);
            return (
              <Fragment key={message.id}>
                <AgentUserMessage
                  content={message.content}
                  attachments={attachments}
                  source={message.source}
                />
                {result && (
                  <AgentResponseTurn
                    selectedExperiences={{
                      items: result.candidates.map(
                        ({ candidate_id, summary }) => ({
                          id: candidate_id,
                          label: summary,
                          selected: selectedIds.has(candidate_id),
                        }),
                      ),
                      timedOut: result.auto_selected,
                    }}
                  />
                )}
              </Fragment>
            );
          }

          const { onRevert } = message;
          return (
            <AgentResponseTurn
              key={message.id}
              content={message.content}
              onRevert={onRevert && (() => handleRevert(onRevert))}
              reverted={message.reverted}
              reverting={message.reverting}
              stopped={message.stopped}
              selectionCard={message.selectionCard}
              selectedExperiences={message.selectedExperiences}
              canRevert={
                !isWorking && !failure && index === messages.length - 1
              }
            />
          );
        })}
        {activeSelection && (
          <div
            className='flex flex-col gap-[12px]'
            key={`${activeSelection.selection.request_id}:${activeSelection.selection.selection_id}`}
          >
            <AgentWorkingIndicator text={workingText} description={null} />
            <AgentResponseTurn
              selectionCard={{
                title: `여러 개의 경험을 찾았어요.\n어떤 경험을 ${activeSelection.selection.activity_name}에 정리할까요?`,
                description: getSelectionDescription(activeSelection),
                options: activeSelection.selection.candidates.map(
                  ({ candidate_id, summary }) => ({
                    id: candidate_id,
                    label: summary,
                  }),
                ),
                disabled: stopping,
                onSubmit: async (ids) => {
                  try {
                    await activeSelection.onSubmit(
                      activeSelection.selection.selection_id,
                      ids,
                    );
                  } catch (cause) {
                    if (
                      cause instanceof DOMException &&
                      cause.name === 'AbortError'
                    )
                      return;
                    onActionError?.(
                      cause instanceof Error
                        ? cause.message
                        : '경험을 선택하지 못했어요.',
                    );
                  }
                },
              }}
            />
          </div>
        )}
        {notice && (
          <div role='status'>
            <AgentResponseTurn content={notice} />
          </div>
        )}
      </div>

      {!isWorking && failure && (
        <AgentFailure
          key={failure.nodeId}
          failure={failure}
          onActionError={onActionError}
        />
      )}

      {isWorking && !activeSelection && (
        <AgentWorkingIndicator
          variant='active'
          text={workingText}
          description={workingDescription}
          className='mt-[32px]'
        />
      )}
    </div>
  );
}
