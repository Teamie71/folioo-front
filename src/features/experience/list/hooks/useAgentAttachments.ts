'use client';

import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/store/useAuthStore';
import {
  AgentAttachmentUploadError,
  uploadAgentAttachment,
} from '../api/experienceAgentAttachments';
import {
  AGENT_MAX_ATTACHMENTS,
  splitAgentFiles,
  type AgentAttachmentDraft,
  type AgentMessageAttachment,
  type PendingAgentUpload,
} from '../model/agentAttachments';

type Drafts = {
  sessionVersion: number;
  byActivity: Record<string, AgentAttachmentDraft[]>;
};

export function useAgentAttachments(activityId: string | undefined) {
  const sessionVersion = useAuthStore((state) => state.sessionVersion);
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

  async function upload(key: string, file: File, pending?: PendingAgentUpload) {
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
                message: error?.message ?? '파일을 업로드하지 못했어요.',
                pending: error?.pending,
              }
            : item,
        ),
      );
    } finally {
      if (uploads.current.get(key) === controller) uploads.current.delete(key);
    }
  }

  function addFiles(files: readonly File[]) {
    if (!activityId || !useAuthStore.getState().accessToken)
      return '로그인 후 파일을 첨부해 주세요.';
    const { valid, notice } = splitAgentFiles(files, currentFiles().length);
    const entries = valid.map((file) => ({
      key: crypto.randomUUID(),
      name: file.name,
      size: file.size,
      file,
      status: 'uploading' as const,
    }));
    if (entries.length) update((items) => [...items, ...entries]);
    for (const entry of entries) void upload(entry.key, entry.file);
    return notice;
  }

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
    void upload(key, item.file, item.pending);
  }

  function remove(key: string) {
    uploads.current.get(key)?.abort();
    uploads.current.delete(key);
    update((items) => items.filter((item) => item.key !== key));
  }

  function reattach(file: AgentMessageAttachment) {
    if (!activityId || !useAuthStore.getState().accessToken)
      return '로그인 후 파일을 첨부해 주세요.';
    const { attachmentId, name, size } = file;
    if (!attachmentId) return '원본 파일을 다시 선택해 주세요.';
    const current = currentFiles();
    if (
      current.some(
        (item) =>
          item.status === 'ready' &&
          item.attachment.attachmentId === attachmentId,
      )
    ) {
      return '이미 첨부된 파일이에요.';
    }
    if (current.length >= AGENT_MAX_ATTACHMENTS)
      return '한 번에 최대 5개까지 첨부할 수 있어요.';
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

  function forgetSent(attachmentIds: readonly string[]) {
    if (!attachmentIds.length) return;
    const sent = new Set(attachmentIds);
    update((items) =>
      items.filter(
        (item) =>
          item.status !== 'ready' || !sent.has(item.attachment.attachmentId),
      ),
    );
  }

  const files =
    activityId && drafts.sessionVersion === sessionVersion
      ? (drafts.byActivity[activityId] ?? [])
      : [];
  return { files, addFiles, retry, remove, reattach, forgetSent };
}

export type AgentAttachmentControls = ReturnType<typeof useAgentAttachments>;
