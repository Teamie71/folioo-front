import { describe, expect, it } from 'vitest';
import {
  AGENT_MAX_FILE_SIZE_BYTES,
  formatAgentFileSize,
  partitionAgentFiles,
} from './agentFileUtils';

function createMockFile(name: string, size: number): File {
  const file = new File(['x'], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('formatAgentFileSize', () => {
  it('formats sizes under 1KB as 1KB without space', () => {
    expect(formatAgentFileSize(0)).toBe('1KB');
    expect(formatAgentFileSize(512)).toBe('1KB');
  });

  it('formats sizes under 1MB as rounded KB without space', () => {
    expect(formatAgentFileSize(24 * 1024)).toBe('24KB');
    expect(formatAgentFileSize(1024)).toBe('1KB');
  });

  it('formats sizes 1MB and above to 1 decimal MB without space', () => {
    expect(formatAgentFileSize(1.2 * 1024 * 1024)).toBe('1.2MB');
    expect(formatAgentFileSize(100 * 1024 * 1024)).toBe('100.0MB');
  });
});

describe('partitionAgentFiles', () => {
  it('accepts supported formats including .md and rejects unsupported formats individually', () => {
    const md = createMockFile('notes.md', 2048);
    const pdf = createMockFile('portfolio.pdf', 1024 * 1024);
    const exe = createMockFile('script.exe', 1024);

    const result = partitionAgentFiles([md, exe, pdf], 0);
    expect(result.accepted).toEqual([md, pdf]);
    expect(result.error).toBe('invalid_type');
    expect(result.errors).toEqual(['invalid_type']);
  });

  it('rejects files over 100MB while keeping valid files', () => {
    const ok = createMockFile('ok.docx', 50 * 1024 * 1024);
    const huge = createMockFile('huge.pdf', AGENT_MAX_FILE_SIZE_BYTES + 1);

    const result = partitionAgentFiles([ok, huge], 0);
    expect(result.accepted).toEqual([ok]);
    expect(result.error).toBe('too_large');
  });

  it('partially accepts up to remaining 5-file slots and preserves first error priority', () => {
    const bad = createMockFile('bad.zip', 1024);
    const f1 = createMockFile('1.pdf', 1024);
    const f2 = createMockFile('2.txt', 1024);
    const f3 = createMockFile('3.md', 1024);

    const result = partitionAgentFiles([bad, f1, f2, f3], 3);
    expect(result.accepted).toEqual([f1, f2]);
    expect(result.errors).toEqual(['invalid_type', 'too_many']);
    expect(result.error).toBe('invalid_type');
  });
});
