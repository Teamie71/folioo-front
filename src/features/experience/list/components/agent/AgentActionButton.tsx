'use client';

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '@/utils/utils';

export type AgentActionButtonSize = 'xs' | 's';

export type AgentActionButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> & {
  children: ReactNode;
  /** `'xs'`는 직사각(6px · 높이 29px), `'s'`는 캡슐(rounded-full · 높이 37px · `ErrorState` 조회 실패 등). @default 'xs' */
  size?: AgentActionButtonSize;
  trailingIcon?: ReactNode;
  loading?: boolean;
};

/**
 * v.3A Neutral Outline 버튼 (`xs`: `완료 >` · `다시 시도`, `s`: 조회 실패 `다시 시도하기`).
 * Loading 중에는 라벨 너비를 유지한 채 `bg-gray4` + 흰 스피너를 가운데 표시한다.
 */
export function AgentActionButton({
  children,
  size = 'xs',
  trailingIcon,
  loading = false,
  disabled = false,
  className,
  type = 'button',
  ...props
}: AgentActionButtonProps) {
  const isDisabled = disabled || loading;
  const isSmall = size === 's';

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        'typo-c1 focus-visible:outline-main relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-[8px] border whitespace-nowrap transition-[background-color,color,border-color,transform] duration-120 ease-out focus-visible:outline-2 focus-visible:outline-offset-2',
        isSmall
          ? 'h-[37px] rounded-full px-[11px] py-[7px]'
          : 'h-[29px] rounded-[6px] px-[7px] py-[3px]',
        loading
          ? isSmall
            ? 'border-gray4 bg-gray4 cursor-progress text-white'
            : 'bg-gray4 cursor-progress border-transparent text-white'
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
            className={cn(
              'inline-flex shrink-0 items-center justify-center',
              !isSmall && '-mx-[6px]',
            )}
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
