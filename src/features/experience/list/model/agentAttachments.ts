import {
  AGENT_FILE_ERRORS,
  partitionAgentFiles,
  type AGENT_ACCEPTED_EXTENSIONS,
} from '../components/agent/agentFileUtils';

type Extension = (typeof AGENT_ACCEPTED_EXTENSIONS)[number];
const FILE_TYPES: Record<Extension, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx':
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
};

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
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  return extension && Object.hasOwn(FILE_TYPES, extension)
    ? FILE_TYPES[extension as Extension]
    : undefined;
}

export function splitAgentFiles(files: readonly File[], occupied: number) {
  const nonempty = files.filter((file) => file.size > 0);
  const { accepted, errors } = partitionAgentFiles(nonempty, occupied);
  const notices = errors.map((error) => AGENT_FILE_ERRORS[error]);
  if (nonempty.length < files.length)
    notices.push('내용이 없는 파일은 첨부할 수 없어요.');
  return { valid: accepted, notice: notices.join(' ') };
}

export function readyAgentAttachments(files: readonly AgentAttachmentDraft[]) {
  return files.flatMap((file) =>
    file.status === 'ready' ? [file.attachment] : [],
  );
}
