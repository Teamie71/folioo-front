import type { MessageItem, SelectionResult } from '@/api/ai/models';
import type { AgentChatMessage } from '../components/ExperienceAgentConversation';

export type LiveAgentTurn = {
  text?: string;
  answers: readonly string[];
  selectionResult?: SelectionResult;
};
export type LiveAgentTurns = Record<string, LiveAgentTurn>;

function messagesForTurn(
  requestId: string,
  item?: MessageItem,
  live?: LiveAgentTurn,
) {
  const messages: AgentChatMessage[] = [];
  const text = item?.user_message || live?.text;
  const attachment = item?.attachments?.[0];
  if (text || attachment) {
    messages.push({
      id: `${requestId}:user`,
      role: 'user',
      content: text ?? '',
      source: item?.channel === 'KAKAO' ? 'kakao' : undefined,
      attachment: attachment ? { name: attachment.filename } : undefined,
      selectionResult: live?.selectionResult ?? item?.selection ?? undefined,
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

export function keepUnconfirmedAgentTurns(
  items: readonly MessageItem[],
  turns: LiveAgentTurns,
) {
  const history = new Map(items.map((item) => [item.request_id, item]));
  return Object.fromEntries(
    Object.entries(turns).filter(([id, turn]) => {
      const saved = history.get(id);
      return (
        !saved ||
        (Boolean(turn.text) && !saved.user_message) ||
        (turn.selectionResult !== undefined &&
          saved.selection?.selection_id !==
            turn.selectionResult.selection_id) ||
        (saved.status !== 'failed' &&
          (saved.ai_responses?.length ?? 0) < turn.answers.length)
      );
    }),
  );
}
