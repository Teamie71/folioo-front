'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Square } from 'lucide-react';
import { AttachIcon } from '@/components/icons/AttachIcon';
import { SendArrowIcon } from '@/components/icons/SendArrowIcon';
import styles from '@/styles/experience-agent.module.css';
import { cn } from '@/utils/utils';
import { AgentFileCard, type AgentFileStatus } from './AgentFileCard';
import {
  AGENT_ACCEPT_ATTR,
  AGENT_FILE_ERRORS,
  partitionAgentFiles,
} from './agentFileUtils';

export type AgentComposerFile = {
  id: string;
  file?: File;
  name: string;
  size?: number | string;
  status?: AgentFileStatus;
  statusText?: string;
  onRetry?: () => void | Promise<void>;
};

export type AgentComposerProps = {
  input: string;
  onInputChange: (value: string) => void;
  attachments: readonly AgentComposerFile[];
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (id: string) => void;
  onValidationError?: (message: string) => void;
  onSend: () => void | Promise<void>;
  onStop?: () => void | Promise<void>;
  canSend: boolean;
  isWorking?: boolean;
  stopping?: boolean;
  docked?: boolean;
  hasConversation?: boolean;
  mobile?: boolean;
  showCount?: boolean;
  usedCount?: number;
  limit?: number;
  limitReached?: boolean;
  limitMessage?: string;
  composerRef?: RefObject<HTMLDivElement | null>;
  fileInputRef?: RefObject<HTMLInputElement | null>;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  onHeightChange?: (height: number) => void;
  className?: string;
};

/**
 * v.3A 하단 채팅 입력창 UI.
 * - 다중 파일 첨부(최대 5개, 100MB, `.md` 포함) 및 `uploading`/`error` 상태를 `AgentFileCard`로 표시한다.
 * - 업로드 중인 파일이 있으면 전송을 비활성화한다.
 * - v.3A 정책에 따라 입력 글자 수 제한은 두지 않는다.
 */
export function AgentComposer({
  input,
  onInputChange,
  attachments,
  onAddFiles,
  onRemoveFile,
  onValidationError,
  onSend,
  onStop,
  canSend,
  isWorking = false,
  stopping = false,
  docked = false,
  hasConversation = false,
  mobile = false,
  showCount = false,
  usedCount = 0,
  limit = 40,
  limitReached = false,
  limitMessage,
  composerRef: externalComposerRef,
  fileInputRef: externalFileInputRef,
  textareaRef: externalTextareaRef,
  onHeightChange,
  className,
}: AgentComposerProps) {
  const internalComposerRef = useRef<HTMLDivElement>(null);
  const internalFileInputRef = useRef<HTMLInputElement>(null);
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = externalComposerRef ?? internalComposerRef;
  const fileInputRef = externalFileInputRef ?? internalFileInputRef;
  const textareaRef = externalTextareaRef ?? internalTextareaRef;

  const measureRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [multiline, setMultiline] = useState(false);

  const hasUploading = attachments.some((item) => item.status === 'uploading');
  const expanded = attachments.length > 0 || multiline;
  const sendEnabled = canSend && !hasUploading;

  useLayoutEffect(() => {
    const container = composerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;
    const updateHeight = () => {
      const height = content.getBoundingClientRect().height;
      container.style.height = `${height}px`;
      onHeightChange?.(height);
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(content);
    return () => observer.disconnect();
  }, [composerRef, onHeightChange]);

  useLayoutEffect(() => {
    const update = () => {
      if (measureRef.current) {
        setMultiline(measureRef.current.getBoundingClientRect().height > 22);
      }
    };
    const observer = new ResizeObserver(update);
    if (measureRef.current) observer.observe(measureRef.current);
    update();
    return () => observer.disconnect();
  }, [input]);

  return (
    <div
      ref={composerRef}
      className={cn(
        styles.composer,
        docked
          ? `${styles.dockedComposer} ${mobile ? styles.mobileDockedComposer : ''}`
          : hasConversation
            ? 'mt-[28px]'
            : mobile
              ? 'mt-[48px]'
              : 'mt-[100px]',
        className,
      )}
      data-agent-composer
      data-agent-docked={docked}
    >
      <div
        ref={contentRef}
        className={cn(
          'relative flex max-h-[268px] min-h-[48px] w-full rounded-[20px] bg-white',
          expanded
            ? 'flex-col pt-[16px] pb-[48px]'
            : showCount
              ? 'items-center pr-[126px]'
              : 'items-center pr-[80px]',
        )}
      >
        <div
          ref={measureRef}
          aria-hidden
          style={{ width: `calc(100% - ${showCount ? 154 : 108}px)` }}
          className='pointer-events-none invisible absolute top-0 left-[16px] text-[14px] leading-[22px] break-words whitespace-pre-wrap'
        >
          {input || ' '}
          {input.endsWith('\n') ? '\u200b' : ''}
        </div>

        <div
          data-agent-input-scroll
          className={cn(
            styles.inputScroll,
            'relative z-10 min-h-0',
            expanded
              ? 'mx-0 mr-[12px] ml-[16px] max-h-[204px] overflow-y-auto pr-[8px]'
              : 'min-w-0 flex-1 overflow-hidden pr-[8px] pl-[16px]',
          )}
        >
          {attachments.length > 0 && (
            <div className='mb-[8px] flex flex-col gap-[8px]'>
              {attachments.map((item) => (
                <AgentFileCard
                  key={item.id}
                  fileName={item.name}
                  fileSize={item.size}
                  status={item.status}
                  statusText={item.statusText}
                  onRetry={item.onRetry}
                  onRemove={() => onRemoveFile(item.id)}
                />
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            aria-label='에이전트 채팅 입력'
            placeholder='내용 또는 파일을 추가해 주세요.'
            onChange={(event) => {
              const value = event.target.value;
              if (limitReached && limitMessage) {
                onValidationError?.(limitMessage);
              }
              onInputChange(value);
            }}
            onKeyDown={(event) => {
              if (limitReached && limitMessage && event.key === 'Enter') {
                onValidationError?.(limitMessage);
              }
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                if (sendEnabled) void onSend();
              }
            }}
            className={cn(
              'text-gray9 placeholder:text-gray5 block [field-sizing:content] min-h-[22px] w-full resize-none overflow-hidden bg-transparent text-[14px] leading-[22px] outline-none',
              expanded ? 'p-0' : 'py-[13px]',
            )}
          />
        </div>

        <input
          ref={fileInputRef}
          type='file'
          multiple
          className='hidden'
          accept={AGENT_ACCEPT_ATTR}
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (picked.length === 0) return;

            const { accepted, error } = partitionAgentFiles(
              picked,
              attachments.length,
            );
            if (error) {
              onValidationError?.(AGENT_FILE_ERRORS[error]);
            }
            if (accepted.length > 0) {
              if (limitReached && limitMessage) {
                onValidationError?.(limitMessage);
              }
              onAddFiles(accepted);
            }
          }}
        />
      </div>

      <div
        aria-hidden
        className='pointer-events-none absolute inset-0 rounded-[20px] shadow-[inset_0px_2px_4px_0px_rgba(0,0,0,0.25)]'
      />

      <div className='absolute right-0 bottom-[8px] z-10 flex items-center'>
        {showCount && (
          <span
            aria-label={`오늘 채팅 ${usedCount}회 사용, 최대 ${limit}회`}
            className={`${styles.dailyCount} ${limitReached ? styles.dailyCountLimit : ''}`}
          >
            {usedCount}/{limit}
          </span>
        )}
        <button
          type='button'
          onClick={() => fileInputRef.current?.click()}
          aria-label='파일 첨부'
          className='relative z-10 mr-[8px] flex size-[28px] shrink-0 cursor-pointer items-center justify-center'
        >
          <AttachIcon className='h-[23px] w-[20px]' />
        </button>
        {isWorking ? (
          <button
            type='button'
            disabled={stopping}
            aria-busy={stopping || undefined}
            onClick={() => {
              void onStop?.();
            }}
            aria-label='에이전트 작업 중지'
            className='bg-main relative z-10 mr-[12px] flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full text-white disabled:cursor-not-allowed disabled:opacity-60'
          >
            <Square className='size-[13px] fill-current' />
          </button>
        ) : (
          <button
            type='button'
            onClick={() => {
              void onSend();
            }}
            disabled={!sendEnabled}
            aria-label='전송'
            title={
              limitReached
                ? '오늘 사용 가능한 채팅 횟수를 모두 사용했어요.'
                : hasUploading
                  ? '파일 업로드가 완료된 뒤 전송할 수 있어요.'
                  : undefined
            }
            className='bg-main disabled:bg-gray4 relative z-10 mr-[12px] flex size-[32px] shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-not-allowed'
          >
            <SendArrowIcon className='h-[17px] w-[14px]' />
          </button>
        )}
      </div>
    </div>
  );
}
