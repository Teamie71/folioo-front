'use client';

import { useRef, useState } from 'react';
import styles from '@/styles/experience-agent.module.css';
import type {
  AgentSelection,
  AgentSelectionResult,
} from '../model/agentSelection';

export type AgentSelectionView = {
  selection: AgentSelection;
  issue?: { message: string; candidateIds?: string[] };
  onSubmit: (
    selectionId: string,
    candidateIds: readonly string[],
  ) => Promise<void>;
};

export function ExperienceAgentSelection({
  selection,
  issue,
  onSubmit,
  disabled,
}: AgentSelectionView & { disabled?: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);

  async function submit() {
    if (disabled || !selected.length || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(undefined);
    try {
      await onSubmit(selection.selection_id, selected);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        setError(
          cause instanceof Error ? cause.message : '경험을 선택하지 못했어요.',
        );
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <fieldset
      className='border-gray4 flex flex-col gap-3 rounded-xl border p-4 text-sm'
      disabled={disabled || pending}
      aria-busy={pending}
    >
      <legend className='px-1 font-semibold'>
        정리할 경험을 선택해 주세요
      </legend>
      {selection.notices.map((notice, index) => (
        <p key={`${index}:${notice}`}>{notice}</p>
      ))}
      <div className='flex max-h-64 flex-col gap-2 overflow-y-auto'>
        {selection.candidates.map(({ candidate_id: id, summary }) => (
          <label
            key={id}
            className='flex cursor-pointer items-start gap-2 break-words'
          >
            <input
              type='checkbox'
              className='mt-1 shrink-0'
              checked={selected.includes(id)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelected((current) =>
                  checked
                    ? [...current, id]
                    : current.filter((value) => value !== id),
                );
              }}
            />
            <span>
              {summary}
              {issue?.candidateIds?.includes(id) && (
                <span className='text-error block'>함께 선택해 주세요</span>
              )}
            </span>
          </label>
        ))}
      </div>
      {(error || issue) && (
        <p role='alert' className='text-error'>
          {error ?? issue?.message}
        </p>
      )}
      <button
        type='button'
        className={`${styles.retryButton} self-end`}
        disabled={!selected.length || disabled || pending}
        onClick={() => void submit()}
      >
        {pending ? '제출 중…' : '선택 제출'}
      </button>
    </fieldset>
  );
}

export function ExperienceAgentSelectionSummary({
  result,
}: {
  result: AgentSelectionResult;
}) {
  const selected = new Set(result.selected_candidate_ids);
  return (
    <details className='border-gray4 rounded-xl border p-3 text-sm'>
      <summary className='cursor-pointer font-semibold'>선택된 경험</summary>
      {result.auto_selected && (
        <p className='mt-2'>
          선택 시간이 지나 모든 경험이 자동으로 선택됐어요.
        </p>
      )}
      <ul className='mt-2 space-y-1'>
        {result.candidates.map((candidate) => (
          <li key={candidate.candidate_id}>
            {selected.has(candidate.candidate_id) ? '선택 · ' : '미선택 · '}
            {candidate.summary}
          </li>
        ))}
      </ul>
    </details>
  );
}
