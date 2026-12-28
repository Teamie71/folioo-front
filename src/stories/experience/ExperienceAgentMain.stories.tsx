import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ExperienceAgentMain } from '@/features/experience/list/components/ExperienceAgentMain';
import type { AgentComposerFile } from '@/features/experience/list/components/agent';
import { useAuthStore } from '@/store/useAuthStore';

const meta = {
  title: 'Experience/Agent/Main',
  parameters: {
    layout: 'centered',
  },
  beforeEach: () => {
    const prev = useAuthStore.getState();
    useAuthStore.setState({
      accessToken: 'storybook-preview-token',
      sessionRestoreAttempted: true,
    });
    return () => useAuthStore.setState(prev);
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

function DesktopIntroDemo() {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<AgentComposerFile[]>([]);

  return (
    <div className='border-gray3 relative flex h-[760px] w-[400px] flex-col overflow-hidden rounded-[12px] border bg-[#f7f7f8]'>
      <ExperienceAgentMain
        input={input}
        onInputChange={setInput}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        onSendFiles={async (_text, _files, onAccepted) => {
          onAccepted();
        }}
      />
    </div>
  );
}

export const DesktopIntro: Story = {
  render: () => <DesktopIntroDemo />,
};

function MobileIntroDemo() {
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);

  return (
    <div className='border-gray3 relative flex h-[720px] w-[375px] flex-col overflow-hidden rounded-[12px] border bg-[#f7f7f8]'>
      <ExperienceAgentMain
        mobile
        input={input}
        onInputChange={setInput}
        attachment={attachment}
        onAttachmentChange={setAttachment}
        onSend={async (_text, _file, onAccepted) => {
          onAccepted();
        }}
      />
    </div>
  );
}

export const MobileIntro: Story = {
  render: () => <MobileIntroDemo />,
};

function MultiFileComposerDemo() {
  const [input, setInput] = useState('이 자료들에서 핵심 성과만 뽑아줘.');
  const [attachments, setAttachments] = useState<AgentComposerFile[]>([
    {
      id: '1',
      name: '포트폴리오_2026.pdf',
      size: 1887436,
      status: 'default',
    },
    {
      id: '2',
      name: '회의록_정리.md',
      size: 24576,
      status: 'uploading',
    },
    {
      id: '3',
      name: '전송실패_문서.docx',
      status: 'error',
      onRetry: async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        setAttachments((prev) =>
          prev.map((item) =>
            item.id === '3'
              ? { ...item, status: 'default', size: 620000 }
              : item,
          ),
        );
      },
    },
  ]);

  return (
    <div className='border-gray3 relative flex h-[760px] w-[400px] flex-col overflow-hidden rounded-[12px] border bg-[#f7f7f8]'>
      <ExperienceAgentMain
        input={input}
        onInputChange={setInput}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        conversation={{
          messages: [
            {
              id: 'u-1',
              role: 'user',
              content: '지난 분기 리서치 문서 기준으로 정리해줘.',
              attachments: [{ name: '리서치_결과.pdf', size: 1258291 }],
            },
            {
              id: 'a-1',
              role: 'assistant',
              content:
                '내용을 분석하여 경험을 정리했어요.\n• 문제해결 아래 1개의 블록 생성',
              onRevert: async () => {},
            },
          ],
        }}
        onSendFiles={async (_text, _files, onAccepted) => {
          onAccepted();
        }}
      />
    </div>
  );
}

export const MultiFileComposer: Story = {
  render: () => <MultiFileComposerDemo />,
};

export const HistoryLoading: Story = {
  render: () => (
    <div className='border-gray3 relative flex h-[760px] w-[400px] flex-col overflow-hidden rounded-[12px] border bg-[#f7f7f8]'>
      <ExperienceAgentMain
        historyLoading
        input=''
        onInputChange={() => {}}
        attachments={[]}
        onAttachmentsChange={() => {}}
      />
    </div>
  ),
};

export const LoadError: Story = {
  render: () => (
    <div className='border-gray3 relative flex h-[760px] w-[400px] flex-col overflow-hidden rounded-[12px] border bg-[#f7f7f8]'>
      <ExperienceAgentMain
        input=''
        onInputChange={() => {}}
        attachments={[]}
        onAttachmentsChange={() => {}}
        loadError={{
          onRetry: async () => {
            await new Promise((resolve) => setTimeout(resolve, 500));
          },
        }}
      />
    </div>
  ),
};
