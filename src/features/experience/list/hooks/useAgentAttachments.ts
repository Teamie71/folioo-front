'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/useAuthStore';
import {
  agentDraftKey,
  saveGuestAgentDraft,
  type ReturningAgentDraft,
} from '../api/guestAgentDraft';
import {
  AgentAttachmentUploadError,
  uploadAgentAttachment,
} from '../api/experienceAgentAttachments';
import {
  readyAgentAttachments,
  splitAgentFiles,
  type ReadyAgentAttachment,
  type AgentAttachmentDraft,
  type AgentMessageAttachment,
  type PendingAgentUpload,
} from '../model/agentAttachments';
import {
  AGENT_MAX_FILES,
  AGENT_FILE_ERRORS,
} from '../components/agent/agentFileUtils';
import type { AgentComposerFile } from '../components/agent/AgentComposer';
import { formatAgentActionErrorMessage } from '../components/agent/AgentToast';

const UPLOAD_ERROR = formatAgentActionErrorMessage('업로드');

type Drafts = {
  sessionVersion: number;
  byActivity: Record<string, AgentAttachmentDraft[]>;
};

export function useAgentAttachments(
  activityId: string | undefined,
  onInputChange: (text: string) => void,
) {
  const client = useQueryClient();
  const sessionVersion = useAuthStore((state) => state.sessionVersion);
  const { data: returning } = useQuery<ReturningAgentDraft | null>({
    queryKey: agentDraftKey(sessionVersion, activityId),
    queryFn: skipToken,
  });
  const [restoreError, setRestoreError] = useState<{
    id: string;
    session: number;
  }>();
  const [drafts, setDrafts] = useState<Drafts>(() => ({
    sessionVersion,
    byActivity: {},
  }));
  const draftRef = useRef(drafts);
  const uploads = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const active = uploads.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, [sessionVersion]);

  function currentFiles() {
    return activityId && draftRef.current.sessionVersion === sessionVersion
      ? (draftRef.current.byActivity[activityId] ?? [])
      : [];
  }

  function update(
    change: (items: AgentAttachmentDraft[]) => AgentAttachmentDraft[],
  ) {
    if (
      !activityId ||
      useAuthStore.getState().sessionVersion !== sessionVersion
    )
      return;
    const next = {
      sessionVersion,
      byActivity: {
        ...(draftRef.current.sessionVersion === sessionVersion
          ? draftRef.current.byActivity
          : {}),
        [activityId]: change(currentFiles()),
      },
    };
    draftRef.current = next;
    setDrafts(next);
  }

  async function upload(
    {
      key,
      file,
      pending,
    }: { key: string; file: File; pending?: PendingAgentUpload },
    onUploadError?: () => void,
  ) {
    if (uploads.current.has(key)) return;
    const controller = new AbortController();
    uploads.current.set(key, controller);
    try {
      const attachment = await uploadAgentAttachment(
        file,
        controller.signal,
        pending,
      );
      if (controller.signal.aborted) return;
      update((items) =>
        items.map((item) =>
          item.key === key
            ? {
                key,
                status: 'ready',
                name: attachment.name,
                size: attachment.size,
                attachment,
              }
            : item,
        ),
      );
    } catch (cause) {
      if (controller.signal.aborted) return;
      const error =
        cause instanceof AgentAttachmentUploadError ? cause : undefined;
      update((items) =>
        items.map((item) =>
          item.key === key
            ? {
                key,
                status: 'error',
                name: file.name,
                size: file.size,
                file,
                message: error?.serverMessage,
                pending: error?.pending,
              }
            : item,
        ),
      );
      if (useAuthStore.getState().sessionVersion === sessionVersion)
        onUploadError?.();
    } finally {
      if (uploads.current.get(key) === controller) uploads.current.delete(key);
    }
  }

  function addFiles(files: readonly File[], onUploadError?: () => void) {
    const auth = useAuthStore.getState();
    if (
      !activityId ||
      auth.sessionExpired ||
      auth.sessionVersion !== sessionVersion
    )
      return UPLOAD_ERROR;
    const { valid, notice, hasEmptyFile } = splitAgentFiles(
      files,
      currentFiles().length,
    );
    const entries = valid.map((file) => ({
      key: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      file,
      status: auth.accessToken ? ('uploading' as const) : ('local' as const),
    }));
    if (entries.length) update((items) => [...items, ...entries]);
    if (auth.accessToken)
      for (const entry of entries) void upload(entry, onUploadError);
    return notice || (hasEmptyFile ? UPLOAD_ERROR : '');
  }

  // 로그인 후 새 활동에 초안만 복원한다. 실제 전송은 사용자가 다시 요청한다.
  const restoreDraft = useEffectEvent(() => {
    if (!activityId || !returning || !useAuthStore.getState().accessToken)
      return;
    const key = agentDraftKey(sessionVersion, activityId);
    if (client.getQueryData(key) !== returning) return;
    client.setQueryData(key, null);
    onInputChange(returning.text);
    const report = () =>
      setRestoreError({ id: activityId, session: sessionVersion });
    if (!returning.files || addFiles(returning.files, report)) report();
  });
  useEffect(() => {
    if (!returning) return;
    const timer = window.setTimeout(restoreDraft, 0);
    return () => window.clearTimeout(timer);
  }, [returning]);

  function retry(key: string) {
    const item = currentFiles().find((entry) => entry.key === key);
    if (item?.status !== 'error' || uploads.current.has(key)) return;
    update((items) =>
      items.map((entry) =>
        entry.key === key
          ? {
              key,
              name: item.name,
              size: item.size,
              file: item.file,
              status: 'uploading',
            }
          : entry,
      ),
    );
    void upload(item);
  }

  function remove(key: string) {
    uploads.current.get(key)?.abort();
    uploads.current.delete(key);
    update((items) => items.filter((item) => item.key !== key));
  }

  function reattach(file: AgentMessageAttachment) {
    if (!activityId || !useAuthStore.getState().accessToken)
      return UPLOAD_ERROR;
    const { attachmentId, name, size } = file;
    if (!attachmentId) return UPLOAD_ERROR;
    const current = currentFiles();
    if (
      current.some(
        (item) =>
          item.status === 'ready' &&
          item.attachment.attachmentId === attachmentId,
      )
    ) {
      return UPLOAD_ERROR;
    }
    if (current.length >= AGENT_MAX_FILES) return AGENT_FILE_ERRORS.too_many;
    update((items) => [
      ...items,
      {
        key: crypto.randomUUID(),
        name,
        size,
        status: 'ready',
        attachment: { attachmentId, name, size },
      },
    ]);
    return '';
  }

  const files =
    activityId && drafts.sessionVersion === sessionVersion
      ? (drafts.byActivity[activityId] ?? [])
      : [];

  function onAttachmentsChange(
    next: AgentComposerFile[],
    onUploadError?: () => void,
  ) {
    // 전송을 기다리는 사이 새로 추가한 파일은 지우지 않는다.
    for (const item of files) {
      if (!next.some((file) => file.id === item.key)) remove(item.key);
    }
    const added = next.flatMap(({ id, file }) =>
      file && !files.some((item) => item.key === id) ? [file] : [],
    );
    if (added.length) return addFiles(added, onUploadError);
  }

  function composerProps(
    send: (
      text: string,
      attachments: readonly ReadyAgentAttachment[],
      onAccepted: () => void,
    ) => Promise<void>,
  ) {
    const attachments: AgentComposerFile[] = files.map((item) => ({
      id: item.key,
      name: item.name,
      size: item.size,
      status:
        item.status === 'ready' || item.status === 'local'
          ? 'default'
          : item.status,
      ...(item.status === 'error' && {
        statusText: item.message,
        onRetry: () => retry(item.key),
      }),
    }));
    return {
      attachments,
      onAttachmentsChange,
      onReattach: reattach,
      onSendFiles: (
        text: string,
        selected: readonly AgentComposerFile[],
        onAccepted: () => void,
      ) => {
        const selectedIds = new Set(selected.map((file) => file.id));
        const chosen = files.filter((file) => selectedIds.has(file.key));
        const auth = useAuthStore.getState();
        if (
          !activityId ||
          auth.sessionVersion !== sessionVersion ||
          auth.sessionExpired
        )
          return Promise.reject(
            new DOMException('Session changed', 'AbortError'),
          );
        if (!auth.accessToken)
          return saveGuestAgentDraft(
            activityId,
            text,
            chosen.flatMap((item) =>
              item.status === 'local' ? [item.file] : [],
            ),
          );
        const ready = readyAgentAttachments(chosen);
        return send(text, ready, onAccepted);
      },
    };
  }
  const actionError =
    restoreError?.id === activityId && restoreError?.session === sessionVersion
      ? { action: '업로드', onDismiss: () => setRestoreError(undefined) }
      : undefined;
  return { composerProps, actionError };
}

export type AgentAttachmentControls = ReturnType<typeof useAgentAttachments>;
