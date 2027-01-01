import {
  attachmentControllerCompleteUpload,
  attachmentControllerIssueUpload,
} from '@/api/endpoints/attachment/attachment';
import type { AttachmentUploadResDTO } from '@/api/models';
import {
  getAgentFileType,
  type PendingAgentUpload,
  type ReadyAgentAttachment,
} from '../model/agentAttachments';
import {
  agentHttpError,
  normalizeAgentError,
  type ExperienceAgentError,
} from './experienceAgentError';

export class AgentAttachmentUploadError extends Error {
  readonly serverMessage?: string;

  constructor(
    cause: string | ExperienceAgentError,
    readonly pending?: PendingAgentUpload,
  ) {
    super(typeof cause === 'string' ? cause : cause.message);
    this.serverMessage =
      typeof cause === 'string' ? undefined : cause.info.serverMessage;
    this.name = 'AgentAttachmentUploadError';
  }
}

// Swagger의 헤더 값은 unknown이므로 GCS에 보낼 수 있는 문자열만 허용한다.
function isUploadHeaders(
  headers: AttachmentUploadResDTO['headers'],
): headers is Record<string, string> {
  return (
    headers !== null &&
    typeof headers === 'object' &&
    !Array.isArray(headers) &&
    Object.entries(headers).every(
      ([name, value]) =>
        typeof value === 'string' && !/^(authorization|cookie)$/i.test(name),
    )
  );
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
    const response = await attachmentControllerCompleteUpload(
      encodeURIComponent(pending.attachmentId),
      undefined,
      signal,
    );
    signal.throwIfAborted();
    if (!response.isSuccess || !response.result)
      throw agentHttpError(200, response);
    const { result } = response;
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
      error,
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
  let grant: AttachmentUploadResDTO;
  try {
    const response = await attachmentControllerIssueUpload(
      {
        filename: file.name,
        content_type: contentType,
        size_bytes: file.size,
      },
      undefined,
      signal,
    );
    if (!response.isSuccess || !response.result)
      throw agentHttpError(200, response);
    grant = response.result;
  } catch (cause) {
    signal.throwIfAborted();
    throw new AgentAttachmentUploadError(normalizeAgentError(cause));
  }
  signal.throwIfAborted();
  if (
    grant.method !== 'PUT' ||
    !grant.upload_url ||
    !grant.attachment_id ||
    !isUploadHeaders(grant.headers)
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
