import type {
  MessageItem,
  RequestStateResponse,
  SelectionResult,
} from '@/api/ai/models';
import type { AgentChatMessage } from '../components/ExperienceAgentConversation';
import type {
  AgentMessageAttachment,
  ReadyAgentAttachment,
} from './agentAttachments';

export type LiveAgentTurn = {
  text?: string;
  answers: readonly string[];
  selectionResult?: SelectionResult;
  attachments?: readonly ReadyAgentAttachment[];
  failedAttachmentIds?: readonly string[];
};
export type LiveAgentTurns = Record<string, LiveAgentTurn>;

function attachmentsForTurn(
  item?: MessageItem,
  live?: LiveAgentTurn,
): AgentMessageAttachment[] {
  const stored = item?.attachments ?? [];
  const failed = new Set(live?.failedAttachmentIds);
  if (live?.attachments?.length) {
    const failedInHistory = new Set(
      stored.filter((file) => file.failed).map((file) => file.attachment_id),
    );
    return live.attachments.map((file) => ({
      ...file,
      failed:
        failed.has(file.attachmentId) || failedInHistory.has(file.attachmentId),
    }));
  }
  return stored.map((file) => ({
    name: file.filename,
    size:
      'size_bytes' in file && typeof file.size_bytes === 'number'
        ? file.size_bytes
        : undefined,
    attachmentId: file.attachment_id ?? undefined,
    failed:
      file.failed ||
      (file.attachment_id ? failed.has(file.attachment_id) : false),
  }));
}

export function getRetryAttachmentIds(
  requestId: string,
  items: readonly MessageItem[],
  turns: LiveAgentTurns,
) {
  const item = items.find((entry) => entry.request_id === requestId);
  return attachmentsForTurn(item, turns[requestId]).flatMap((file) =>
    file.attachmentId ? [file.attachmentId] : [],
  );
}

function messagesForTurn(
  requestId: string,
  item?: MessageItem,
  live?: LiveAgentTurn,
) {
  const messages: AgentChatMessage[] = [];
  const text = item?.user_message || live?.text;
  const attachments = attachmentsForTurn(item, live);
  if (text || attachments.length) {
    messages.push({
      id: `${requestId}:user`,
      role: 'user',
      content: text ?? '',
      source: item?.channel === 'KAKAO' ? 'kakao' : undefined,
      selectionResult: live?.selectionResult ?? item?.selection ?? undefined,
      ...(attachments.length && { attachments }),
    });
  }

  if (item?.status !== 'failed') {
    const saved = item?.ai_responses ?? [];
    const answers = [...saved, ...(live?.answers.slice(saved.length) ?? [])];
    for (const [index, content] of answers.entries()) {
      messages.push({
        id: `${requestId}:assistant:${index}`,
        role: 'assistant',
        content,
      });
    }
  }
  return messages;
}

/** 이번 복원에서 받은 마지막 메시지에 요청의 최종 결과가 이미 포함돼 있는지 확인한다. */
export function hasFinalAgentMessage(
  message: MessageItem | undefined,
  request: RequestStateResponse,
) {
  return (
    message?.request_id === request.request_id &&
    request.status !== 'running' &&
    message.status === request.status &&
    Boolean(message.ai_responses?.length) &&
    (!request.selection_result ||
      message.selection?.selection_id === request.selection_result.selection_id)
  );
}

export function mergeAgentMessages(
  items: readonly MessageItem[],
  turns: LiveAgentTurns,
) {
  const history = new Map(items.map((item) => [item.request_id, item]));
  const messages = [...history].flatMap(([id, item]) =>
    messagesForTurn(id, item, turns[id]),
  );
  for (const [id, turn] of Object.entries(turns)) {
    if (!history.has(id))
      messages.push(...messagesForTurn(id, undefined, turn));
  }
  return messages;
}

// 안내만 받은 경우에도 BE가 허용한 원래 저장 턴의 마지막 답변에만 버튼을 붙인다.
export function findRevertibleAnswer(
  messages: readonly AgentChatMessage[],
  requestId: string | null | undefined,
) {
  if (!requestId || messages.at(-1)?.role !== 'assistant') return;
  return messages.findLast(
    (message) =>
      message.role === 'assistant' &&
      message.id.startsWith(`${requestId}:assistant:`),
  );
}

export function keepUnconfirmedAgentTurns(
  items: readonly MessageItem[],
  turns: LiveAgentTurns,
) {
  const history = new Map(items.map((item) => [item.request_id, item]));
  return Object.fromEntries(
    Object.entries(turns).filter(([id, turn]) => {
      const saved = history.get(id);
      const savedAttachments = new Map(
        saved?.attachments?.map((file) => [file.attachment_id, file]),
      );
      return (
        !saved ||
        (Boolean(turn.text) && !saved.user_message) ||
        (turn.selectionResult !== undefined &&
          saved.selection?.selection_id !==
            turn.selectionResult.selection_id) ||
        turn.attachments?.some(
          (file) => !savedAttachments.has(file.attachmentId),
        ) ||
        turn.failedAttachmentIds?.some(
          (fileId) => !savedAttachments.get(fileId)?.failed,
        ) ||
        (saved.status !== 'failed' &&
          (saved.ai_responses?.length ?? 0) < turn.answers.length)
      );
    }),
  );
}
