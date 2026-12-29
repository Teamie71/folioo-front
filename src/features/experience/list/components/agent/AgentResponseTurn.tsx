'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import styles from '@/styles/experience-agent.module.css';
import {
  AgentSelectedExperiencesAccordion,
  type AgentSelectedExperienceItem,
} from './AgentSelectedExperiencesAccordion';
import {
  AgentSelectionCard,
  type AgentSelectionCardProps,
} from './AgentSelectionCard';
import { AgentWorkingIndicator } from './AgentWorkingIndicator';

export type AgentSelectionCardData = Omit<AgentSelectionCardProps, 'className'>;

export type AgentSelectedExperiencesData = {
  items: readonly AgentSelectedExperienceItem[];
  triggerLabel?: string;
  defaultOpen?: boolean;
  timedOut?: boolean;
  timeoutMessage?: string;
};

export type AgentResponseTurnProps = {
  content?: string;
  onRevert?: () => Promise<void>;
  reverted?: boolean;
  reverting?: boolean;
  stopped?: boolean;
  stoppedMessage?: string;
  canRevert?: boolean;
  selectionCard?: AgentSelectionCardData;
  selectedExperiences?: AgentSelectedExperiencesData;
};

/**
 * v.3A 에이전트 응답 턴 UI.
 * 일반 응답 · 되돌리기 · 되돌리기 중 · 되돌리기 완료 · 중지 · 경험 선택 질문 카드 · 선택된 경험 아코디언 상태를 모두 지원한다.
 */
export function AgentResponseTurn({
  content,
  onRevert,
  reverted: revertedProp = false,
  reverting: revertingProp = false,
  stopped = false,
  stoppedMessage = '중지된 요청이에요.',
  canRevert = false,
  selectionCard,
  selectedExperiences,
}: AgentResponseTurnProps) {
  const groups = useExperienceListStore((s) => s.groups);
  const experiences = useExperienceListStore((s) => s.experiences);
  const [baseline] = useState(() => ({ groups, experiences }));
  const [revertedLocal, setRevertedLocal] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  const isReverted = revertedProp || revertedLocal;
  const isReverting = revertingProp || pending;
  const unchanged =
    groups === baseline.groups && experiences === baseline.experiences;

  const revert = async () => {
    if (!onRevert || inFlight.current || !canRevert || !unchanged) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      await onRevert();
      setRevertedLocal(true);
    } catch {
      setError('이전으로 되돌리지 못했어요. 다시 시도해 주세요.');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <div className={styles.assistantMessageRow}>
      {selectedExperiences && selectedExperiences.items.length > 0 && (
        <AgentSelectedExperiencesAccordion
          items={selectedExperiences.items}
          triggerLabel={selectedExperiences.triggerLabel}
          defaultOpen={selectedExperiences.defaultOpen}
          timedOut={selectedExperiences.timedOut}
          timeoutMessage={selectedExperiences.timeoutMessage}
        />
      )}

      {content && (
        <p
          className={`${styles.assistantMessage} ${isReverted ? styles.revertedResponse : ''}`}
        >
          {content}
        </p>
      )}

      {selectionCard && <AgentSelectionCard {...selectionCard} />}

      {stopped && (
        <p role='status' className={styles.assistantMessage}>
          {stoppedMessage}
        </p>
      )}

      {isReverting ? (
        <AgentWorkingIndicator variant='reverting' className='mt-[4px]' />
      ) : isReverted ? (
        <p role='status' className={styles.revertedNotice}>
          <Image
            src='/RevertCheckIcon.svg'
            alt=''
            width={18}
            height={18}
            className='shrink-0'
          />
          작업 내용을 이전으로 되돌렸어요.
        </p>
      ) : canRevert && unchanged && onRevert ? (
        <button
          type='button'
          onClick={() => {
            void revert();
          }}
          disabled={pending}
          aria-busy={pending}
          className={styles.revertButton}
        >
          <span aria-hidden className={styles.revertIcon} />
          이전으로 되돌리기
        </button>
      ) : null}

      {error && (
        <p role='alert' className={styles.revertError}>
          {error}
        </p>
      )}
    </div>
  );
}
