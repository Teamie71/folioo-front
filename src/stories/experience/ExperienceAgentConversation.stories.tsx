import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ExperienceListAgentPanel } from '@/features/experience/list/components/ExperienceListAgentPanel';
import { useExperienceListStore } from '@/store/useExperienceListStore';

const meta = {
  title: 'Experience/Agent/Conversation',
  component: ExperienceListAgentPanel,
  args: { mode: 'chat' },
  parameters: { layout: 'centered' },
  beforeEach: () => {
    const previous = useExperienceListStore.getState();
    useExperienceListStore.setState({
      agentOpen: true,
      groups: [{ id: 'preview-group', name: '2026', isUnclassified: false }],
      experiences: [
        {
          id: 'preview',
          name: '새로운 활동 1',
          groupId: 'preview-group',
          blocks: [],
        },
      ],
      selection: { kind: 'experience', id: 'preview' },
    });
    return () => useExperienceListStore.setState(previous);
  },
  decorators: [
    (Story) => (
      <div className='h-[800px]'>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ExperienceListAgentPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const IntroScenarios: Story = {};

export const FullFlowAllStates: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'u-1',
            role: 'user',
            content: '오늘 발표한 디자인 시스템 토큰 정리 내용 저장해줘.',
            source: 'kakao',
          },
          {
            id: 'a-1',
            role: 'assistant',
            content:
              '내용을 분석하여 경험을 정리했어요.\n• 담당업무 아래 1개의 블록 생성',
            reverted: true,
          },
          {
            id: 'u-2',
            role: 'user',
            content: '이 파일들에서 핵심 경험만 골라서 정리해줘.',
            attachments: [
              { name: '포트폴리오_2026.pdf', size: 2411724 },
              {
                name: '손상된_첨부.docx',
                status: 'error',
                onRetry: async () => {
                  await new Promise((resolve) => setTimeout(resolve, 500));
                },
              },
            ],
          },
          {
            id: 'a-2',
            role: 'assistant',
            content: '',
            selectionCard: {
              title:
                '파일에서 여러 개의 경험을 찾았어요.\n어떤 경험을 새로운 활동 1에 정리할까요?',
              options: [
                { id: '1', label: '디자인 시스템 토큰 개편 및 문서화' },
                { id: '2', label: '에이전트 UI 컴포넌트 표준화' },
                { id: '3', label: '모바일 반응형 워크스페이스 개선' },
              ],
              defaultSelectedIds: ['1', '2'],
              onSubmit: async () => {
                await new Promise((resolve) => setTimeout(resolve, 500));
              },
            },
          },
          {
            id: 'a-3',
            role: 'assistant',
            content:
              '선택하신 경험을 바탕으로 정리했어요.\n• 문제해결 아래 2개의 블록 생성',
            selectedExperiences: {
              defaultOpen: true,
              items: [
                {
                  id: '1',
                  label: '디자인 시스템 토큰 개편 및 문서화',
                  selected: true,
                },
                {
                  id: '2',
                  label: '에이전트 UI 컴포넌트 표준화',
                  selected: true,
                },
                {
                  id: '3',
                  label: '모바일 반응형 워크스페이스 개선',
                  selected: false,
                },
              ],
            },
            onRevert: async () => {},
          },
          {
            id: 'a-4',
            role: 'assistant',
            content: '',
            stopped: true,
          },
        ],
        isWorking: true,
        workingText: '경험을 분석하고 있어요.',
      },
    },
  },
};

export const Working: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: '1',
            role: 'user',
            content: '고객 문의를 분석하고 안내 문구를 개선했어.',
          },
        ],
        isWorking: true,
      },
    },
  },
};

export const LongMessage: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: '1',
            role: 'user',
            content: '긴문장'.repeat(100) + '\n줄바꿈도 그대로 표시해줘.',
          },
        ],
        isWorking: true,
      },
    },
  },
};

export const Idle: Story = {
  args: {
    conversations: {
      preview: {
        messages: [{ id: '1', role: 'user', content: '고객 문의를 분석했어.' }],
        isWorking: false,
      },
    },
  },
};

export const KakaoMessage: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'kakao-user',
            role: 'user',
            content: '고객 문의를 분석하고 안내 문구를 개선했어.',
            source: 'kakao',
          },
        ],
        isWorking: true,
      },
    },
  },
};

const successContent =
  '내용을 분석하여 경험을 정리했어요.\n• 문제해결 아래 1개의 블록 수정\n• 담당업무 아래 2개의 블록 생성';

export const Success: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          { id: 'user', role: 'user', content: '고객 문의를 분석했어.' },
          {
            id: 'success',
            role: 'assistant',
            content: successContent,
            onRevert: async () => {
              // Storybook에서만 이전 블록 상태 복원을 모사한다.
              useExperienceListStore.setState((state) => ({
                experiences: state.experiences.map((item) =>
                  item.id === 'preview' ? { ...item, blocks: [] } : item,
                ),
              }));
            },
          },
        ],
      },
    },
  },
};

export const Reverting: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          { id: 'user', role: 'user', content: '고객 문의를 분석했어.' },
          {
            id: 'reverting',
            role: 'assistant',
            content: successContent,
            reverting: true,
          },
        ],
      },
    },
  },
};

export const Reverted: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'success',
            role: 'assistant',
            content: successContent,
            reverted: true,
          },
        ],
      },
    },
  },
};

export const Stopped: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'user',
            role: 'user',
            content: '회의록에서 내가 담당한 부분만 정리해줘.',
            attachments: [{ name: '주간회의록.md', size: 12288 }],
          },
          {
            id: 'stopped',
            role: 'assistant',
            content: '',
            stopped: true,
          },
        ],
      },
    },
  },
};

export const SelectionQuestionCard: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'user',
            role: 'user',
            content: '이 포트폴리오에서 경험 정리해줘.',
            attachments: [
              { name: '포트폴리오_2026.pdf', size: 2411724 },
              { name: '성과요약.docx', size: 428032 },
            ],
          },
          {
            id: 'question',
            role: 'assistant',
            content: '',
            selectionCard: {
              title:
                '파일에서 여러 개의 경험을 찾았어요.\n어떤 경험을 새로운 활동 1에 정리할까요?',
              options: [
                { id: '1', label: '디자인 시스템 토큰 개편 및 문서화' },
                { id: '2', label: '에이전트 UI 컴포넌트 표준화' },
                { id: '3', label: '모바일 반응형 워크스페이스 개선' },
              ],
              defaultSelectedIds: ['1', '2'],
              onSubmit: async () => {
                await new Promise((resolve) => setTimeout(resolve, 600));
              },
            },
          },
        ],
      },
    },
  },
};

export const SelectedExperiencesSummary: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'user',
            role: 'user',
            content: '이 포트폴리오에서 경험 정리해줘.',
            attachments: [{ name: '포트폴리오_2026.pdf', size: 2411724 }],
          },
          {
            id: 'summary',
            role: 'assistant',
            content: successContent,
            selectedExperiences: {
              defaultOpen: true,
              timedOut: true,
              items: [
                {
                  id: '1',
                  label: '디자인 시스템 토큰 개편 및 문서화',
                  selected: true,
                },
                {
                  id: '2',
                  label: '에이전트 UI 컴포넌트 표준화',
                  selected: true,
                },
                {
                  id: '3',
                  label: '모바일 반응형 워크스페이스 개선',
                  selected: false,
                },
              ],
            },
            onRevert: async () => {},
          },
        ],
      },
    },
  },
};

export const RevertFailed: Story = {
  args: {
    conversations: {
      preview: {
        messages: [
          {
            id: 'success',
            role: 'assistant',
            content: successContent,
            onRevert: async () => {
              throw new Error('Preview failure');
            },
          },
        ],
      },
    },
  },
};

export const Failed: Story = {
  args: {
    dailyChatCount: 37,
    conversations: {
      preview: {
        messages: [
          {
            id: 'user',
            role: 'user',
            content: '이 자기소개서에서 사용한 소재를 경험으로 정리해줘.',
            attachments: [
              {
                name: '자기소개서.pdf',
                size: 1258291,
                status: 'error',
                onRetry: async () => {
                  await new Promise((resolve) => setTimeout(resolve, 500));
                },
              },
            ],
          },
        ],
        failure: {
          nodeId: 'analyze',
          onRetry: async (nodeId) => {
            if (nodeId !== 'analyze') throw new Error('wrong node');
            throw new Error('Preview: retry failed');
          },
        },
      },
    },
  },
};

export const ChatLoadError: Story = {
  args: {
    conversations: {
      preview: {
        messages: [],
        loadError: {
          onRetry: async () => {
            await new Promise((resolve) => setTimeout(resolve, 500));
          },
        },
      },
    },
  },
};

export const LimitReached: Story = { args: { dailyChatCount: 40 } };
export const BeforeLimitDisplay: Story = { args: { dailyChatCount: 36 } };
