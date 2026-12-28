'use client';

import { useEffect, useRef, useState } from 'react';
import { AgentCopyIcon } from '@/components/icons/agent/AgentCopyIcon';
import styles from '@/styles/experience-agent.module.css';
import { cn } from '@/utils/utils';
import { AgentFileCard, type AgentFileStatus } from './AgentFileCard';

export type AgentMessageAttachment = {
  id?: string;
  name: string;
  size?: number | string;
  status?: AgentFileStatus;
  statusText?: string;
  onRetry?: () => void | Promise<void>;
  onRemove?: () => void;
};

export type AgentUserMessageProps = {
  content?: string;
  attachments?: readonly AgentMessageAttachment[];
  source?: 'kakao';
  onCopy?: (content: string) => void;
  className?: string;
};

/**
 * v.3A 사용자 메시지 말풍선 (`8/8/4/8`, 최대 320px).
 * - 상단에 다중 파일 `AgentFileCard` 스택(`gap 8px`)을 표시한다.
 * - 말풍선 호버/포커스 시 우하단에 레이아웃 시프트 없이 복사 아이콘 버튼을 노출한다.
 * - `source === 'kakao'`인 경우 하단에 `카카오톡에서 전송` 출처를 표시한다.
 */
export function AgentUserMessage({
  content,
  attachments,
  source,
  onCopy,
  className,
}: AgentUserMessageProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!content) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      }
      onCopy?.(content);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      // 클립보드 권한이 거부된 환경에서는 조용히 무시한다.
    }
  };

  return (
    <div className={cn(styles.userMessageRow, className)}>
      {attachments && attachments.length > 0 && (
        <div className='flex max-w-full flex-col items-end gap-[8px]'>
          {attachments.map((file, index) => (
            <AgentFileCard
              key={file.id ?? `${file.name}-${index}`}
              fileName={file.name}
              fileSize={file.size}
              status={file.status}
              statusText={file.statusText}
              onRetry={file.onRetry}
              onRemove={file.onRemove}
            />
          ))}
        </div>
      )}

      {(content || source === 'kakao') && (
        <div className='flex max-w-full flex-col items-end gap-[4px]'>
          {content && (
            <div className='group relative flex max-w-full flex-col items-end'>
              <p className={styles.userBubble}>{content}</p>
              <div className='pointer-events-none absolute top-full right-0 z-10 flex items-center gap-[4px] pt-[4px] opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100'>
                {copied && (
                  <span
                    role='status'
                    aria-live='polite'
                    className='typo-c2 text-gray6'
                  >
                    복사됨
                  </span>
                )}
                <button
                  type='button'
                  onClick={() => {
                    void handleCopy();
                  }}
                  aria-label='메시지 복사'
                  className='text-gray5 hover:bg-gray2 hover:text-gray6 focus-visible:outline-main flex size-[24px] cursor-pointer items-center justify-center rounded-[4px] transition-[background-color,color,transform] duration-120 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-95'
                >
                  <AgentCopyIcon className='size-[24px]' />
                </button>
              </div>
            </div>
          )}

          {source === 'kakao' && (
            <span className='typo-c2 text-gray9 flex items-center justify-end'>
              카카오톡에서 전송
            </span>
          )}
        </div>
      )}
    </div>
  );
}
