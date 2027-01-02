import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import type { AttachmentResDTO, AttachmentUploadResDTO } from '@/api/models';
import { customInstance } from '@/lib/axios';
import {
  AGENT_MAX_FILE_SIZE_BYTES,
  AGENT_FILE_ERRORS,
} from '../components/agent/agentFileUtils';
import { uploadAgentAttachment } from './experienceAgentAttachments';
import {
  readyAgentAttachments,
  splitAgentFiles,
  type AgentAttachmentDraft,
} from '../model/agentAttachments';

vi.mock('@/lib/axios', () => ({ customInstance: vi.fn() }));

const api = vi.mocked(customInstance);
const file = new File(['# 사용자 경험'], 'note.md');
const attachmentId = 'temp-id';
const grant = {
  attachment_id: attachmentId,
  upload_url: 'https://storage.example.test/signed-attachment',
  method: 'PUT',
  headers: {
    'Content-Type': 'text/markdown',
    'x-goog-if-generation-match': '0',
  },
  upload_url_expires_at: '2099-12-28T10:00:00Z',
  complete_deadline: '2099-12-28T10:10:00Z',
} satisfies AttachmentUploadResDTO;
const ready = {
  attachment_id: attachmentId,
  filename: file.name,
  content_type: 'text/markdown',
  status: 'READY',
  size_bytes: file.size,
  created_at: '2026-12-28T10:00:00Z',
  expires_at: null,
} satisfies AttachmentResDTO;
const ok = (result: unknown) => ({ isSuccess: true, result });

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('agent attachment uploads', () => {
  it('signs Markdown with the correct MIME and sends only granted headers to GCS', async () => {
    api.mockResolvedValueOnce(ok(grant)).mockResolvedValueOnce(ok(ready));
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const signal = new AbortController().signal;

    await expect(uploadAgentAttachment(file, signal)).resolves.toEqual({
      attachmentId,
      name: file.name,
      size: file.size,
    });
    expect(api.mock.calls.map(([call]) => call)).toEqual([
      {
        url: '/attachments',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: {
          filename: 'note.md',
          content_type: 'text/markdown',
          size_bytes: file.size,
        },
        signal,
      },
      { url: `/attachments/${attachmentId}/complete`, method: 'POST', signal },
    ]);
    expect(put).toHaveBeenCalledExactlyOnceWith(grant.upload_url, {
      method: 'PUT',
      headers: grant.headers,
      body: file,
      credentials: 'omit',
      signal,
    });
  });

  it.each([
    { 'Content-Type': 123 },
    { Authorization: 'unexpected' },
    { cookie: 'unexpected' },
  ])(
    'rejects invalid signed headers before sending the file: %o',
    async (headers) => {
      api.mockResolvedValueOnce(ok({ ...grant, headers }));
      const put = vi.fn();
      vi.stubGlobal('fetch', put);

      await expect(
        uploadAgentAttachment(file, new AbortController().signal),
      ).rejects.toThrow('유효한 업로드 정보를 받지 못했어요.');
      expect(put).not.toHaveBeenCalled();
      expect(api).toHaveBeenCalledTimes(1);
    },
  );

  it('preserves the BE message when issuing an upload fails', async () => {
    const reason = '파일은 100MB 이하만 올릴 수 있습니다.';
    api.mockResolvedValueOnce({
      isSuccess: false,
      error: { errorCode: 'ATTACHMENT4002', reason },
    });
    const put = vi.fn();
    vi.stubGlobal('fetch', put);

    await expect(
      uploadAgentAttachment(file, new AbortController().signal),
    ).rejects.toMatchObject({
      message: reason,
      serverMessage: reason,
      pending: undefined,
    });
    expect(put).not.toHaveBeenCalled();
  });

  it('leaves the file card text unset on a network failure', async () => {
    api.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      uploadAgentAttachment(file, new AbortController().signal),
    ).rejects.toMatchObject({ serverMessage: undefined });
  });

  it.each([{ status: 'PENDING' }, { attachment_id: 'different-id' }])(
    'rejects a completion that does not confirm the uploaded file: %o',
    async (override) => {
      api.mockResolvedValueOnce(ok({ ...ready, ...override }));
      const pending = {
        attachmentId,
        completeDeadline: grant.complete_deadline,
      };
      await expect(
        uploadAgentAttachment(file, new AbortController().signal, pending),
      ).rejects.toMatchObject({
        message: '파일의 업로드가 완료되지 않았어요.',
        serverMessage: undefined,
        pending: undefined,
      });
    },
  );

  it.each(['lost response', 'precondition failed'])(
    'confirms READY after %s',
    async (reason) => {
      api.mockResolvedValueOnce(ok(grant)).mockResolvedValueOnce(ok(ready));
      const put = vi.fn();
      if (reason === 'lost response')
        put.mockRejectedValueOnce(new TypeError('network error'));
      else put.mockResolvedValueOnce(new Response(null, { status: 412 }));
      vi.stubGlobal('fetch', put);

      await expect(
        uploadAgentAttachment(file, new AbortController().signal),
      ).resolves.toMatchObject({ attachmentId });
      expect(put).toHaveBeenCalledTimes(1);
      expect(api.mock.calls[1][0].url).toBe(
        `/attachments/${attachmentId}/complete`,
      );
    },
  );

  it('retries a lost completion response against the existing upload', async () => {
    api
      .mockResolvedValueOnce(ok(grant))
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce(ok(ready));
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const signal = new AbortController().signal;
    const pending = { attachmentId, completeDeadline: grant.complete_deadline };

    await expect(uploadAgentAttachment(file, signal)).rejects.toMatchObject({
      pending,
    });
    await expect(
      uploadAgentAttachment(file, signal, pending),
    ).resolves.toMatchObject({ attachmentId });
    expect(api.mock.calls.map(([call]) => call.url)).toEqual([
      '/attachments',
      `/attachments/${attachmentId}/complete`,
      `/attachments/${attachmentId}/complete`,
    ]);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('preserves the storage error message and can retry completion for the same file', async () => {
    const reason =
      '파일 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.';
    const error = new AxiosError(
      'Bad Gateway',
      'ERR_BAD_RESPONSE',
      undefined,
      undefined,
      {
        status: 502,
        statusText: 'Bad Gateway',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { error: { errorCode: 'ATTACHMENT502', reason } },
      },
    );
    api
      .mockResolvedValueOnce(ok(grant))
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(ok(ready));
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const signal = new AbortController().signal;
    const pending = { attachmentId, completeDeadline: grant.complete_deadline };

    await expect(uploadAgentAttachment(file, signal)).rejects.toMatchObject({
      message: reason,
      serverMessage: reason,
      pending,
    });
    await expect(
      uploadAgentAttachment(file, signal, pending),
    ).resolves.toMatchObject({
      attachmentId,
    });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('does not upload with an expired grant and issues a new grant when completion has expired', async () => {
    api
      .mockResolvedValueOnce(
        ok({ ...grant, upload_url_expires_at: '2000-01-01T00:00:00Z' }),
      )
      .mockResolvedValueOnce(ok(grant))
      .mockResolvedValueOnce(ok(ready));
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const signal = new AbortController().signal;

    await expect(uploadAgentAttachment(file, signal)).rejects.toThrow(
      '업로드 주소가 만료됐어요.',
    );
    expect(put).not.toHaveBeenCalled();
    await expect(
      uploadAgentAttachment(file, signal, {
        attachmentId: 'expired',
        completeDeadline: '2000-01-01T00:00:00Z',
      }),
    ).resolves.toMatchObject({ attachmentId });
    expect(put).toHaveBeenCalledTimes(1);
    expect(api.mock.calls.map(([call]) => call.url)).toEqual([
      '/attachments',
      '/attachments',
      `/attachments/${attachmentId}/complete`,
    ]);
  });

  it('does not confirm READY after the draft is removed during PUT', async () => {
    api.mockResolvedValueOnce(ok(grant));
    const controller = new AbortController();
    const put = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(new DOMException('aborted', 'AbortError'));
    });
    vi.stubGlobal('fetch', put);

    await expect(
      uploadAgentAttachment(file, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('does not keep an upload ID when completion rejects a mismatching file', async () => {
    api.mockResolvedValueOnce(ok(grant)).mockResolvedValueOnce({
      isSuccess: false,
      error: {
        errorCode: 'ATTACHMENT4003',
        reason: '신청한 정보와 다른 파일이에요.',
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 200 })),
    );
    await expect(
      uploadAgentAttachment(file, new AbortController().signal),
    ).rejects.toMatchObject({
      message: '신청한 정보와 다른 파일이에요.',
      pending: undefined,
    });
  });
});

describe('agent attachment draft', () => {
  it('uses remaining slots for valid files and enforces the inclusive 100MB maximum', () => {
    const sized = (name: string, size: number) =>
      Object.defineProperty(new File(['x'], name), 'size', { value: size });
    const maximum = sized('sample.PDF', AGENT_MAX_FILE_SIZE_BYTES);
    const { valid, notice, hasEmptyFile } = splitAgentFiles(
      [
        new File(['text'], 'unsupported.constructor'),
        new File([], 'empty.txt'),
        sized('too-large.png', AGENT_MAX_FILE_SIZE_BYTES + 1),
        file,
        maximum,
        new File(['spare'], 'no-room.txt'),
      ],
      3,
    );
    expect(valid).toEqual([file, maximum]);
    expect(notice).toContain('100MB');
    expect(notice).toContain('최대 5개');
    expect(hasEmptyFile).toBe(true);
    expect(notice).toContain(AGENT_FILE_ERRORS.invalid_type);
  });

  it('flags empty files separately from the specified attachment validation messages', () => {
    expect(splitAgentFiles([new File([], 'empty.txt')], 0)).toEqual({
      valid: [],
      notice: '',
      hasEmptyFile: true,
    });
    expect(splitAgentFiles([file], 0).hasEmptyFile).toBe(false);
  });

  it('retains selection order and only includes READY attachments', () => {
    const drafts: AgentAttachmentDraft[] = [
      {
        key: 'first',
        name: 'first.txt',
        status: 'ready',
        attachment: { attachmentId: 'later-completed', name: 'first.txt' },
      },
      { key: 'pending', name: 'pending.md', status: 'uploading', file },
      { key: 'guest', name: 'guest.md', status: 'local', file },
      {
        key: 'error',
        name: 'error.md',
        status: 'error',
        file,
        message: '오류',
      },
      {
        key: 'last',
        name: 'last.txt',
        status: 'ready',
        attachment: { attachmentId: 'earlier-completed', name: 'last.txt' },
      },
    ];
    expect(
      readyAgentAttachments(drafts).map((item) => item.attachmentId),
    ).toEqual(['later-completed', 'earlier-completed']);
  });
});
