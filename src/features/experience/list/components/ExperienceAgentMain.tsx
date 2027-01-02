'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LoginRequiredModal } from '@/components/LoginRequiredModal';
import styles from '@/styles/experience-agent.module.css';
import {
  ExperienceAgentConversation,
  type AgentConversation,
} from './ExperienceAgentConversation';
import { AgentIcon } from '@/components/icons/agent/AgentIcon';
import { AgentValidationToast } from './AgentValidationToast';
import { useAuthStore } from '@/store/useAuthStore';
import { ExperienceAgentSkeleton } from './ExperienceAgentSkeleton';
import { AgentComposer, type AgentComposerFile } from './agent/AgentComposer';
import { normalizeAgentError } from '../api/experienceAgentError';
import type { AgentMessageAttachment } from '../model/agentAttachments';
import { AgentErrorState } from './agent/AgentErrorState';
import { AgentPromptCards } from './agent/AgentPromptCards';
import { formatAgentActionErrorMessage } from './agent/AgentToast';

type Props = {
  conversation?: AgentConversation;
  input: string;
  onInputChange: (value: string) => void;
  /** 기존 단일 첨부 호환 props */
  attachment?: File | null;
  onAttachmentChange?: (file: File | null) => void;
  /** v.3A 다중 첨부 props (최대 5개, uploading/error 상태 포함) */
  attachments?: readonly AgentComposerFile[];
  onAttachmentsChange?: (
    files: AgentComposerFile[],
    onUploadError?: () => void,
  ) => void | string;
  onReattach?: (file: AgentMessageAttachment) => string;
  onSend?: (
    text: string,
    file: File | null,
    onAccepted: () => void,
  ) => Promise<void>;
  onSendFiles?: (
    text: string,
    files: readonly AgentComposerFile[],
    onAccepted: () => void,
  ) => Promise<void>;
  onStop?: () => Promise<void>;
  ready?: boolean;
  historyLoading?: boolean;
  isWorking?: boolean;
  error?: string | null;
  loadError?: {
    message?: string;
    onRetry?: () => void | Promise<void>;
  };
  mobile?: boolean;
};

let fileUidCounter = 0;
function toComposerFile(file: File): AgentComposerFile {
  fileUidCounter += 1;
  return {
    id: `${file.name}-${file.size}-${file.lastModified}-${fileUidCounter}`,
    file,
    name: file.name,
    size: file.size,
    status: 'default',
  };
}

export function ExperienceAgentMain({
  conversation,
  input,
  onInputChange,
  attachment = null,
  onAttachmentChange,
  attachments: controlledAttachments,
  onAttachmentsChange,
  onReattach,
  onSend,
  onSendFiles,
  onStop,
  ready = true,
  historyLoading = false,
  isWorking = false,
  error,
  loadError,
  mobile = false,
}: Props) {
  const accessToken = useAuthStore((state) => state.accessToken);
  const guest = useAuthStore(
    (state) =>
      state.sessionRestoreAttempted &&
      !state.accessToken &&
      !state.sessionExpired,
  );
  const router = useRouter();
  const [loginRequired, setLoginRequired] = useState(false);
  useEffect(() => {
    if (!loginRequired || !guest) return;
    const timer = window.setTimeout(() => {
      const returnTo = window.location.pathname + window.location.search;
      router.push(`/login?redirect_to=${encodeURIComponent(returnTo)}`);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [guest, loginRequired, router]);
  const [submitting, setSubmitting] = useState(false);
  const sendInFlight = useRef(false);

  const effectiveLoadError = loadError ?? conversation?.loadError;
  const hasConversation = Boolean(
    conversation &&
    (conversation.messages.length ||
      conversation.isWorking ||
      conversation.activeSelection ||
      conversation.stopped ||
      conversation.failure),
  );
  const [sentCount, setSentCount] = useState(0);
  const docked =
    sentCount > 0 || hasConversation || Boolean(effectiveLoadError);

  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scrollContainer = useRef<HTMLDivElement>(null);
  const followBottom = useRef(true);
  const composer = useRef<HTMLDivElement>(null);
  const composerBeforeDock = useRef<DOMRect | null>(null);
  const [composerHeight, setComposerHeight] = useState(48);
  const [composerVisible, setComposerVisible] = useState(false);

  // 닫힌 PC 패널도 대화 복구를 계속한다. 입력창이 패널 안에 들어온 뒤에만
  // 포털 토스트를 마운트해서 화면 밖에 표시되거나 미리 만료되지 않게 한다.
  useEffect(() => {
    const element = composer.current;
    if (mobile || historyLoading || !element) return;
    const observer = new IntersectionObserver(
      ([entry]) => setComposerVisible(entry.intersectionRatio >= 0.99),
      { threshold: 0.99 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [historyLoading, mobile]);

  const resolvedAttachments: readonly AgentComposerFile[] = useMemo(() => {
    if (controlledAttachments !== undefined) return controlledAttachments;
    if (!attachment) return [];
    return [
      {
        id: `${attachment.name}-${attachment.size}-${attachment.lastModified}`,
        file: attachment,
        name: attachment.name,
        size: attachment.size,
        status: 'default',
      },
    ];
  }, [attachment, controlledAttachments]);

  const handleAddFiles = (files: File[]) => {
    if (onAttachmentsChange) {
      const next = [...resolvedAttachments, ...files.map(toComposerFile)];
      const message = onAttachmentsChange(next, () =>
        showNotice(formatAgentActionErrorMessage('업로드')),
      );
      if (message) showNotice(message);
      return;
    }
    if (onAttachmentChange && files[0]) {
      onAttachmentChange(files[0]);
    }
  };

  const handleRemoveFile = (id: string) => {
    if (onAttachmentsChange) {
      onAttachmentsChange(resolvedAttachments.filter((item) => item.id !== id));
      return;
    }
    onAttachmentChange?.(null);
  };

  const clearAttachments = () => {
    if (onAttachmentsChange)
      onAttachmentsChange(
        resolvedAttachments.filter((file) => file.status === 'error'),
      );
    else onAttachmentChange?.(null);
  };

  const selection =
    historyLoading || effectiveLoadError
      ? undefined
      : conversation?.activeSelection?.selection;

  // 새 선택 카드가 나타난 경우에만 하단 추적을 다시 시작한다.
  useLayoutEffect(() => {
    if (selection?.selection_id) followBottom.current = true;
  }, [selection?.request_id, selection?.selection_id]);

  // 이력보다 늦게 복원되는 중지·실패 안내는 messages 밖에 렌더링된다.
  // 이전 대화를 읽으려고 위로 스크롤한 경우에는 위치를 유지한다.
  const lastMessage = conversation?.messages.at(-1);
  useLayoutEffect(() => {
    const container = scrollContainer.current;
    if (container && hasConversation && followBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [
    historyLoading,
    hasConversation,
    sentCount,
    selection?.request_id,
    selection?.selection_id,
    lastMessage?.id,
    lastMessage?.content,
    conversation?.isWorking,
    conversation?.workingText,
    conversation?.stopped,
    conversation?.failure?.code,
    conversation?.failure?.message,
    conversation?.failure?.retryable,
    composerHeight,
  ]);

  useLayoutEffect(() => {
    if (!docked || !composerBeforeDock.current || !composer.current) return;
    const before = composerBeforeDock.current;
    composerBeforeDock.current = null;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const after = composer.current.getBoundingClientRect();
    composer.current.animate(
      [
        {
          transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)`,
        },
        { transform: 'translate(0, 0)' },
      ],
      { duration: 400, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
    );
  }, [docked]);

  const [notice, setNotice] = useState<{ message: string; id: number } | null>(
    null,
  );
  const actionError = conversation?.actionError;
  const toast = notice
    ? { ...notice, onDismiss: () => setNotice(null) }
    : actionError && {
        id: actionError.action,
        message: formatAgentActionErrorMessage(actionError.action),
        onDismiss: actionError.onDismiss,
      };
  const showNotice = (message: string) => {
    actionError?.onDismiss();
    setNotice((prev) => ({ message, id: (prev?.id ?? 0) + 1 }));
  };
  const showActionError = (action: string, cause?: unknown) => {
    if (cause instanceof DOMException && cause.name === 'AbortError') return;
    const serverMessage = cause
      ? normalizeAgentError(cause).info.serverMessage
      : undefined;
    showNotice(serverMessage ?? formatAgentActionErrorMessage(action));
  };

  const hasUploading = resolvedAttachments.some(
    (item) => item.status === 'uploading',
  );
  const canSend = Boolean(
    (guest ? onSendFiles : accessToken && ready && (onSendFiles || onSend)) &&
    !loginRequired &&
    !isWorking &&
    !submitting &&
    !hasUploading &&
    (input.trim() ||
      resolvedAttachments.some((file) => file.status !== 'error')),
  );

  const send = async () => {
    if (!canSend || sendInFlight.current) return;
    sendInFlight.current = true;
    setSubmitting(true);
    try {
      const onAccepted = () => {
        if (!docked) {
          composerBeforeDock.current =
            composer.current?.getBoundingClientRect() ?? null;
        }
        followBottom.current = true;
        setSentCount((count) => count + 1);
        // 접수를 기다리는 동안 사용자가 작성한 다음 메시지는 지우지 않는다.
        if (textarea.current?.value === input) onInputChange('');
        clearAttachments();
      };
      if (onSendFiles) {
        await onSendFiles(input, resolvedAttachments, onAccepted);
        if (guest) setLoginRequired(true);
      } else if (onSend) {
        await onSend(
          input,
          resolvedAttachments[0]?.file ?? attachment ?? null,
          onAccepted,
        );
      }
    } catch (cause) {
      showActionError('전송', cause);
    } finally {
      sendInFlight.current = false;
      setSubmitting(false);
    }
  };

  if (historyLoading) {
    return <ExperienceAgentSkeleton mobile={mobile} />;
  }

  const dockedSpace = composerHeight + 44;
  // 선택 카드의 하단 그림자가 보이도록 스크롤 여백은 유지하고 배경만 줄인다.
  const backdropHeight = selection ? dockedSpace - 8 : dockedSpace;

  return (
    <div
      ref={scrollContainer}
      onScroll={({ currentTarget }) => {
        const { scrollTop, scrollHeight, clientHeight } = currentTarget;
        followBottom.current = scrollHeight - clientHeight - scrollTop <= 2;
      }}
      className={`${styles.mainScroll} ${styles.contentFadeIn} flex min-h-0 flex-1 flex-col overflow-y-auto ${mobile ? 'px-[16px]' : 'px-[20px]'}`}
      style={{
        paddingBottom: docked
          ? mobile
            ? `calc(${dockedSpace}px + env(safe-area-inset-bottom))`
            : dockedSpace
          : 32,
      }}
      data-agent-main
    >
      {effectiveLoadError ? (
        <AgentErrorState
          message={effectiveLoadError.message}
          retryLabel='다시 시도'
          onRetry={effectiveLoadError.onRetry}
        />
      ) : hasConversation && conversation ? (
        <ExperienceAgentConversation
          {...conversation}
          onActionError={showActionError}
          onReattach={
            onReattach && !submitting
              ? (file) => {
                  const message = onReattach(file);
                  if (message) showNotice(message);
                  else textarea.current?.focus({ preventScroll: true });
                }
              : undefined
          }
        />
      ) : (
        <div
          className={`flex flex-col items-center ${mobile ? 'pt-[40px]' : 'pt-[172px]'}`}
        >
          <AgentIcon className='size-[48px] shrink-0' />
          <p className='text-gray9 mt-[20px] text-center text-[18px] leading-[130%] font-semibold tracking-normal'>
            편하게 활동 내용을 알려주시면,
            <br />
            활용 가능한 경험으로 정리할게요.
          </p>
        </div>
      )}

      <AgentComposer
        composerRef={composer}
        fileInputRef={fileInput}
        textareaRef={textarea}
        input={input}
        onInputChange={(value) => {
          setNotice(null);
          onInputChange(value);
        }}
        attachments={resolvedAttachments}
        onAddFiles={handleAddFiles}
        onRemoveFile={handleRemoveFile}
        onValidationError={showNotice}
        onSend={send}
        onStop={
          onStop
            ? () => onStop().catch((cause) => showActionError('중지', cause))
            : undefined
        }
        canSend={canSend && !effectiveLoadError}
        isWorking={isWorking && Boolean(onStop)}
        docked={docked}
        hasConversation={hasConversation}
        mobile={mobile}
        onHeightChange={setComposerHeight}
      />

      {docked && (
        <div
          aria-hidden
          className={`${styles.dockedComposerBackdrop} ${mobile ? styles.mobileDockedComposerBackdrop : ''}`}
          style={{
            height: mobile
              ? `calc(${backdropHeight}px + env(safe-area-inset-bottom))`
              : backdropHeight,
          }}
        />
      )}

      {!hasConversation && !effectiveLoadError && (
        <AgentPromptCards
          className='mt-[20px]'
          onSelectPrompt={(prompt, requiresFile) => {
            onInputChange(prompt);
            setNotice(null);
            textarea.current?.focus({ preventScroll: true });
            if (requiresFile) fileInput.current?.click();
          }}
        />
      )}

      {toast && (mobile || composerVisible) && (
        <AgentValidationToast
          key={toast.id}
          message={toast.message}
          anchor={composer}
          onDismiss={toast.onDismiss}
        />
      )}

      {guest && (
        <LoginRequiredModal
          open={loginRequired}
          onOpenChange={setLoginRequired}
        />
      )}

      {error && (
        <p role='alert' className='text-error mt-[8px] text-[12px]'>
          {error}
        </p>
      )}
    </div>
  );
}
