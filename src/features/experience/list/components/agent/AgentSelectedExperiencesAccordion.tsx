'use client';

import * as AccordionPrimitive from '@radix-ui/react-accordion';
import { AgentCheckCircleIcon } from '@/components/icons/agent/AgentCheckCircleIcon';
import { AgentChevronRightIcon } from '@/components/icons/agent/AgentChevronRightIcon';
import { AgentMinusIcon } from '@/components/icons/agent/AgentMinusIcon';
import { cn } from '@/utils/utils';

export type AgentSelectedExperienceItem = {
  id: string;
  label: string;
  selected: boolean;
};

export const DEFAULT_SELECTION_TIMEOUT_MESSAGE =
  '대기 시간이 만료되어 파일 내의 모든 경험이 선택되었어요.';

export type AgentSelectedExperiencesAccordionProps = {
  items: readonly AgentSelectedExperienceItem[];
  triggerLabel?: string;
  defaultOpen?: boolean;
  timedOut?: boolean;
  timeoutMessage?: string;
  className?: string;
};

/**
 * v.3A 경험 선택 완료 후 대화 상단에 노출되는 `선택된 경험` 인라인 토글 아코디언.
 */
export function AgentSelectedExperiencesAccordion({
  items,
  triggerLabel = '선택된 경험',
  defaultOpen = false,
  timedOut = false,
  timeoutMessage = DEFAULT_SELECTION_TIMEOUT_MESSAGE,
  className,
}: AgentSelectedExperiencesAccordionProps) {
  return (
    <AccordionPrimitive.Root
      type='single'
      collapsible
      defaultValue={defaultOpen ? 'selected-experiences' : undefined}
      className={cn('w-full min-w-0', className)}
    >
      <AccordionPrimitive.Item
        value='selected-experiences'
        className='border-0'
      >
        <AccordionPrimitive.Header className='flex'>
          <AccordionPrimitive.Trigger className='group typo-c1 text-gray6 hover:text-gray9 focus-visible:outline-main inline-flex w-fit cursor-pointer items-center gap-[8px] rounded-[4px] bg-transparent p-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2'>
            <span>{triggerLabel}</span>
            <AgentChevronRightIcon className='text-gray5 group-hover:text-gray6 size-[16px] shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-90' />
          </AccordionPrimitive.Trigger>
        </AccordionPrimitive.Header>

        <AccordionPrimitive.Content className='data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down overflow-hidden'>
          <div className='mt-[8px] flex flex-col gap-[8px]'>
            <ul className='flex flex-col'>
              {items.map((item) => (
                <li
                  key={item.id}
                  className='flex min-w-0 items-center gap-[8px]'
                >
                  {item.selected ? (
                    <AgentCheckCircleIcon className='size-[16px] shrink-0 text-black' />
                  ) : (
                    <AgentMinusIcon className='text-gray5 size-[16px] shrink-0' />
                  )}
                  <span
                    className={cn(
                      'typo-c1 min-w-0 break-words',
                      item.selected ? 'text-gray9' : 'text-gray6',
                    )}
                  >
                    {item.label}
                  </span>
                </li>
              ))}
            </ul>
            {timedOut && (
              <p className='typo-c2 text-gray6 break-keep'>{timeoutMessage}</p>
            )}
          </div>
        </AccordionPrimitive.Content>
      </AccordionPrimitive.Item>
    </AccordionPrimitive.Root>
  );
}
