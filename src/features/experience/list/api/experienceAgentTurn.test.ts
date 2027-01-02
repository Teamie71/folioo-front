import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamEvent } from './experienceAgentStream';
import {
  streamExperienceAgentChat,
  streamExperienceAgentRetry,
  streamExperienceAgentSelection,
} from './experienceAgentStream';
import { issueAgentReadTicket } from './experienceAgentStatus';
import { getRequestStateApiV1ExperienceMapSessionsSessionIdRequestsRequestIdGet as getRequest } from '@/api/ai/endpoints/experience-map/experience-map';
import type { SelectionRequiredEvent } from '@/api/ai/models';
import {
  agentHttpError,
  agentResponseError,
  canRetryAgentFailure,
} from './experienceAgentError';
import {
  consumeAgentTurnEvent,
  createAgentReader,
  isAgentTurnAccepted,
  readAgentSelection,
  readCompletedCommit,
  registerAgentReader,
  recoverAgentRequest,
  type StreamedAgentTurn,
} from './experienceAgentTurn';
import {
  findRevertibleAnswer,
  getRetryAttachmentIds,
  hasFinalAgentMessage,
  keepUnconfirmedAgentTurns,
  mergeAgentMessages,
} from '../model/agentMessages';
import {
  isAgentSelectionOpen,
  validCandidateIds,
} from '../model/agentSelection';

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

const selection = {
  type: 'experience_selection_required',
  request_id: requestId,
  activity_id: '10',
  activity_name: '활동',
  selection_id: 'selection-1',
  expires_at: '2099-12-28T00:00:00Z',
  candidates: [
    { candidate_id: 'a', summary: '후보 A' },
    { candidate_id: 'b', summary: '후보 B' },
  ],
  notices: [],
} satisfies SelectionRequiredEvent;

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('text-turn SSE contract', () => {
  it('스트림을 열고 시작 이벤트를 받은 뒤 거절된 메시지는 접수로 보지 않는다', () => {
    const turn: StreamedAgentTurn = {};
    for (const frame of [
      event('processing_started', { request_id: requestId }),
      event('error', { error: { code: 'session_busy', message: '처리 중' } }),
      event('processing_complete', { request_id: requestId, status: 'failed' }),
    ]) {
      consumeAgentTurnEvent(turn, requestId, frame, vi.fn(), vi.fn());
      expect(isAgentTurnAccepted(turn)).toBe(false);
    }
    expect(turn.error?.info.code).toBe('session_busy');
  });

  it('진행 이벤트가 생략돼도 선택 대기, 저장 또는 완료로 접수를 확인한다', () => {
    for (const frame of [
      event('experience_selection_required', selection),
      event('commit_result', {
        result: { request_id: requestId, map_version: 1 },
      }),
      event('processing_complete', {
        request_id: requestId,
        status: 'completed',
      }),
    ]) {
      const turn: StreamedAgentTurn = {};
      consumeAgentTurnEvent(turn, requestId, frame, vi.fn(), vi.fn());
      expect(isAgentTurnAccepted(turn)).toBe(true);
    }
  });

  it('waits for an executing node on the matching stream before allowing stop', () => {
    const turn: StreamedAgentTurn = {};
    const feed = (frame: StreamEvent) =>
      consumeAgentTurnEvent(turn, requestId, frame, vi.fn(), vi.fn());
    const running = event('node_status', { node: 'agent', status: 'running' });

    feed(event('ping'));
    feed(event('processing_started', { request_id: 'other-turn' }));
    feed(running);
    expect(turn.execution).toBeUndefined();

    feed(event('processing_started', { request_id: requestId }));
    expect(turn.execution).toBe('started');
    feed(event('node_status', { node: 'agent', status: 'completed' }));
    feed(
      event('node_status', {
        request_id: 'other-turn',
        node: 'agent',
        status: 'running',
      }),
    );
    expect(turn.execution).toBe('started');

    feed(running);
    expect(turn.execution).toBe('running');
    expect(isAgentTurnAccepted(turn)).toBe(true);
    feed(event('processing_started', { request_id: requestId }));
    expect(turn.execution).toBe('running');
  });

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
  const message = {
    request_id: requestId,
    status: 'completed' as const,
    created_at: '2026-01-01T00:00:00Z',
    ai_responses: ['응답'],
  };
  const completed = { request_id: requestId, status: 'completed' } as const;

  it.each(['completed', 'failed'] as const)(
    '복원 이력의 마지막 턴이 같은 요청의 %s 결과이면 이력을 다시 읽지 않는다',
    (status) => {
      expect(
        hasFinalAgentMessage(
          { ...message, status },
          { request_id: requestId, status },
        ),
      ).toBe(true);
    },
  );

  it('이력이 없거나 다른 요청, 처리 중, 이전 실패 또는 응답 누락이면 다시 읽는다', () => {
    expect(hasFinalAgentMessage(undefined, completed)).toBe(false);
    expect(
      hasFinalAgentMessage({ ...message, request_id: 'old' }, completed),
    ).toBe(false);
    expect(
      hasFinalAgentMessage({ ...message, status: 'running' }, completed),
    ).toBe(false);
    expect(
      hasFinalAgentMessage({ ...message, status: 'failed' }, completed),
    ).toBe(false);
    expect(
      hasFinalAgentMessage({ ...message, ai_responses: [] }, completed),
    ).toBe(false);
  });

  it('선택 결과가 이력에 반영되지 않았으면 같은 완료 요청도 다시 읽는다', () => {
    const result = {
      selection_id: 'selection-1',
      candidates: selection.candidates,
      selected_candidate_ids: ['a'],
      auto_selected: false,
    };
    const request = { ...completed, selection_result: result };
    expect(hasFinalAgentMessage(message, request)).toBe(false);
    expect(
      hasFinalAgentMessage({ ...message, selection: result }, request),
    ).toBe(true);
  });

  it('keeps the original attachment IDs on retry while selection and history catch up', () => {
    const selectionResult = {
      selection_id: selection.selection_id,
      candidates: selection.candidates,
      selected_candidate_ids: ['b'],
      auto_selected: false,
    };
    const turns = {
      [requestId]: {
        answers: [],
        attachments: [
          { attachmentId: 'second', name: 'two.md' },
          { attachmentId: 'first', name: 'one.txt' },
        ],
        selectionResult,
        failedAttachmentIds: ['second'],
      },
    };
    const partial = [
      {
        request_id: requestId,
        created_at: '2026-12-28',
        attachments: [
          {
            attachment_id: 'second',
            filename: 'two.md',
            content_type: 'text/markdown',
          },
        ],
      },
    ];
    expect(getRetryAttachmentIds(requestId, partial, turns)).toEqual([
      'second',
      'first',
    ]);
    expect(getRetryAttachmentIds('other', partial, turns)).toEqual([]);
    expect(mergeAgentMessages(partial, turns)[0]).toMatchObject({
      selectionResult,
      attachments: [
        { attachmentId: 'second', failed: true },
        { attachmentId: 'first', failed: false },
      ],
    });
    expect(
      keepUnconfirmedAgentTurns(
        [{ ...partial[0], selection: selectionResult }],
        turns,
      ),
    ).toEqual(turns);
  });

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
    expect(getRetryAttachmentIds(requestId, confirmed, {})).toEqual(['a', 'b']);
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

  it('continues polling a stopped turn past its previous selection', async () => {
    vi.useFakeTimers();
    const read = vi.fn<ReturnType<typeof createAgentReader>['request']>();
    read
      .mockResolvedValueOnce({
        request_id: requestId,
        status: 'running',
        selection,
      })
      .mockResolvedValueOnce({
        request_id: requestId,
        status: 'failed',
        error: { code: 'cancelled', message: '중지 완료' },
      });
    const recovery = recoverAgentRequest(
      { request: read },
      requestId,
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(2000);
    await expect(recovery).resolves.toMatchObject({
      error: { code: 'cancelled' },
    });
    expect(read).toHaveBeenCalledTimes(2);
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

describe('활동별 되돌리기 대상', () => {
  const saved = {
    request_id: 'saved',
    created_at: '2026-12-28T01:00:00Z',
    user_message: '주요성과에 반영해줘',
    ai_responses: ['반영 완료', '추가 제안'],
    can_revert: true,
  };
  const guide = {
    request_id: 'guide',
    created_at: '2026-12-28T01:01:00Z',
    user_message: '방금 변경을 취소하려면?',
    ai_responses: ['직전 답변 아래 버튼을 눌러주세요.'],
    can_revert: false,
  };

  it('안내가 이어져도 허용된 원래 턴의 마지막 답변 한 곳에만 연결한다', () => {
    const messages = mergeAgentMessages([saved, guide], {
      more: { text: '어디에 있어?', answers: ['위 답변에 있어요.'] },
    });
    expect(findRevertibleAnswer(messages, 'saved')).toBe(messages[2]);
    expect(messages[2].content).toBe('추가 제안');
  });

  it('안내 문구나 과거 can_revert로 만료·편집된 작업을 복원하지 않는다', () => {
    const messages = mergeAgentMessages([saved, guide], {});
    expect(findRevertibleAnswer(messages, null)).toBeUndefined();
    expect(findRevertibleAnswer(messages, 'other')).toBeUndefined();
  });

  it('새 요청 처리 중에는 숨기고 이후에는 새 저장 턴에만 연결한다', () => {
    const waiting = { text: '새로운 성과도 저장해줘', answers: [] };
    const pending = mergeAgentMessages([saved], { next: waiting });
    expect(findRevertibleAnswer(pending, 'saved')).toBeUndefined();
    const done = mergeAgentMessages([saved], {
      next: { ...waiting, answers: ['두 번째 반영'] },
    });
    expect(findRevertibleAnswer(done, 'next')).toBe(done.at(-1));
  });
});

describe('selection and retry', () => {
  it('normalizes missing notices in a selection restored from the API', () => {
    const restored: SelectionRequiredEvent = { ...selection };
    delete restored.notices;
    expect(readAgentSelection(restored, requestId)).toEqual(selection);
  });

  it('rejects malformed candidates in untyped stream data', () => {
    expect(
      readAgentSelection({ ...selection, candidates: [] }, requestId),
    ).toBeUndefined();
    expect(
      readAgentSelection(
        { ...selection, candidates: [{ candidate_id: 'a' }] },
        requestId,
      ),
    ).toBeUndefined();
  });

  it('rejects invalid notices and unrelated events during recovery', () => {
    expect(
      readAgentSelection({ ...selection, notices: [0] }, requestId),
    ).toBeUndefined();
    expect(
      readAgentSelection({ ...selection, type: 'ping' }, requestId),
    ).toBeUndefined();
  });

  it('closes a selection at its expiration time', () => {
    vi.useFakeTimers();
    const expiry = Date.parse(selection.expires_at);
    vi.setSystemTime(expiry - 1);
    expect(isAgentSelectionOpen(selection)).toBe(true);
    vi.setSystemTime(expiry);
    expect(isAgentSelectionOpen(selection)).toBe(false);
  });

  it('posts selected IDs to the existing request and sends no retry body', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => new Response(''));
    vi.stubGlobal('fetch', fetch);
    const options = {
      sessionId: 'session-1',
      ticket: 'ticket',
      onEvent: vi.fn(),
    };
    const candidateIds = validCandidateIds(selection, [
      'b',
      'a',
      'b',
      'invalid',
    ]);
    await streamExperienceAgentSelection({
      ...options,
      requestId,
      selectionId: selection.selection_id,
      candidateIds,
    });
    await streamExperienceAgentRetry(options);
    expect(String(fetch.mock.calls[0][0])).toMatch(
      /\/requests\/turn-1\/selection\/stream$/,
    );
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
      selection_id: selection.selection_id,
      candidate_ids: ['b', 'a'],
    });
    expect(String(fetch.mock.calls[1][0])).toMatch(/\/retry\/stream$/);
    expect(fetch.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer ticket' },
    });
    expect(fetch.mock.calls[1][1]?.body).toBeUndefined();
  });

  it('ignores selection from a different request and preserves overlap candidates', () => {
    const turn: StreamedAgentTurn = {};
    const feed = (frame: StreamEvent) =>
      consumeAgentTurnEvent(turn, requestId, frame, vi.fn(), vi.fn());
    feed(event('experience_selection_required', selection));
    feed(
      event('experience_selection_required', {
        ...selection,
        request_id: 'other-request',
        selection_id: 'other-card',
      }),
    );
    feed(
      event('error', {
        error: {
          code: 'selection_overlap',
          message: '함께 선택해 주세요',
          details: { candidate_ids: ['b', 1] },
        },
      }),
    );
    expect(turn.selection).toEqual(selection);
    expect(turn.error).toMatchObject({
      info: { code: 'selection_overlap', candidateIds: ['b'] },
    });
  });

  it('pauses recovery on a usable selection without polling another time', async () => {
    vi.useFakeTimers();
    const read = vi.fn<ReturnType<typeof createAgentReader>['request']>();
    read.mockResolvedValueOnce({
      request_id: requestId,
      status: 'running',
      selection,
    });
    await expect(
      recoverAgentRequest(
        { request: read },
        requestId,
        new AbortController().signal,
        vi.fn(),
        (state) => state.selection?.selection_id === selection.selection_id,
      ),
    ).resolves.toMatchObject({ selection });
    expect(read).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([429, 503])(
    'keeps HTTP %i fallback text out of the load error UI',
    (status) => {
      const error = agentHttpError(status, { detail: { message: '  ' } });
      expect(error.info.serverMessage).toBeUndefined();
      expect(error.message).not.toBe('');
    },
  );

  it('preserves server text even when it matches the local fallback', () => {
    const message = agentHttpError(429, {}).message;
    expect(
      agentHttpError(429, { detail: { message } }).info.serverMessage,
    ).toBe(message);
  });

  it.each(['sse', 'request'] as const)(
    'uses only nonblank %s failure messages for display',
    (source) => {
      const body = { code: 'timeout', retryable: true, message: '  ' };
      const failure = agentResponseError(body, source)!;
      expect(failure.info.serverMessage).toBeUndefined();
      expect(canRetryAgentFailure(failure)).toBe(true);
      const message = '처리가 지연됐어요.\n다시 요청해 주세요.';
      expect(
        agentResponseError({ ...body, message }, source)?.info.serverMessage,
      ).toBe(message);
    },
  );

  it('retains cancellation without a server message for the default stopped response', () => {
    const error = agentResponseError({ code: 'cancelled' }, 'request');
    expect(error?.info.code).toBe('cancelled');
    expect(error?.info.serverMessage).toBeUndefined();
  });

  it('never offers retry for cancellation or a context limit and uses request retryability for other failures', () => {
    const failure = (code: string, retryable: boolean) =>
      agentResponseError({ code, message: '오류', retryable }, 'request')!;
    expect(canRetryAgentFailure(failure('cancelled', true))).toBe(false);
    expect(canRetryAgentFailure(failure('context_budget_exceeded', true))).toBe(
      false,
    );
    expect(canRetryAgentFailure(failure('execution_timeout', false))).toBe(
      false,
    );
    expect(canRetryAgentFailure(failure('execution_timeout', true))).toBe(true);
  });

  it('keeps the server selection result alongside its turn after history refresh', () => {
    const result = {
      selection_id: 'selection-2',
      candidates: selection.candidates,
      selected_candidate_ids: ['a', 'b'],
      auto_selected: true,
    };
    const turns = { [requestId]: { answers: [], selectionResult: result } };
    const history = [
      { request_id: requestId, user_message: '질문', created_at: '2026-12-28' },
    ];
    expect(mergeAgentMessages(history, turns)[0].selectionResult).toEqual(
      result,
    );
    expect(keepUnconfirmedAgentTurns(history, turns)).toEqual(turns);
    const confirmed = [{ ...history[0], selection: result }];
    expect(
      mergeAgentMessages(
        confirmed,
        keepUnconfirmedAgentTurns(confirmed, turns),
      )[0].selectionResult,
    ).toEqual(result);
    expect(keepUnconfirmedAgentTurns(confirmed, turns)).toEqual({});
  });
});

describe('activity completion polling', () => {
  it('shares the open reader and ignores ordinary replies, wrong activities and other requests', async () => {
    const reader = createAgentReader('10');
    const unregister = registerAgentReader('10', reader);
    const signal = new AbortController().signal;
    const state = { request_id: requestId, status: 'completed' } as const;
    const result = {
      request_id: requestId,
      activity_id: '10',
      map_version: 4,
      previous_version: 3,
      revert_to_version: 3,
      can_revert: true,
    };
    vi.mocked(issueAgentReadTicket).mockResolvedValue({
      ticket: 'test',
      sessionId: 'session',
    });
    vi.mocked(getRequest)
      .mockResolvedValueOnce(state)
      .mockResolvedValueOnce({
        ...state,
        result: { ...result, activity_id: '20' },
      })
      .mockResolvedValueOnce({
        ...state,
        result: { ...result, request_id: 'another' },
      })
      .mockResolvedValueOnce({ ...state, result });
    try {
      for (let index = 0; index < 3; index++)
        await expect(
          readCompletedCommit('10', requestId, signal),
        ).resolves.toBeUndefined();
      await expect(
        readCompletedCommit('10', requestId, signal),
      ).resolves.toEqual(result);
      expect(issueAgentReadTicket).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });
});
