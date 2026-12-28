'use client';

import { cn } from '@/utils/utils';

export type AgentPromptScenario = {
  title: string;
  requiresFile: boolean;
  prompts: readonly string[];
};

export const AGENT_PROMPT_SCENARIOS: readonly AgentPromptScenario[] = [
  {
    title: '채팅에 나의 경험 입력하기',
    requiresFile: false,
    prompts: [
      '고객 문의 200건을 살펴보니 비슷한 질문이 많아서 안내 문구를 바꿨고, 반복 문의가 30% 줄었어.',
      '팀원마다 자료 정리 방식이 달라서 보기 힘들었어. 그래서 공용 템플릿을 만들었더니, 쓰기도 편하고 보기도 편했어.',
    ],
  },
  {
    title: '파일로 나의 경험 업로드하기',
    requiresFile: true,
    prompts: [
      '이 자기소개서에서 사용한 소재를 경험으로 정리해줘.',
      '이 회의록을 바탕으로 문제 해결 경험을 정리해줘.',
    ],
  },
] as const;

export type AgentPromptCardsProps = {
  scenarios?: readonly AgentPromptScenario[];
  onSelectPrompt: (prompt: string, requiresFile: boolean) => void;
  className?: string;
};

/**
 * v.3A 채팅 시작 전 예시 프롬프트 카드 2그룹 (흰 배경 · gray4 보더 카드).
 */
export function AgentPromptCards({
  scenarios = AGENT_PROMPT_SCENARIOS,
  onSelectPrompt,
  className,
}: AgentPromptCardsProps) {
  return (
    <div className={cn('flex flex-col gap-[16px]', className)}>
      {scenarios.map((scenario) => (
        <section
          key={scenario.title}
          aria-label={scenario.title}
          className='flex flex-col gap-[8px]'
        >
          <h3 className='typo-c1 text-main flex items-center gap-[6px]'>
            <span
              aria-hidden
              className='size-[9px] shrink-0 rounded-full bg-gradient-to-b from-[#93B3F4]/75 to-[#5060C5]/75'
            />
            {scenario.title}
          </h3>
          <div className='flex flex-col gap-[8px]'>
            {scenario.prompts.map((prompt) => (
              <button
                key={prompt}
                type='button'
                onClick={() => onSelectPrompt(prompt, scenario.requiresFile)}
                className='typo-c1 border-gray4 text-gray6 hover:bg-gray2 focus-visible:outline-main cursor-pointer rounded-[12px] border bg-white p-[12px] text-left break-keep transition-colors focus-visible:outline-2 focus-visible:outline-offset-2'
              >
                {prompt}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
