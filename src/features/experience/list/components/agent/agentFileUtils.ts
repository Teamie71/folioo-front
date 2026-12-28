export const AGENT_MAX_FILES = 5;
export const AGENT_MAX_FILE_SIZE_MIB = 100;
export const AGENT_MAX_FILE_SIZE_BYTES = AGENT_MAX_FILE_SIZE_MIB * 1024 * 1024;

export const AGENT_ACCEPTED_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.docx',
  '.pptx',
  '.txt',
  '.md',
] as const;

export const AGENT_ACCEPT_ATTR = AGENT_ACCEPTED_EXTENSIONS.join(',');

export type AgentFileError = 'too_many' | 'invalid_type' | 'too_large';

export const AGENT_FILE_ERRORS: Record<AgentFileError, string> = {
  too_many: `파일은 한 번에 최대 ${AGENT_MAX_FILES}개까지만 첨부할 수 있어요.`,
  invalid_type: '첨부할 수 없는 파일 형식이에요.',
  too_large: `파일당 최대 ${AGENT_MAX_FILE_SIZE_MIB}MB까지 첨부할 수 있어요.`,
};

const ACCEPTED_EXTENSION_PATTERN = /\.(pdf|png|jpe?g|docx|pptx|txt|md)$/i;

/**
 * v.3A 파일 용량 표기 규칙 (BUD `31a0b11` 동일):
 * - 1KB 미만: `1KB`
 * - 1MB 미만: 반올림 `KB` (예: `24KB`)
 * - 1MB 이상: 소수 첫째 자리 `MB` (예: `1.2MB`)
 */
export function formatAgentFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return '1KB';
  const mb = 1024 * 1024;
  if (bytes < mb) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / mb).toFixed(1)}MB`;
}

export function isSupportedAgentFile(file: Pick<File, 'name'>): boolean {
  return ACCEPTED_EXTENSION_PATTERN.test(file.name);
}

/**
 * 다중 파일 첨부 시 v.3A 정책(최대 5개 · 100MB · 허용 확장자)으로 부분 통과 검사한다.
 * 형식 미준수·용량 초과 파일은 개별 제외하고, 남은 유효 파일은 `maxFiles - currentCount`까지 통과시킨다.
 */
export function partitionAgentFiles(
  incoming: readonly File[],
  currentCount: number,
): {
  accepted: File[];
  errors: AgentFileError[];
  error: AgentFileError | null;
} {
  const valid: File[] = [];
  const errors: AgentFileError[] = [];
  const pushError = (nextError: AgentFileError) => {
    if (!errors.includes(nextError)) errors.push(nextError);
  };

  for (const file of incoming) {
    if (!isSupportedAgentFile(file)) {
      pushError('invalid_type');
      continue;
    }
    if (file.size > AGENT_MAX_FILE_SIZE_BYTES) {
      pushError('too_large');
      continue;
    }
    valid.push(file);
  }

  const remaining = Math.max(0, AGENT_MAX_FILES - currentCount);
  if (valid.length > remaining) {
    pushError('too_many');
    return {
      accepted: valid.slice(0, remaining),
      errors,
      error: errors[0] ?? null,
    };
  }

  return {
    accepted: valid,
    errors,
    error: errors[0] ?? null,
  };
}
