'use client';

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '@/utils/utils';

export type AgentActionButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> & {
  children: ReactNode;
  trailingIcon?: ReactNode;
  loading?: boolean;
};

/**
 * v.3A XS Neutral Outline 버튼 (`완료 >`, `다시 시도`, `다시 시도하기` 공용).
 * Loading 중에는 라벨 너비를 유지한 채 테두리 없는 gray4 배경 + 흰 스피너를 가운데 표시한다.
 */
export function AgentActionButton({
  children,
  trailingIcon,
  loading = false,
  disabled = false,
  className,
  type = 'button',
  ...props
}: AgentActionButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'typo-c1 focus-visible:outline-main relative inline-flex h-[29px] shrink-0 cursor-pointer items-center justify-center gap-[8px] rounded-[6px] border px-[7px] py-[3px] whitespace-nowrap transition-[background-color,color,border-color,transform] duration-120 ease-out focus-visible:outline-2 focus-visible:outline-offset-2',
        loading
          ? 'bg-gray4 cursor-progress border-transparent text-white'
          : disabled
            ? 'bg-gray4 cursor-not-allowed border-transparent text-white'
            : 'border-gray4 text-gray9 hover:bg-gray2 active:bg-gray3 bg-white active:scale-[0.97]',
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          'inline-flex items-center gap-[8px]',
          loading && 'opacity-0',
        )}
      >
        <span>{children}</span>
        {trailingIcon && (
          <span
            aria-hidden
            className='-mx-[6px] inline-flex shrink-0 items-center justify-center'
          >
            {trailingIcon}
          </span>
        )}
      </span>
      {loading && (
        <span
          aria-hidden
          className='pointer-events-none absolute inset-0 flex items-center justify-center'
        >
          <span className='size-[14px] rounded-full border-2 border-white/40 border-t-white motion-safe:animate-spin motion-reduce:animate-none' />
        </span>
      )}
    </button>
  );
}
