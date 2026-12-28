const FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
};

export const AGENT_FILE_ACCEPT = Object.keys(FILE_TYPES)
  .map((type) => `.${type}`)
  .join(',');
export const AGENT_MAX_ATTACHMENTS = 5;
export const AGENT_MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

export type AgentMessageAttachment = {
  name: string;
  size?: number;
  attachmentId?: string;
  failed?: boolean;
};

export type ReadyAgentAttachment = {
  attachmentId: string;
  name: string;
  size?: number;
};

export type PendingAgentUpload = {
  attachmentId: string;
  completeDeadline: string;
};

export type AgentAttachmentDraft = {
  key: string;
  name: string;
  size?: number;
} & (
  | { status: 'uploading'; file: File }
  | { status: 'ready'; attachment: ReadyAgentAttachment }
  | {
      status: 'error';
      file: File;
      message: string;
      pending?: PendingAgentUpload;
    }
);

export function getAgentFileType(name: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension && Object.hasOwn(FILE_TYPES, extension)
    ? FILE_TYPES[extension]
    : undefined;
}

export function splitAgentFiles(files: readonly File[], occupied: number) {
  const valid: File[] = [];
  const issues = new Set<string>();
  for (const file of files) {
    if (!getAgentFileType(file.name)) {
      issues.add(
        'PDF, PNG, JPG/JPEG, DOCX, PPTX, TXT, MD 파일을 첨부할 수 있어요.',
      );
    } else if (file.size === 0) {
      issues.add('내용이 없는 파일은 첨부할 수 없어요.');
    } else if (file.size > AGENT_MAX_ATTACHMENT_BYTES) {
      issues.add('파일당 최대 용량은 100MB예요.');
    } else if (occupied + valid.length >= AGENT_MAX_ATTACHMENTS) {
      issues.add('한 번에 최대 5개까지 첨부할 수 있어요.');
    } else {
      valid.push(file);
    }
  }
  return { valid, notice: [...issues].join(' ') };
}

export function readyAgentAttachments(files: readonly AgentAttachmentDraft[]) {
  return files.flatMap((file) =>
    file.status === 'ready' ? [file.attachment] : [],
  );
}

export function formatAgentAttachmentSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${Number((bytes / (1024 * 1024)).toFixed(1))}MB`
    : `${Math.max(1, Math.ceil(bytes / 1024))}KB`;
}
