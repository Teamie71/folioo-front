'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import styles from '@/styles/experience-agent.module.css';
import { cn } from '@/utils/utils';

export const AGENT_TOAST_DURATION_MS = 2000;

export function formatAgentActionErrorMessage(action: string): string {
  return `${action} 중 문제가 발생했어요.\n잠시 후 다시 시도해 주세요.`;
}

export type AgentToastAppearance = 'floating' | 'agent';
export type AgentToastPlacement = 'inline' | 'bottomRight' | 'anchor';

export type AgentToastAction = {
  label: string;
  onClick: () => void;
};

export type AgentToastProps = {
  message: string;
  appearance?: AgentToastAppearance;
  placement?: AgentToastPlacement;
  showIcon?: boolean;
  action?: AgentToastAction;
  /** 자동 닫힘 시간(ms). v.3A 공통 2000ms. `0` 또는 `null`이면 자동 닫힘 비활성화. */
  duration?: number | null;
  anchor?: RefObject<HTMLElement | null>;
  onDismiss?: () => void;
  className?: string;
};

/**
 * v.3A 토스트 공용 컴포넌트 (`floating` 32×16 보더 / `agent` 360px 12px 보더리스).
 * 자동 닫힘은 v.3A 정책에 따라 2초(2000ms)를 기본값으로 사용한다.
 */
export function AgentToast({
  message,
  appearance = 'floating',
  placement = 'inline',
  showIcon = false,
  action,
  duration = AGENT_TOAST_DURATION_MS,
  anchor,
  onDismiss,
  className,
}: AgentToastProps) {
  const toastRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef(onDismiss);
  const [paused, setPaused] = useState(false);

  useLayoutEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);

  useLayoutEffect(() => {
    if (placement !== 'anchor' || !anchor) return;
    const update = () => {
      if (!anchor.current || !toastRef.current) return;
      const rect = anchor.current.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const edge = 16;
      const right = Math.max(edge, viewportWidth - rect.right);
      toastRef.current.style.right = `${right}px`;
      toastRef.current.style.bottom = `${viewportHeight - rect.top + 20}px`;
      const availableWidth = Math.max(0, viewportWidth - right - edge);
      if (appearance === 'agent') {
        const agentWidth = Math.min(rect.width, availableWidth);
        toastRef.current.style.width = `${agentWidth}px`;
        toastRef.current.style.maxWidth = `${agentWidth}px`;
      } else {
        toastRef.current.style.width = '';
        toastRef.current.style.maxWidth = `${availableWidth}px`;
      }
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    const observer = new ResizeObserver(update);
    if (anchor.current) observer.observe(anchor.current);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, [anchor, appearance, placement]);

  useEffect(() => {
    if (!duration || duration <= 0 || !dismissRef.current || paused) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (
        placement === 'bottomRight' &&
        (document.visibilityState !== 'visible' || !document.hasFocus())
      ) {
        return;
      }
      timer = window.setTimeout(() => {
        dismissRef.current?.();
      }, duration);
    };

    schedule();
    if (placement === 'bottomRight') {
      document.addEventListener('visibilitychange', schedule);
      window.addEventListener('focus', schedule);
      window.addEventListener('blur', schedule);
      return () => {
        window.clearTimeout(timer);
        document.removeEventListener('visibilitychange', schedule);
        window.removeEventListener('focus', schedule);
        window.removeEventListener('blur', schedule);
      };
    }

    return () => window.clearTimeout(timer);
  }, [duration, paused, placement]);

  const isInteractive = Boolean(action);
  const role = showIcon ? 'alert' : 'status';

  const content = (
    <div
      ref={toastRef}
      role={role}
      aria-live={showIcon ? 'assertive' : 'polite'}
      onMouseEnter={isInteractive ? () => setPaused(true) : undefined}
      onMouseLeave={isInteractive ? () => setPaused(false) : undefined}
      onFocus={isInteractive ? () => setPaused(true) : undefined}
      onBlur={isInteractive ? () => setPaused(false) : undefined}
      className={cn(
        'bg-sub1 text-gray9 inline-flex items-center gap-[8px] rounded-[12px] shadow-[0_4px_8px_0_rgba(0,0,0,0.2)]',
        appearance === 'floating'
          ? 'border-gray4 justify-center border px-[31px] py-[15px]'
          : 'w-full justify-start border-0 p-[12px]',
        placement === 'inline' &&
          (appearance === 'agent' ? 'max-w-[min(360px,100%)]' : 'max-w-full'),
        placement === 'bottomRight' &&
          'fixed right-[20px] bottom-[24px] z-[1000] max-w-[calc(100vw-36px)]',
        placement === 'anchor' && 'fixed z-[1000] w-max',
        placement !== 'inline' && styles.toastEnter,
        !isInteractive && placement !== 'inline' && 'pointer-events-none',
        className,
      )}
    >
      {showIcon && (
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
      )}
      <div
        className={cn(
          'flex min-w-0 flex-1 items-center',
          appearance === 'agent' ? 'gap-[20px]' : 'gap-[24px]',
        )}
      >
        <span className='typo-b2-sb text-gray9 min-w-0 flex-1 break-keep whitespace-pre-line'>
          {message}
        </span>
        {action && (
          <button
            type='button'
            onClick={action.onClick}
            className='typo-b2-sb text-main hover:text-main-hover focus-visible:outline-main shrink-0 cursor-pointer whitespace-nowrap underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-offset-2'
          >
            {action.label}
          </button>
        )}
      </div>
    </div>
  );

  if (placement === 'inline' || typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
}
