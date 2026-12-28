import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamEvent } from './experienceAgentStream';
import { streamExperienceAgentChat } from './experienceAgentStream';
import { issueAgentReadTicket } from './experienceAgentStatus';
import { getRequestStateApiV1ExperienceMapSessionsSessionIdRequestsRequestIdGet as getRequest } from '@/api/ai/endpoints/experience-map/experience-map';
import { agentHttpError } from './experienceAgentError';
import {
  consumeAgentTurnEvent,
  createAgentReader,
  recoverAgentRequest,
  type StreamedAgentTurn,
} from './experienceAgentTurn';
import {
  keepUnconfirmedAgentTurns,
  mergeAgentMessages,
} from '../model/agentMessages';

vi.mock('./experienceAgentStatus', () => ({ issueAgentReadTicket: vi.fn() }));
vi.mock('@/api/ai/endpoints/experience-map/experience-map', () => ({
  getRequestStateApiV1ExperienceMapSessionsSessionIdRequestsRequestIdGet:
    vi.fn(),
}));

const requestId = 'turn-1';
const chatOptions = {
  sessionId: 'session-1',
  requestId,
  contextExperienceId: '10',
  view: 'list' as const,
  text: '테스트 메시지',
  ticket: 'turn-ticket',
};

function event(type: string, fields: Record<string, unknown> = {}) {
  return { event: 'message', data: { type, ...fields } };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('text-turn SSE contract', () => {
  it('sends no user text or file part for an attachment-only turn', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response(''));
    vi.stubGlobal('fetch', fetch);
    await streamExperienceAgentChat({
      ...chatOptions,
      text: ' ',
      onEvent: vi.fn(),
    });
    const form = fetch.mock.calls[0][1]?.body as FormData;
    expect([...form.keys()]).toEqual(['request']);
    expect(JSON.parse(String(form.get('request')))).not.toHaveProperty(
      'user_message',
    );
  });

  it('uses the terminal result even when every attachment failed to analyze', () => {
    const turn: StreamedAgentTurn = {};
    consumeAgentTurnEvent(
      turn,
      requestId,
      event('processing_complete', {
        request_id: requestId,
        status: 'completed',
        failed_attachment_ids: ['a', 'b'],
      }),
      vi.fn(),
      vi.fn(),
    );
    expect(turn).toEqual({
      status: 'completed',
      failedAttachmentIds: ['a', 'b'],
    });
  });
  it('sends only request and consumes progress and full answers across chunk boundaries', async () => {
    const frames: StreamEvent[] = [
      event('ping'),
      event('node_status', {
        status: 'running',
        phrase: '내용을 확인하고 있어요.',
      }),
      event('message_complete', {
        message: { request_id: requestId, ai_response: '일반 답변' },
      }),
      event('processing_complete', {
        request_id: requestId,
        status: 'completed',
      }),
    ];
    const bytes = new TextEncoder().encode(
      frames
        .map(({ data }) => 'data: ' + JSON.stringify(data) + '\r\n\r\n')
        .join(''),
    );
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < bytes.length; index += 1)
          controller.enqueue(bytes.subarray(index, index + 1));
        controller.close();
      },
    });
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response(body));
    vi.stubGlobal('fetch', fetch);
    const turn: StreamedAgentTurn = {};
    const progress = vi.fn();
    const answer = vi.fn();
    await streamExperienceAgentChat({
      ...chatOptions,
      onEvent: (received) =>
        consumeAgentTurnEvent(turn, requestId, received, progress, answer),
    });

    const [, init] = fetch.mock.calls[0];
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer turn-ticket',
    });
    const form = init?.body as FormData;
    expect([...form.keys()]).toEqual(['request']);
    expect(JSON.parse(String(form.get('request')))).toMatchObject({
      request_id: requestId,
      user_message: chatOptions.text,
      context_experience_id: '10',
    });
    expect(progress).toHaveBeenCalledExactlyOnceWith('내용을 확인하고 있어요.');
    expect(answer).toHaveBeenCalledExactlyOnceWith('일반 답변');
    expect(turn).toEqual({ status: 'completed' });
  });

  it('distinguishes commit, in-progress close and SSE failure', () => {
    const turn: StreamedAgentTurn = {};
    const feed = (frame: StreamEvent) =>
      consumeAgentTurnEvent(turn, requestId, frame, vi.fn(), vi.fn());
    feed(
      event('commit_result', {
        result: { request_id: 'other-turn', map_version: 1 },
      }),
    );
    expect(turn.commit).toBeUndefined();
    feed(
      event('commit_result', {
        result: { request_id: requestId, map_version: 2 },
      }),
    );
    feed(
      event('processing_complete', {
        request_id: requestId,
        status: 'running',
      }),
    );
    expect(turn).toMatchObject({
      status: 'running',
      commit: { request_id: requestId, map_version: 2 },
    });
    feed(
      event('error', {
        error: {
          code: 'context_budget_exceeded',
          message: '입력이 너무 길어요.',
          retryable: false,
        },
      }),
    );
    feed(
      event('processing_complete', { request_id: requestId, status: 'failed' }),
    );
    expect(turn).toMatchObject({
      status: 'failed',
      error: {
        source: 'sse',
        message: '입력이 너무 길어요.',
        info: { code: 'context_budget_exceeded', retryable: false },
      },
    });
  });

  it('preserves HTTP error status and server reason and uses a frequency-limit fallback', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              errorCode: 'RATE_LIMIT',
              reason: '잠시 뒤 다시 요청해 주세요.',
            },
          },
          { status: 429 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    const onOpen = vi.fn();
    const request = () =>
      streamExperienceAgentChat({ ...chatOptions, onOpen, onEvent: vi.fn() });
    await expect(request()).rejects.toMatchObject({
      source: 'http',
      message: '잠시 뒤 다시 요청해 주세요.',
      info: { status: 429, code: 'RATE_LIMIT' },
    });
    await expect(request()).rejects.toThrow('요청이 너무 많아요.');
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('read-only turn recovery', () => {
  it('preserves file order and failure metadata across a partially saved history', () => {
    const turns = {
      [requestId]: {
        answers: [],
        attachments: [
          { attachmentId: 'a', name: 'first.md' },
          { attachmentId: 'b', name: 'second.pdf' },
        ],
        failedAttachmentIds: ['b'],
      },
    };
    const history = [
      {
        request_id: requestId,
        created_at: '2026-12-28',
        attachments: [
          {
            attachment_id: 'a',
            filename: 'first.md',
            content_type: 'text/markdown',
          },
        ],
      },
    ];
    expect(keepUnconfirmedAgentTurns(history, turns)).toEqual(turns);
    expect(mergeAgentMessages(history, turns)).toMatchObject([
      {
        role: 'user',
        content: '',
        attachments: [
          { attachmentId: 'a', name: 'first.md', failed: false },
          { attachmentId: 'b', name: 'second.pdf', failed: true },
        ],
      },
    ]);
    const confirmed = [
      {
        ...history[0],
        attachments: [
          ...history[0].attachments,
          {
            attachment_id: 'b',
            filename: 'second.pdf',
            content_type: 'application/pdf',
            failed: true,
          },
        ],
      },
    ];
    expect(keepUnconfirmedAgentTurns(confirmed, turns)).toEqual({});
    expect(mergeAgentMessages(confirmed, {})[0].attachments).toMatchObject([
      { attachmentId: 'a', failed: false },
      { attachmentId: 'b', failed: true },
    ]);
    const legacy = [
      {
        request_id: 'legacy',
        created_at: '2026-12-27',
        attachments: [{ filename: 'legacy.txt', content_type: 'text/plain' }],
      },
    ];
    expect(mergeAgentMessages(legacy, {})[0].attachments).toEqual([
      {
        name: 'legacy.txt',
        size: undefined,
        attachmentId: undefined,
        failed: false,
      },
    ]);
  });
  it('refreshes a 401 read ticket and retries the same request ID', async () => {
    const readTicket = vi.mocked(issueAgentReadTicket);
    readTicket
      .mockResolvedValueOnce({ ticket: 'expired', sessionId: 'session' })
      .mockResolvedValueOnce({ ticket: 'renewed', sessionId: 'session' });
    const read = vi.mocked(getRequest);
    read
      .mockRejectedValueOnce(agentHttpError(401, {}))
      .mockResolvedValueOnce({ request_id: requestId, status: 'completed' });
    const signal = new AbortController().signal;
    await expect(
      createAgentReader('10').request(requestId, signal),
    ).resolves.toMatchObject({ request_id: requestId, status: 'completed' });
    expect(read.mock.calls).toEqual([
      [
        'session',
        requestId,
        { headers: { Authorization: 'Bearer expired' } },
        signal,
      ],
      [
        'session',
        requestId,
        { headers: { Authorization: 'Bearer renewed' } },
        signal,
      ],
    ]);
  });

  it('continues an active request and stops polling after the terminal result', async () => {
    vi.useFakeTimers();
    const read = vi.fn<ReturnType<typeof createAgentReader>['request']>();
    read
      .mockResolvedValueOnce({ request_id: requestId, status: 'running' })
      .mockResolvedValueOnce({ request_id: requestId, status: 'completed' });
    const onFound = vi.fn();
    const recovery = recoverAgentRequest(
      { request: read },
      requestId,
      new AbortController().signal,
      onFound,
    );
    await vi.advanceTimersByTimeAsync(2000);
    await expect(recovery).resolves.toMatchObject({ status: 'completed' });
    expect(read.mock.calls.map(([id]) => id)).toEqual([requestId, requestId]);
    expect(onFound).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps both answers during partial history and removes the live turn once saved', () => {
    const turns = {
      [requestId]: { text: '질문', answers: ['저장 완료', '후속 제안'] },
    };
    const history = [
      {
        request_id: requestId,
        created_at: '2026-12-28',
        user_message: '질문',
        ai_responses: ['저장 완료'],
      },
    ];
    const expected = ['질문', '저장 완료', '후속 제안'];
    expect(
      mergeAgentMessages(history, turns).map(({ content }) => content),
    ).toEqual(expected);
    expect(keepUnconfirmedAgentTurns(history, turns)).toEqual(turns);
    history[0].ai_responses.push('후속 제안');
    expect(
      mergeAgentMessages(
        history,
        keepUnconfirmedAgentTurns(history, turns),
      ).map(({ content }) => content),
    ).toEqual(expected);
    expect(keepUnconfirmedAgentTurns(history, turns)).toEqual({});
  });
});
