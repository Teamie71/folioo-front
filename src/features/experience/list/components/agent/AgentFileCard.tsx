'use client';

import { useState, type ReactNode } from 'react';
import { FileText, X } from 'lucide-react';
import { PdfIcon } from '@/components/icons/PdfIcon';
import { cn } from '@/utils/utils';
import { AgentActionButton } from './AgentActionButton';
import { formatAgentFileSize } from './agentFileUtils';

export type AgentFileStatus = 'default' | 'uploading' | 'error';

export type AgentFileCardProps = {
  fileName: string;
  fileSize?: string | number;
  status?: AgentFileStatus;
  statusText?: string;
  onRemove?: () => void;
  onRetry?: () => void | Promise<void>;
  action?: ReactNode;
  removeLabel?: string;
  className?: string;
};

/**
 * v.3A 파일 첨부 행 카드 (`default` · `uploading` · `error`).
 * 입력창 첨부 미리보기와 대화 타임라인 내 전송/실패 파일 카드에 공용으로 사용한다.
 */
export function AgentFileCard({
  fileName,
  fileSize,
  status = 'default',
  statusText,
  onRemove,
  onRetry,
  action,
  removeLabel = '첨부 파일 삭제',
  className,
}: AgentFileCardProps) {
  const [retrying, setRetrying] = useState(false);

  const formattedSize =
    typeof fileSize === 'number' ? formatAgentFileSize(fileSize) : fileSize;

  const secondaryText =
    status === 'error'
      ? (statusText ?? '전달 안 됨')
      : (statusText ?? formattedSize);

  const handleRetry = async () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  const renderedAction = onRemove
    ? null
    : (action ??
      (status === 'error' && onRetry ? (
        <AgentActionButton
          loading={retrying}
          onClick={() => {
            void handleRetry();
          }}
        >
          다시 시도
        </AgentActionButton>
      ) : null));

  return (
    <div
      data-agent-attachment
      data-status={status}
      aria-busy={status === 'uploading' || undefined}
      className={cn(
        'relative flex min-h-[64px] w-[262px] max-w-full min-w-0 items-center gap-[8px] rounded-[12px] bg-white px-[16px] py-[12px]',
        status === 'error'
          ? 'shadow-[inset_0_0_0_1px_var(--color-error)]'
          : 'shadow-[inset_0_0_0_1px_var(--color-gray4)]',
        onRemove && 'pr-[38px]',
        className,
      )}
    >
      <span
        aria-hidden
        className='flex size-[40px] shrink-0 items-center justify-center'
      >
        {status === 'uploading' ? (
          <span className='border-gray3 border-t-main size-[20px] rounded-full border-2 motion-safe:animate-spin motion-reduce:animate-none' />
        ) : /\.pdf$/i.test(fileName) ? (
          <PdfIcon />
        ) : (
          <FileText className='text-gray5 size-[32px]' />
        )}
      </span>

      <div className='min-w-0 flex-1'>
        <p title={fileName} className='typo-c1 text-gray9 truncate'>
          {fileName}
        </p>
        {secondaryText && (
          <p
            className={cn(
              'typo-c2 truncate',
              status === 'error' ? 'text-error' : 'text-gray6',
            )}
          >
            {secondaryText}
          </p>
        )}
      </div>

      {renderedAction && (
        <div className='inline-flex shrink-0 items-center'>
          {renderedAction}
        </div>
      )}

      {onRemove && (
        <button
          type='button'
          onClick={onRemove}
          aria-label={removeLabel}
          className='bg-gray5 hover:bg-gray6 focus-visible:outline-main absolute top-[8px] right-[8px] flex size-[18px] cursor-pointer items-center justify-center rounded-[4px] text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2'
        >
          <X aria-hidden className='size-[14px]' />
        </button>
      )}
    </div>
  );
}
