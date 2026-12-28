'use client';

import { useState } from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check } from 'lucide-react';
import { AgentChevronRightIcon } from '@/components/icons/agent/AgentChevronRightIcon';
import { cn } from '@/utils/utils';
import { AgentActionButton } from './AgentActionButton';

export type AgentSelectionOption = {
  id: string;
  label: string;
  disabled?: boolean;
};

export type AgentSelectionCardProps = {
  title: string;
  description?: string;
  options: readonly AgentSelectionOption[];
  selectedIds?: readonly string[];
  defaultSelectedIds?: readonly string[];
  onSelectedIdsChange?: (ids: string[]) => void;
  onSubmit?: (selectedIds: string[]) => void | Promise<void>;
  submitLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
};

/**
 * v.3A 경험 선택 질문 카드 (`inset` 그림자 · 20px 라운딩 · 컴팩트 체크박스 + 우측 하단 `완료 >`).
 * ※ 단일 선택형 활동 이동 카드는 기획 보류(미정)로 현재 복수 선택만 지원한다.
 */
export function AgentSelectionCard({
  title,
  description = '여러 개의 경험을 선택할 수 있어요.',
  options,
  selectedIds: controlledSelectedIds,
  defaultSelectedIds = [],
  onSelectedIdsChange,
  onSubmit,
  submitLabel = '완료',
  disabled = false,
  loading: controlledLoading = false,
  className,
}: AgentSelectionCardProps) {
  const [uncontrolledIds, setUncontrolledIds] = useState<string[]>([
    ...defaultSelectedIds,
  ]);
  const [submitting, setSubmitting] = useState(false);

  const selectedIds = controlledSelectedIds ?? uncontrolledIds;
  const isLoading = controlledLoading || submitting;
  const isCardDisabled = disabled || isLoading;

  const updateSelected = (next: string[]) => {
    if (controlledSelectedIds === undefined) {
      setUncontrolledIds(next);
    }
    onSelectedIdsChange?.(next);
  };

  const toggleOption = (id: string, checked: boolean) => {
    if (isCardDisabled) return;
    const exists = selectedIds.includes(id);
    if (checked && !exists) {
      updateSelected([...selectedIds, id]);
    } else if (!checked && exists) {
      updateSelected(selectedIds.filter((item) => item !== id));
    }
  };

  const handleSubmit = async () => {
    if (!onSubmit || isCardDisabled || selectedIds.length === 0) return;
    setSubmitting(true);
    try {
      await onSubmit([...selectedIds]);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={cn(
        'flex w-full max-w-[360px] flex-col gap-[20px] rounded-[20px] bg-white px-[20px] py-[16px] shadow-[0_1px_4px_rgba(0,0,0,0.15),inset_0_2px_4px_rgba(0,0,0,0.25)]',
        className,
      )}
    >
      <div className='flex flex-col gap-[2px]'>
        <p className='typo-b2-sb text-gray9 break-keep whitespace-pre-line'>
          {title}
        </p>
        {description && (
          <p className='typo-c1 text-gray6 break-keep'>{description}</p>
        )}
      </div>

      <div className='flex items-end justify-between gap-[12px]'>
        <div
          role='group'
          aria-label={title}
          className='flex min-w-0 flex-1 flex-col gap-[8px]'
        >
          {options.map((option) => {
            const checked = selectedIds.includes(option.id);
            const optionDisabled = isCardDisabled || Boolean(option.disabled);
            return (
              <label
                key={option.id}
                className={cn(
                  'inline-flex min-h-[21px] items-start gap-[8px]',
                  optionDisabled
                    ? 'cursor-not-allowed opacity-60'
                    : 'cursor-pointer',
                )}
              >
                <CheckboxPrimitive.Root
                  type='button'
                  checked={checked}
                  disabled={optionDisabled}
                  onCheckedChange={(value) =>
                    toggleOption(option.id, value === true)
                  }
                  className='focus-visible:outline-main data-[state=checked]:bg-main disabled:border-gray4 disabled:text-gray5 mt-[0.5px] grid size-[20px] shrink-0 place-content-center rounded-[4px] border border-black bg-white text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:bg-[#f7f7f8] data-[state=checked]:border-black'
                >
                  <CheckboxPrimitive.Indicator className='grid place-content-center text-current'>
                    <Check size={14} strokeWidth={2.5} aria-hidden />
                  </CheckboxPrimitive.Indicator>
                </CheckboxPrimitive.Root>
                <span className='typo-c1 text-gray9 min-w-0 break-words'>
                  {option.label}
                </span>
              </label>
            );
          })}
        </div>

        <AgentActionButton
          disabled={disabled || selectedIds.length === 0}
          loading={isLoading}
          trailingIcon={<AgentChevronRightIcon className='size-[16px]' />}
          onClick={() => {
            void handleSubmit();
          }}
        >
          {submitLabel}
        </AgentActionButton>
      </div>
    </div>
  );
}
