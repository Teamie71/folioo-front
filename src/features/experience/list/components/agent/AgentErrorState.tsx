'use client';

import { useState } from 'react';
import { cn } from '@/utils/utils';
import { AgentActionButton } from './AgentActionButton';

export type AgentErrorStateProps = {
  message?: string;
  retryLabel?: string;
  onRetry?: () => void | Promise<void>;
  className?: string;
};

/**
 * v.3A 에이전트 리스트(3-1) 및 채팅 불러오기 실패(6-2) 공용 에러 상태 UI.
 */
export function AgentErrorState({
  message = '정보를 불러오지 못했어요.',
  retryLabel = '다시 시도',
  onRetry,
  className,
}: AgentErrorStateProps) {
  const [retrying, setRetrying] = useState(false);

  const handleRetry = async () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      role='alert'
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-[12px] px-[20px] py-[40px] text-center',
        className,
      )}
    >
      <p className='typo-c1 text-gray6 break-keep'>{message}</p>
      {onRetry && (
        <AgentActionButton
          loading={retrying}
          onClick={() => {
            void handleRetry();
          }}
        >
          {retryLabel}
        </AgentActionButton>
      )}
    </div>
  );
}
