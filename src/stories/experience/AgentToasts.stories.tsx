import { useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import {
  formatAgentFloatingNoticeMessage,
  type AgentFloatingNoticeKind,
} from '@/features/experience/list/components/AgentCompletionToastHost';
import { AgentValidationToast } from '@/features/experience/list/components/AgentValidationToast';
import {
  AGENT_FILE_ERRORS,
  AGENT_TOAST_DURATION_MS,
  AgentActionButton,
  AgentComposer,
  AgentToast,
  formatAgentActionErrorMessage,
} from '@/features/experience/list/components/agent';

const meta = {
  title: 'Experience/Agent/Toasts',
  parameters: {
    layout: 'padded',
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllStaticVariants: Story = {
  render: () => (
    <div className='flex flex-col items-start gap-[16px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <p className='typo-c1-sb text-gray7'>Floating 토스트 (우하단 · 2초)</p>
      <AgentToast
        appearance='floating'
        placement='inline'
        showIcon
        message='AI 에이전트가 작업 중인 활동은 편집할 수 없어요.'
      />
      <AgentToast
        appearance='floating'
        placement='inline'
        message={formatAgentFloatingNoticeMessage('success', '디자인 시스템')}
        action={{ label: '확인하기', onClick: () => {} }}
      />
      <AgentToast
        appearance='floating'
        placement='inline'
        message={formatAgentFloatingNoticeMessage('error', '디자인 시스템')}
        action={{ label: '확인하기', onClick: () => {} }}
      />
      <AgentToast
        appearance='floating'
        placement='inline'
        message={formatAgentFloatingNoticeMessage(
          'selectionWaiting',
          '디자인 시스템',
        )}
        action={{ label: '확인하기', onClick: () => {} }}
      />

      <p className='typo-c1-sb text-gray7 mt-[8px]'>
        Agent 토스트 (입력창 상단 360px · 보더리스 · 2초)
      </p>
      <AgentToast
        appearance='agent'
        placement='inline'
        showIcon
        message={AGENT_FILE_ERRORS.invalid_type}
      />
      <AgentToast
        appearance='agent'
        placement='inline'
        showIcon
        message={AGENT_FILE_ERRORS.too_many}
      />
      <AgentToast
        appearance='agent'
        placement='inline'
        showIcon
        message={AGENT_FILE_ERRORS.too_large}
      />
      <AgentToast
        appearance='agent'
        placement='inline'
        showIcon
        message={formatAgentActionErrorMessage('{작업}')}
      />
    </div>
  ),
};

function InteractiveAnchorValidationDemo() {
  const composerRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState('');
  const [wide, setWide] = useState(false);
  const [notice, setNotice] = useState<{ id: number; message: string } | null>(
    null,
  );

  const show = (message: string) =>
    setNotice((prev) => ({ id: (prev?.id ?? 0) + 1, message }));

  return (
    <div
      className={`flex flex-col gap-[16px] rounded-[12px] bg-[#f7f7f8] p-[20px] transition-[width] ${wide ? 'w-[560px]' : 'w-[400px]'}`}
    >
      <div className='flex flex-wrap gap-[8px]'>
        <AgentActionButton onClick={() => show(AGENT_FILE_ERRORS.invalid_type)}>
          파일 형식 오류 (2초)
        </AgentActionButton>
        <AgentActionButton onClick={() => show(AGENT_FILE_ERRORS.too_many)}>
          최대 5개 초과 (2초)
        </AgentActionButton>
        <AgentActionButton onClick={() => show(AGENT_FILE_ERRORS.too_large)}>
          100MB 초과 (2초)
        </AgentActionButton>
        <AgentActionButton
          onClick={() => show(formatAgentActionErrorMessage('{작업}'))}
        >
          작업 중 오류 (2줄 · 2초)
        </AgentActionButton>
        <AgentActionButton onClick={() => setWide((prev) => !prev)}>
          채팅창 폭 전환 ({wide ? '520px' : '360px'})
        </AgentActionButton>
      </div>

      <div className='pt-[96px]'>
        <AgentComposer
          composerRef={composerRef}
          input={input}
          onInputChange={setInput}
          attachments={[]}
          onAddFiles={() => {}}
          onRemoveFile={() => {}}
          onValidationError={show}
          onSend={() => setInput('')}
          canSend={Boolean(input.trim())}
        />
      </div>

      {notice && (
        <AgentValidationToast
          key={notice.id}
          message={notice.message}
          anchor={composerRef}
          onDismiss={() => setNotice(null)}
        />
      )}
    </div>
  );
}

export const InteractiveValidationToast: Story = {
  render: () => <InteractiveAnchorValidationDemo />,
};

function InteractiveFloatingToastDemo() {
  const [toast, setToast] = useState<{
    id: number;
    kind: AgentFloatingNoticeKind;
  } | null>(null);
  const [lastClicked, setLastClicked] = useState<string>('없음');

  const trigger = (kind: AgentFloatingNoticeKind) =>
    setToast((prev) => ({ id: (prev?.id ?? 0) + 1, kind }));

  return (
    <div className='flex flex-col gap-[12px] rounded-[12px] bg-[#f7f7f8] p-[24px]'>
      <div className='flex flex-wrap gap-[8px]'>
        <AgentActionButton onClick={() => trigger('success')}>
          작업 완료 (우하단 · 2초)
        </AgentActionButton>
        <AgentActionButton onClick={() => trigger('error')}>
          작업 실패 (우하단 · 2초)
        </AgentActionButton>
        <AgentActionButton onClick={() => trigger('selectionWaiting')}>
          경험 선택 대기 (우하단 · 2초)
        </AgentActionButton>
      </div>
      <p className='typo-c1 text-gray6'>마지막 확인하기 클릭: {lastClicked}</p>

      {toast && (
        <AgentToast
          key={toast.id}
          appearance='floating'
          placement='bottomRight'
          duration={AGENT_TOAST_DURATION_MS}
          message={formatAgentFloatingNoticeMessage(
            toast.kind,
            '디자인 시스템',
          )}
          action={{
            label: '확인하기',
            onClick: () => {
              setLastClicked(toast.kind);
              setToast(null);
            },
          }}
          onDismiss={() => setToast(null)}
        />
      )}
    </div>
  );
}

export const InteractiveFloatingToast: Story = {
  render: () => <InteractiveFloatingToastDemo />,
};
