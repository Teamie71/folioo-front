import { customInstance } from '@/lib/axios';
import {
  getAgentFileType,
  type PendingAgentUpload,
  type ReadyAgentAttachment,
} from '../model/agentAttachments';
import { agentHttpError, normalizeAgentError } from './experienceAgentError';

type AttachmentResponse<T> = {
  isSuccess: boolean;
  result?: T;
  error?: unknown;
};

type UploadGrant = {
  attachment_id: string;
  upload_url: string;
  method: 'PUT';
  headers: Record<string, string>;
  upload_url_expires_at: string;
  complete_deadline: string;
};

type CompletedAttachment = {
  attachment_id: string;
  filename: string;
  size_bytes: number;
  status: 'PENDING' | 'READY' | 'DELETE_PENDING' | 'DELETED';
};

export class AgentAttachmentUploadError extends Error {
  constructor(
    message: string,
    readonly pending?: PendingAgentUpload,
  ) {
    super(message);
    this.name = 'AgentAttachmentUploadError';
  }
}

function resultOf<T>(response: AttachmentResponse<T>) {
  if (!response.isSuccess || !response.result)
    throw agentHttpError(200, response);
  return response.result;
}

function isExpired(deadline: string) {
  return Date.parse(deadline) <= Date.now();
}

async function completeAgentUpload(
  pending: PendingAgentUpload,
  signal: AbortSignal,
): Promise<ReadyAgentAttachment> {
  if (isExpired(pending.completeDeadline)) {
    throw new AgentAttachmentUploadError(
      '업로드 완료 확인 시간이 지났어요. 파일을 다시 올려 주세요.',
    );
  }
  try {
    const result = resultOf(
      await customInstance<AttachmentResponse<CompletedAttachment>>({
        url: `/attachments/${encodeURIComponent(pending.attachmentId)}/complete`,
        method: 'POST',
        signal,
      }),
    );
    signal.throwIfAborted();
    if (
      result.attachment_id !== pending.attachmentId ||
      result.status !== 'READY'
    ) {
      throw new AgentAttachmentUploadError(
        '파일의 업로드가 완료되지 않았어요.',
      );
    }
    return {
      attachmentId: result.attachment_id,
      name: result.filename,
      size: result.size_bytes,
    };
  } catch (cause) {
    signal.throwIfAborted();
    if (cause instanceof AgentAttachmentUploadError) throw cause;
    const error = normalizeAgentError(cause);
    if (error.source === 'connection') {
      throw new AgentAttachmentUploadError(
        '업로드 결과를 확인하지 못했어요. 완료 확인을 다시 시도해 주세요.',
        pending,
      );
    }
    throw new AgentAttachmentUploadError(
      error.message,
      (error.info.status ?? 0) >= 500 ? pending : undefined,
    );
  }
}

export async function uploadAgentAttachment(
  file: File,
  signal: AbortSignal,
  pending?: PendingAgentUpload,
) {
  signal.throwIfAborted();
  if (pending && !isExpired(pending.completeDeadline))
    return completeAgentUpload(pending, signal);

  const contentType = getAgentFileType(file.name);
  if (!contentType)
    throw new AgentAttachmentUploadError('첨부할 수 없는 파일 형식이에요.');
  let grant: UploadGrant;
  try {
    grant = resultOf(
      await customInstance<AttachmentResponse<UploadGrant>>({
        url: '/attachments',
        method: 'POST',
        data: {
          filename: file.name,
          content_type: contentType,
          size_bytes: file.size,
        },
        signal,
      }),
    );
  } catch (cause) {
    signal.throwIfAborted();
    throw new AgentAttachmentUploadError(normalizeAgentError(cause).message);
  }
  signal.throwIfAborted();
  if (
    grant.method !== 'PUT' ||
    !grant.upload_url ||
    !grant.attachment_id ||
    !grant.headers
  ) {
    throw new AgentAttachmentUploadError(
      '유효한 업로드 정보를 받지 못했어요. 다시 시도해 주세요.',
    );
  }
  if (isExpired(grant.upload_url_expires_at)) {
    throw new AgentAttachmentUploadError(
      '업로드 주소가 만료됐어요. 파일을 다시 올려 주세요.',
    );
  }

  const uploadResponse = await fetch(grant.upload_url, {
    method: grant.method,
    headers: grant.headers,
    body: file,
    credentials: 'omit',
    signal,
  }).catch(() => {
    // 응답을 받지 못해도 GCS에 저장됐을 수 있다. 중지된 업로드만 완료 확인을 건너뛴다.
    signal.throwIfAborted();
    return undefined;
  });
  signal.throwIfAborted();
  if (uploadResponse && !uploadResponse.ok && uploadResponse.status !== 412) {
    throw new AgentAttachmentUploadError(
      isExpired(grant.upload_url_expires_at)
        ? '업로드 주소가 만료됐어요. 파일을 다시 올려 주세요.'
        : '파일을 업로드하지 못했어요. 다시 시도해 주세요.',
    );
  }

  return completeAgentUpload(
    {
      attachmentId: grant.attachment_id,
      completeDeadline: grant.complete_deadline,
    },
    signal,
  );
}
