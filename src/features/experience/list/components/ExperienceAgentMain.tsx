'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import styles from '@/styles/experience-agent.module.css';
import {
  ExperienceAgentConversation,
  type AgentConversation,
} from './ExperienceAgentConversation';
import { AgentIcon } from '@/components/icons/agent/AgentIcon';
import { AttachIcon } from '@/components/icons/AttachIcon';
import { AgentValidationToast } from './AgentValidationToast';
import { PdfIcon } from '@/components/icons/PdfIcon';
import { FileText, Square, X } from 'lucide-react';
import { SendArrowIcon } from '@/components/icons/SendArrowIcon';
import { useAuthStore } from '@/store/useAuthStore';
import { ExperienceAgentSkeleton } from './ExperienceAgentSkeleton';
import type { AgentAttachmentControls } from '../hooks/useAgentAttachments';
import {
  AGENT_FILE_ACCEPT,
  formatAgentAttachmentSize,
  readyAgentAttachments,
  type ReadyAgentAttachment,
} from '../model/agentAttachments';

const SCENARIOS = [
  {
    title: '채팅에 나의 경험 입력하기',
    file: false,
    prompts: [
      '고객 문의 200건을 살펴보니 비슷한 질문이 많아서 안내 문구를 바꿨고, 반복 문의가 30% 줄었어.',
      '팀원마다 자료 정리 방식이 달라서 보기 힘들었어. 그래서 공용 템플릿을 만들었더니, 쓰기도 편하고 보기도 편했어.',
    ],
  },
  {
    title: '파일로 나의 경험 업로드하기',
    file: true,
    prompts: [
      '이 자기소개서에서 사용한 소재를 경험으로 정리해줘.',
      '이 회의록을 바탕으로 문제 해결 경험을 정리해줘.',
    ],
  },
] as const;

type Props = {
  conversation?: AgentConversation;
  input: string;
  onInputChange: (value: string) => void;
  attachments: AgentAttachmentControls;
  onSend?: (
    text: string,
    files: readonly ReadyAgentAttachment[],
    onAccepted: () => void,
  ) => Promise<void>;
  onStop?: () => Promise<void>;
  ready?: boolean;
  historyLoading?: boolean;
  isWorking?: boolean;
  error?: string | null;
  mobile?: boolean;
};

export function ExperienceAgentMain({
  conversation,
  input,
  onInputChange,
  attachments,
  onSend,
  onStop,
  ready = true,
  historyLoading = false,
  isWorking = false,
  error,
  mobile = false,
}: Props) {
  const accessToken = useAuthStore((state) => state.accessToken);
  const [submitting, setSubmitting] = useState(false);
  const sendInFlight = useRef(false);
  const hasConversation = Boolean(
    conversation &&
    (conversation.messages.length ||
      conversation.isWorking ||
      conversation.failure),
  );
  const [sentOnce, setSentOnce] = useState(false);
  const docked = sentOnce || hasConversation;
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const composerBeforeDock = useRef<DOMRect | null>(null);
  const measure = useRef<HTMLDivElement>(null);
  const composerContent = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(48);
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
  useLayoutEffect(() => {
    const container = composer.current;
    const content = composerContent.current;
    if (!container || !content) return;
    const updateHeight = () => {
      const height = content.getBoundingClientRect().height;
      container.style.height = `${height}px`;
      setComposerHeight(height);
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(content);
    return () => observer.disconnect();
  }, [historyLoading]);
  const [multiline, setMultiline] = useState(false);
  const expanded = attachments.files.length > 0 || multiline;
  useLayoutEffect(() => {
    const update = () => {
      if (measure.current)
        setMultiline(measure.current.getBoundingClientRect().height > 22);
    };
    const observer = new ResizeObserver(update);
    if (measure.current) observer.observe(measure.current);
    update();
    return () => observer.disconnect();
  }, [historyLoading, input]);
  const [notice, setNotice] = useState<{ message: string; id: number } | null>(
    null,
  );
  const showNotice = (message: string) =>
    setNotice((prev) => ({ message, id: (prev?.id ?? 0) + 1 }));
  const readyFiles = readyAgentAttachments(attachments.files);
  const isUploading = attachments.files.some(
    (file) => file.status === 'uploading',
  );
  const canSend = Boolean(
    accessToken &&
    ready &&
    onSend &&
    !isWorking &&
    !submitting &&
    !isUploading &&
    (input.trim() || readyFiles.length),
  );
  const send = async () => {
    if (!canSend || !onSend || sendInFlight.current) return;
    sendInFlight.current = true;
    setSubmitting(true);
    try {
      await onSend(input, readyFiles, () => {
        if (!docked) {
          composerBeforeDock.current =
            composer.current?.getBoundingClientRect() ?? null;
          setSentOnce(true);
        }
        onInputChange('');
        attachments.forgetSent(readyFiles.map((file) => file.attachmentId));
      });
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        showNotice(
          cause instanceof Error ? cause.message : '채팅을 전송하지 못했어요.',
        );
      }
    } finally {
      sendInFlight.current = false;
      setSubmitting(false);
    }
  };

  if (historyLoading) {
    return <ExperienceAgentSkeleton mobile={mobile} />;
  }

  return (
    <div
      className={`${styles.mainScroll} ${styles.contentFadeIn} min-h-0 flex-1 overflow-y-auto ${mobile ? 'px-[16px]' : 'px-[20px]'}`}
      style={{
        paddingBottom: docked
          ? mobile
            ? `calc(${composerHeight + 44}px + env(safe-area-inset-bottom))`
            : composerHeight + 44
          : 32,
      }}
      data-agent-main
    >
      {hasConversation && conversation ? (
        <ExperienceAgentConversation
          {...conversation}
          onRetryBlocked={showNotice}
          onReattach={
            accessToken && !submitting
              ? (file) => {
                  const message = attachments.reattach(file);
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
      <div
        ref={composer}
        className={`${styles.composer} ${docked ? `${styles.dockedComposer} ${mobile ? styles.mobileDockedComposer : ''}` : hasConversation ? 'mt-[28px]' : mobile ? 'mt-[48px]' : 'mt-[100px]'}`}
        data-agent-composer
        data-agent-docked={docked}
      >
        <div
          ref={composerContent}
          className={`relative flex max-h-[204px] min-h-[48px] w-full rounded-[20px] bg-white ${expanded ? 'flex-col pt-[16px] pb-[48px]' : 'items-center pr-[80px]'}`}
        >
          <div
            ref={measure}
            aria-hidden
            style={{ width: 'calc(100% - 108px)' }}
            className='pointer-events-none invisible absolute top-0 left-[16px] text-[14px] leading-[22px] break-words whitespace-pre-wrap'
          >
            {input || ' '}
            {input.endsWith('\n') ? '\u200b' : ''}
          </div>
          <div
            data-agent-input-scroll
            className={`${styles.inputScroll} relative z-10 min-h-0 ${expanded ? 'mx-0 mr-[12px] ml-[16px] max-h-[188px] overflow-y-auto pr-[8px]' : 'min-w-0 flex-1 overflow-hidden pr-[8px] pl-[16px]'}`}
          >
            {attachments.files.map((attachment) => (
              <div
                key={attachment.key}
                data-agent-attachment
                aria-busy={attachment.status === 'uploading'}
                className='border-gray3 relative mb-[8px] flex w-[260px] max-w-full items-center gap-[8px] rounded-[12px] border bg-white p-[10px] pr-[28px]'
              >
                <span
                  aria-hidden
                  className='flex size-[40px] shrink-0 items-center justify-center'
                >
                  {/\.pdf$/i.test(attachment.name) ? (
                    <PdfIcon />
                  ) : (
                    <FileText className='text-gray5 size-[32px]' />
                  )}
                </span>
                <div className='min-w-0 flex-1'>
                  <p
                    title={attachment.name}
                    className='text-gray9 truncate text-[14px] leading-[21px]'
                  >
                    {attachment.name}
                  </p>
                  {attachment.size !== undefined && (
                    <p className='text-gray6 text-[12px] leading-[18px]'>
                      {formatAgentAttachmentSize(attachment.size)}
                    </p>
                  )}
                  {attachment.status === 'uploading' && (
                    <p role='status' className='text-gray6 text-[12px]'>
                      업로드 중
                    </p>
                  )}
                  {attachment.status === 'error' && (
                    <>
                      <p className='text-error text-[12px]' role='alert'>
                        {attachment.message}
                      </p>
                      <button
                        type='button'
                        className='text-main text-[12px] underline'
                        disabled={submitting}
                        onClick={() => attachments.retry(attachment.key)}
                        aria-label={`${attachment.name} 업로드 다시 시도`}
                      >
                        업로드 다시 시도
                      </button>
                    </>
                  )}
                </div>
                <button
                  type='button'
                  onClick={() => attachments.remove(attachment.key)}
                  disabled={submitting}
                  aria-label={`${attachment.name} 제거`}
                  className='bg-gray6 absolute top-[8px] right-[8px] flex size-[18px] cursor-pointer items-center justify-center rounded-[4px] text-white'
                >
                  <X aria-hidden className='size-[16px]' />
                </button>
              </div>
            ))}
            <textarea
              ref={textarea}
              rows={1}
              value={input}
              aria-label='에이전트 채팅 입력'
              placeholder='내용 또는 파일을 추가해 주세요.'
              onChange={(event) => {
                setNotice(null);
                onInputChange(event.target.value);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void send();
                }
              }}
              className={`text-gray9 placeholder:text-gray5 block [field-sizing:content] min-h-[22px] w-full resize-none overflow-hidden bg-transparent text-[14px] leading-[22px] outline-none ${expanded ? 'p-0' : 'py-[13px]'}`}
            />
          </div>
          <input
            ref={fileInput}
            type='file'
            className='hidden'
            multiple
            aria-label='첨부 파일 선택'
            accept={AGENT_FILE_ACCEPT}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (!files.length || submitting) return;
              const message = attachments.addFiles(files);
              if (message) showNotice(message);
              else setNotice(null);
            }}
          />
        </div>
        <div
          aria-hidden
          className='pointer-events-none absolute inset-0 rounded-[20px] shadow-[inset_0px_2px_4px_0px_rgba(0,0,0,0.25)]'
        />
        <div className='absolute right-0 bottom-[8px] z-10 flex items-center'>
          <button
            type='button'
            onClick={() => fileInput.current?.click()}
            aria-label='파일 첨부'
            disabled={submitting}
            className='relative z-10 mr-[8px] flex size-[28px] shrink-0 cursor-pointer items-center justify-center'
          >
            <AttachIcon className='h-[23px] w-[20px]' />
          </button>
          {isWorking ? (
            <button
              type='button'
              onClick={() => {
                void onStop?.().catch((cause) =>
                  showNotice(
                    cause instanceof Error
                      ? cause.message
                      : '작업을 중지하지 못했어요.',
                  ),
                );
              }}
              aria-label='에이전트 작업 중지'
              className='bg-main relative z-10 mr-[12px] flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white'
            >
              <Square className='size-[13px] fill-current' />
            </button>
          ) : (
            <button
              type='button'
              onClick={() => void send()}
              disabled={!canSend}
              aria-label='전송'
              className='bg-main disabled:bg-gray4 relative z-10 mr-[12px] flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-not-allowed'
            >
              <SendArrowIcon className='h-[17px] w-[14px]' />
            </button>
          )}
        </div>
      </div>

      {docked && (
        <div
          aria-hidden
          className={`${styles.dockedComposerBackdrop} ${mobile ? styles.mobileDockedComposerBackdrop : ''}`}
          style={{
            height: mobile
              ? `calc(${composerHeight + 44}px + env(safe-area-inset-bottom))`
              : composerHeight + 44,
          }}
        />
      )}

      {!hasConversation && (
        <div className='mt-[20px] flex flex-col gap-[8px]'>
          {SCENARIOS.map((scenario) => (
            <section key={scenario.title} aria-label={scenario.title}>
              <h3 className='text-main flex items-center gap-[6px] text-[14px] leading-[24px] font-normal'>
                <span
                  aria-hidden
                  className='size-[9px] shrink-0 rounded-full bg-gradient-to-b from-[#93B3F4]/75 to-[#5060C5]/75'
                />
                {scenario.title}
              </h3>
              <div className='border-gray4 ml-[4px] flex flex-col gap-[8px] border-l pl-[7px]'>
                {scenario.prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type='button'
                    onClick={() => {
                      onInputChange(prompt);
                      setNotice(null);
                      textarea.current?.focus({ preventScroll: true });
                      if (scenario.file) fileInput.current?.click();
                    }}
                    className='border-gray3 text-gray7 bg-gray2 focus-visible:outline-main cursor-pointer rounded-[12px] border p-[10px] text-left text-[14px] leading-[150%] font-normal tracking-normal transition-colors hover:bg-white focus-visible:outline-2'
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      {notice && (
        <AgentValidationToast
          key={notice.id}
          message={notice.message}
          anchor={composer}
          onDismiss={() => setNotice(null)}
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
