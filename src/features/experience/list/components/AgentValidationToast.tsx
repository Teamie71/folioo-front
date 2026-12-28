'use client';

import type { RefObject } from 'react';
import { AGENT_TOAST_DURATION_MS, AgentToast } from './agent/AgentToast';

/** Portal로 패널의 overflow에 잘리지 않으며 입력창 우측/상단을 따라간다. (v.3A Agent Toast · 2초) */
export function AgentValidationToast({
  message,
  anchor,
  onDismiss,
}: {
  message: string;
  anchor: RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
}) {
  return (
    <AgentToast
      appearance='agent'
      placement='anchor'
      showIcon
      message={message}
      anchor={anchor}
      duration={AGENT_TOAST_DURATION_MS}
      onDismiss={onDismiss}
    />
  );
}
