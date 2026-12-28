import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ExperienceListAgentPanel } from '@/features/experience/list/components/ExperienceListAgentPanel';
import { useAgentStatusStore } from '@/features/experience/list/model/agentStatusStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';

const meta = {
  title: 'Experience/Agent/Panel',
  component: ExperienceListAgentPanel,
  args: { mode: 'chat' },
  parameters: { layout: 'centered' },
  beforeEach: () => {
    const prevList = useExperienceListStore.getState();
    const prevStatus = useAgentStatusStore.getState();
    const prevAuth = useAuthStore.getState();

    useAuthStore.setState({
      accessToken: 'storybook-preview-token',
      sessionRestoreAttempted: true,
    });
    useExperienceListStore.setState({
      agentOpen: true,
      isContentLoading: false,
      groups: [
        { id: 'group-2026', name: '2026', isUnclassified: false },
        { id: 'group-2025', name: '2025', isUnclassified: false },
      ],
      experiences: [
        {
          id: 'exp-1',
          name: '디자인 시스템 구축 프로젝트',
          groupId: 'group-2026',
          blocks: [],
        },
        {
          id: 'exp-2',
          name: '스타트업 여름 인턴십',
          groupId: 'group-2026',
          blocks: [],
        },
        {
          id: 'exp-3',
          name: '졸업 전시 운영위원회',
          groupId: 'group-2025',
          blocks: [],
        },
      ],
      selection: null,
    });
    useAgentStatusStore.setState({
      byExperienceId: {
        'exp-1': { kind: 'working', requestId: 'req-1' },
        'exp-2': { kind: 'success', requestId: 'req-2' },
        'exp-3': { kind: 'error', requestId: 'req-3' },
      },
    });

    return () => {
      useExperienceListStore.setState(prevList);
      useAgentStatusStore.setState(prevStatus);
      useAuthStore.setState(prevAuth);
    };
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

export const AgentListWithStatuses: Story = {};

export const ListLoadError: Story = {
  args: {
    listLoadError: {
      onRetry: async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
      },
    },
  },
};

export const InitialSkeleton: Story = {
  beforeEach: () => {
    const prev = useExperienceListStore.getState();
    useExperienceListStore.setState({
      agentOpen: true,
      isContentLoading: true,
    });
    return () => useExperienceListStore.setState(prev);
  },
};

export const ComingSoon: Story = {
  args: {
    mode: 'comingSoon',
  },
};
