'use client';

import { useState, type ReactNode } from 'react';
import { cn } from '@/utils/utils';
import { AgentActionButton } from './AgentActionButton';

export type AgentErrorStateProps = {
  message?: string;
  retryLabel?: string;
  /** 생략 시 24px 주의 아이콘(`ErrorIcon`, `color/icon/primary`)을 문구 왼쪽에 기본 표시한다. 숨기려면 `null`. */
  visual?: ReactNode;
  onRetry?: () => void | Promise<void>;
  className?: string;
};

function DefaultWarningIcon() {
  return (
    <svg
      aria-hidden
      xmlns='http://www.w3.org/2000/svg'
      width={24}
      height={24}
      viewBox='0 0 50 50'
      fill='none'
      className='text-main block size-[24px] shrink-0'
    >
      <circle cx={25} cy={25} r={25} fill='currentColor' />
      <path fill='#FFFFFF' d='M27.5 37.5h-5v-5h5zm0-10h-5l-1.25-15h7.5z' />
    </svg>
  );
}

/**
 * v.3A 에이전트 리스트(80:568) · 채팅 조회 실패(80:479) 공용 UI (`ErrorState` Chat · Center 규격).
 * - 24px 주의 아이콘(`color/icon/primary`) + 8px + `Body2_SB`(`#1A1A1A`)
 * - 문구 ↔ 버튼 간격 `12px` + `S - Action Button` (`Neutral outline`, `다시 시도하기`)
 */
export function AgentErrorState({
  message = '정보를 불러오지 못했어요.',
  retryLabel = '다시 시도하기',
  visual,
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

  const resolvedVisual = visual !== undefined ? visual : <DefaultWarningIcon />;

  return (
    <div
      role='alert'
      aria-busy={retrying || undefined}
      className={cn(
        'flex flex-1 flex-col items-center justify-center gap-[12px] px-[20px] py-[40px] text-center',
        className,
      )}
    >
      <div className='inline-flex max-w-full items-center justify-center gap-[8px]'>
        {resolvedVisual !== null && resolvedVisual !== false && resolvedVisual}
        <p className='typo-b2-sb text-gray9 break-keep whitespace-pre-line'>
          {message}
        </p>
      </div>
      {onRetry && (
        <AgentActionButton
          size='s'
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
