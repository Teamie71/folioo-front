'use client';

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import styles from '@/styles/experience-agent.module.css';
import { cn } from '@/utils/utils';

export const DEFAULT_WORKING_DESCRIPTION =
  'AI 에이전트의 작업이 끝날 때까지 이 활동의 편집이 잠시 제한돼요.';

export type AgentWorkingIndicatorProps = {
  variant?: 'active' | 'reverting';
  text?: string;
  /** `active` 상태에서 보조 안내 문구. `null`을 넘기면 숨긴다. */
  description?: string | null;
  className?: string;
};

function WorkingPhrase({ text }: { text: string }) {
  const reducedMotion = useReducedMotion();

  return (
    <span className={styles.workingTextTrack}>
      <span className='sr-only'>{text}</span>
      <AnimatePresence initial={false} mode='popLayout'>
        <motion.span
          key={text}
          aria-hidden='true'
          className={styles.workingText}
          initial={reducedMotion ? false : { opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
          transition={{ duration: reducedMotion ? 0 : 0.24, ease: 'easeInOut' }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/**
 * v.3A 작업 진행 중(`active`) / 되돌리는 중(`reverting`) 상태 인디케이터.
 */
export function AgentWorkingIndicator({
  variant = 'active',
  text,
  description = DEFAULT_WORKING_DESCRIPTION,
  className,
}: AgentWorkingIndicatorProps) {
  if (variant === 'reverting') {
    const label = text ?? '이전으로 되돌리는 중…';
    return (
      <div
        role='status'
        aria-live='polite'
        className={cn(
          'text-gray6 inline-flex items-center gap-[8px]',
          className,
        )}
      >
        <span
          aria-hidden
          className='border-gray3 border-t-main size-[16px] shrink-0 rounded-full border-2 motion-safe:animate-spin motion-reduce:animate-none'
        />
        <span className='typo-c1 text-gray6'>{label}</span>
      </div>
    );
  }

  const label = text ?? '입력 내용을 확인하고 있어요.';

  return (
    <div
      role='status'
      aria-live='polite'
      className={cn('flex min-w-0 flex-col items-start gap-[8px]', className)}
    >
      <div className='flex max-w-full min-w-0 items-start gap-[4px]'>
        <span aria-hidden className={styles.workingDotSlot}>
          <span className={styles.workingDot} />
        </span>
        <WorkingPhrase text={label} />
      </div>
      {description && (
        <p className='typo-c2 text-gray6 pl-[24px] break-keep'>{description}</p>
      )}
    </div>
  );
}
