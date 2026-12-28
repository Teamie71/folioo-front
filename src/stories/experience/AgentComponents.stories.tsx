import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { AgentChevronRightIcon } from '@/components/icons/agent/AgentChevronRightIcon';
import { AgentStatusIndicator } from '@/features/experience/list/components/AgentStatusIndicator';
import {
  AgentActionButton,
  AgentComposer,
  AgentErrorState,
  AgentFileCard,
  AgentPromptCards,
  AgentResponseTurn,
  AgentSelectedExperiencesAccordion,
  AgentSelectionCard,
  AgentUserMessage,
  AgentWorkingIndicator,
  type AgentComposerFile,
} from '@/features/experience/list/components/agent';
import styles from '@/styles/experience-agent.module.css';

const meta = {
  title: 'Experience/Agent/Components',
  parameters: {
    layout: 'padded',
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const ActionButtons: Story = {
  render: () => (
    <div className='flex flex-wrap items-center gap-[12px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentActionButton>다시 시도</AgentActionButton>
      <AgentActionButton>다시 시도하기</AgentActionButton>
      <AgentActionButton size='s'>다시 시도하기 (S)</AgentActionButton>
      <AgentActionButton size='s' loading>
        다시 시도하기
      </AgentActionButton>
      <AgentActionButton
        trailingIcon={<AgentChevronRightIcon className='size-[16px]' />}
      >
        완료
      </AgentActionButton>
      <AgentActionButton
        disabled
        trailingIcon={<AgentChevronRightIcon className='size-[16px]' />}
      >
        완료
      </AgentActionButton>
      <AgentActionButton
        loading
        trailingIcon={<AgentChevronRightIcon className='size-[16px]' />}
      >
        완료
      </AgentActionButton>
    </div>
  ),
};

export const FileCards: Story = {
  render: () => (
    <div className='flex flex-col gap-[12px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentFileCard fileName='포트폴리오_초안.pdf' fileSize={1258291} />
      <AgentFileCard
        fileName='회의록_정리.md'
        fileSize={24576}
        onRemove={() => {}}
      />
      <AgentFileCard
        fileName='아주긴파일명_경험정리_최종본_v3.docx'
        status='uploading'
        onRemove={() => {}}
      />
      <AgentFileCard
        fileName='손상된_문서.pdf'
        status='error'
        onRetry={async () => {
          await new Promise((resolve) => setTimeout(resolve, 600));
        }}
      />
    </div>
  ),
};

export const StatusIndicators: Story = {
  render: () => (
    <div className='flex w-[320px] flex-col gap-[12px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <div className='typo-b2 text-gray9 flex items-center'>
        <span>디자인 시스템 프로젝트 (작업 중)</span>
        <AgentStatusIndicator kind='working' />
      </div>
      <div className='typo-b2 text-gray9 flex items-center'>
        <span>인턴십 활동 (성공 breathing)</span>
        <AgentStatusIndicator kind='success' />
      </div>
      <div className='typo-b2 text-gray9 flex items-center'>
        <span>졸업 전시회 (실패 breathing)</span>
        <AgentStatusIndicator kind='error' />
      </div>
    </div>
  ),
};

export const UserMessages: Story = {
  render: () => (
    <div
      className={`w-[360px] rounded-[12px] bg-[#f7f7f8] p-[24px] ${styles.messages}`}
    >
      <AgentUserMessage content='고객 문의 200건을 분석해서 자주 묻는 질문을 정리했어.' />
      <AgentUserMessage
        content='오늘 발표한 디자인 시스템 토큰 정리 내용 저장해줘.'
        source='kakao'
      />
      <AgentUserMessage
        attachments={[
          { name: '포트폴리오_초안.pdf', size: 1258291 },
          {
            name: '추가자료.docx',
            status: 'error',
            onRetry: async () => {
              await new Promise((resolve) => setTimeout(resolve, 500));
            },
          },
        ]}
        content='이 파일들에서 핵심 성과만 뽑아서 정리해줘.'
      />
    </div>
  ),
};

export const WorkingIndicators: Story = {
  render: () => (
    <div className='flex w-[360px] flex-col gap-[24px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentWorkingIndicator
        variant='active'
        text='입력 내용을 확인하고 있어요.'
      />
      <AgentWorkingIndicator
        variant='active'
        text='경험을 분석하고 있어요.'
        description={null}
      />
      <AgentWorkingIndicator variant='reverting' />
    </div>
  ),
};

export const ResponseTurns: Story = {
  render: () => (
    <div className='flex w-[360px] flex-col gap-[28px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentResponseTurn
        content={
          '내용을 분석하여 경험을 정리했어요.\n• 문제해결 아래 1개의 블록 수정\n• 담당업무 아래 2개의 블록 생성'
        }
        canRevert
        onRevert={async () => {
          await new Promise((resolve) => setTimeout(resolve, 600));
        }}
      />
      <AgentResponseTurn
        content='내용을 분석하여 경험을 정리했어요.'
        reverting
      />
      <AgentResponseTurn
        content='내용을 분석하여 경험을 정리했어요.'
        reverted
      />
      <AgentResponseTurn stopped />
    </div>
  ),
};

function SelectionCardDemo() {
  const [selected, setSelected] = useState<string[]>(['exp-1', 'exp-2']);
  const [submitted, setSubmitted] = useState<string | null>(null);

  return (
    <div className='flex flex-col gap-[12px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentSelectionCard
        title={
          '파일에서 여러 개의 경험을 찾았어요.\n어떤 경험을 디자인 시스템 프로젝트에 정리할까요?'
        }
        options={[
          { id: 'exp-1', label: '디자인 토큰 구조 개편 및 문서화' },
          { id: 'exp-2', label: '컴포넌트 접근성 감사 및 개선' },
          { id: 'exp-3', label: '온보딩 가이드 제작' },
        ]}
        selectedIds={selected}
        onSelectedIdsChange={setSelected}
        onSubmit={async (ids) => {
          await new Promise((resolve) => setTimeout(resolve, 600));
          setSubmitted(`선택 완료: ${ids.join(', ')}`);
        }}
      />
      {submitted && <p className='typo-c1 text-gray6'>{submitted}</p>}
    </div>
  );
}

export const SelectionCard: Story = {
  render: () => <SelectionCardDemo />,
};

export const SelectedExperiencesAccordion: Story = {
  render: () => (
    <div className='flex w-[360px] flex-col gap-[24px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentSelectedExperiencesAccordion
        defaultOpen
        items={[
          {
            id: '1',
            label: '디자인 토큰 구조 개편 및 문서화',
            selected: true,
          },
          { id: '2', label: '컴포넌트 접근성 감사 및 개선', selected: true },
          { id: '3', label: '온보딩 가이드 제작', selected: false },
        ]}
      />
      <AgentSelectedExperiencesAccordion
        defaultOpen
        timedOut
        items={[
          {
            id: '1',
            label: '디자인 토큰 구조 개편 및 문서화',
            selected: true,
          },
          { id: '2', label: '컴포넌트 접근성 감사 및 개선', selected: true },
        ]}
      />
    </div>
  ),
};

export const PromptCardsAndErrorState: Story = {
  render: () => (
    <div className='grid w-[360px] gap-[24px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <AgentPromptCards onSelectPrompt={() => {}} />
      <div className='border-gray3 border-t pt-[16px]'>
        <AgentErrorState
          onRetry={async () => {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }}
        />
      </div>
    </div>
  ),
};

function ComposerMultiFileDemo() {
  const [input, setInput] = useState('');
  const [files, setFiles] = useState<AgentComposerFile[]>([
    {
      id: 'f-1',
      name: '포트폴리오_초안.pdf',
      size: 1468006,
      status: 'default',
    },
    {
      id: 'f-2',
      name: '회의록_요약.md',
      size: 18432,
      status: 'uploading',
    },
    {
      id: 'f-3',
      name: '실패한_첨부.docx',
      status: 'error',
      onRetry: async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        setFiles((prev) =>
          prev.map((item) =>
            item.id === 'f-3'
              ? { ...item, status: 'default', size: 512000 }
              : item,
          ),
        );
      },
    },
  ]);

  return (
    <div className='w-[360px] rounded-[12px] bg-[#f7f7f8] p-[20px]'>
      <AgentComposer
        input={input}
        onInputChange={setInput}
        attachments={files}
        onAddFiles={(added) =>
          setFiles((prev) => [
            ...prev,
            ...added.map((file, idx) => ({
              id: `${file.name}-${Date.now()}-${idx}`,
              file,
              name: file.name,
              size: file.size,
              status: 'default' as const,
            })),
          ])
        }
        onRemoveFile={(id) =>
          setFiles((prev) => prev.filter((item) => item.id !== id))
        }
        onSend={() => setInput('')}
        canSend={Boolean(input.trim() || files.length > 0)}
      />
    </div>
  );
}

export const ComposerMultiFile: Story = {
  render: () => <ComposerMultiFileDemo />,
};
