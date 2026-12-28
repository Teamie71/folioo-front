import type { MessageItem } from '@/api/ai/models';
import type { AgentChatMessage } from '../components/ExperienceAgentConversation';
import type {
  AgentMessageAttachment,
  ReadyAgentAttachment,
} from './agentAttachments';

export type AgentHistoryItem = Omit<MessageItem, 'attachments'> & {
  attachments?: (NonNullable<MessageItem['attachments']>[number] & {
    attachment_id?: string | null;
    size_bytes?: number | null;
    failed?: boolean;
  })[];
};

export type LiveAgentTurn = {
  text?: string;
  answers: readonly string[];
  attachments?: readonly ReadyAgentAttachment[];
  failedAttachmentIds?: readonly string[];
};
export type LiveAgentTurns = Record<string, LiveAgentTurn>;

function attachmentsForTurn(
  item?: AgentHistoryItem,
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
    size: file.size_bytes ?? undefined,
    attachmentId: file.attachment_id ?? undefined,
    failed:
      file.failed ||
      (file.attachment_id ? failed.has(file.attachment_id) : false),
  }));
}

function messagesForTurn(
  requestId: string,
  item?: AgentHistoryItem,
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

export function mergeAgentMessages(
  items: readonly AgentHistoryItem[],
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

export function keepUnconfirmedAgentTurns(
  items: readonly AgentHistoryItem[],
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
