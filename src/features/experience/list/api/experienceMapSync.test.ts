import { queryClient } from '@/lib/queryClient';
import { getExperienceMapAiControllerGetActivityStatusesQueryKey } from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import { useAgentStatusStore } from '../model/agentStatusStore';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customInstance } from '@/lib/axios';
import {
  configureExperienceMapSync,
  loadExperienceMap,
  refreshCommittedMap,
  refreshRevertEligibility,
  resetExperienceMapSync,
  resolveSyncedId,
  revertAgentCommit,
  setExperienceMapGuestMode,
  syncCreateExperience,
  syncDeleteBlocks,
  syncMoveBlock,
  syncUpdateContent,
} from './experienceMapSync';
import type { ListStateFromServer } from './experienceMapMapper';

vi.mock('@/lib/axios', () => ({ customInstance: vi.fn() }));
const api = vi.mocked(customInstance);
const onSnapshot = vi.fn<(snapshot: ListStateFromServer) => void>();
const onError = vi.fn();
const ok = (result: unknown) => ({ isSuccess: true, result });
const commit = { request_id: 'turn-a', map_version: 2 };
function map(version: number, request: string | null = 'turn-a') {
  return ok({
    mapVersion: String(version),
    revertibleRequestId: 'turn-b',
    roots: [
      {
        id: '1',
        kind: 'GROUP',
        position: 0,
        children: ['10', '20'].map((id, position) => ({
          id,
          kind: 'EXPERIENCE',
          position,
          experienceMeta: {
            activityVersion: position ? '9007199254740993' : String(version),
            revertibleRequestId: position ? 'turn-b' : request,
          },
          children: [
            {
              id: id + '1',
              kind: 'CONTENT',
              position: 0,
              children: [],
              content: 'v' + version,
            },
          ],
        })),
      },
    ],
  });
}
async function initialMap() {
  api.mockResolvedValueOnce(map(1));
  await loadExperienceMap();
  api.mockClear();
  onSnapshot.mockClear();
}
function failure(status: number, errorCode: string) {
  return new AxiosError('conflict', undefined, undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: { error: { errorCode, reason: '서버 안내' } },
  });
}
beforeEach(() => {
  configureExperienceMapSync({ onSnapshot, onError });
});
afterEach(() => {
  setExperienceMapGuestMode(false);
  resetExperienceMapSync();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  useAgentStatusStore.getState().reset();
});

describe('experience map synchronization', () => {
  it('coalesces simultaneous and late commits from stream, recovery and polling', async () => {
    await initialMap();
    api.mockResolvedValueOnce(map(2));
    await Promise.all([
      refreshCommittedMap(commit),
      refreshCommittedMap(commit),
    ]);
    await refreshCommittedMap(commit);
    await refreshCommittedMap({ request_id: 'older', map_version: 1 });
    expect(api).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot.mock.calls[0][0].experiences[0].blocks[0].text).toBe(
      'v2',
    );
  });

  it('does not publish stale snapshots and allows the same commit to retry after a failed read', async () => {
    await initialMap();
    api
      .mockResolvedValueOnce(map(1))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(map(3));
    await expect(refreshCommittedMap(commit)).rejects.toThrow();
    await expect(refreshCommittedMap(commit)).rejects.toThrow('offline');
    await refreshCommittedMap(commit);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot.mock.calls[0][0].mapVersion).toBe('3');
  });

  it('keeps queued edits and aliases through a concurrent commit', async () => {
    await initialMap();
    api.mockResolvedValueOnce(ok({ id: '30' })).mockResolvedValueOnce(map(3));
    await Promise.all([
      syncCreateExperience('temp', '1', 'name'),
      refreshCommittedMap(commit),
    ]);
    expect(resolveSyncedId('temp')).toBe('30');
    expect(api).toHaveBeenCalledTimes(2);
    api.mockResolvedValueOnce(map(4));
    await refreshCommittedMap({ request_id: 'turn-b', map_version: 4 });
    expect(resolveSyncedId('temp')).toBe('30');
  });

  it('does not overwrite a pending edit with a snapshot requested before that edit', async () => {
    await initialMap();
    let resolveRead!: (data: unknown) => void;
    api
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          }),
      )
      .mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(map(3));
    const read = refreshCommittedMap(commit);
    await Promise.resolve();
    const edit = syncDeleteBlocks(['201']);
    resolveRead(map(2));
    await Promise.all([read, edit]);
    expect(api.mock.calls[1][0].params).toEqual({
      expectedMapVersion: '1',
      expectedActivityId: '20',
      expectedActivityVersion: '9007199254740993',
    });
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(onSnapshot.mock.calls[0][0].mapVersion).toBe('3');
  });

  it.each([
    ['101', '10', true],
    ['101', '20', false],
    ['10', '1', false],
    ['1', undefined, false],
  ] as const)(
    'uses activity locking only for moves inside one activity (%s to %s)',
    async (id, parentId, scoped) => {
      await initialMap();
      api.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(map(2));
      await syncMoveBlock(id, 0, parentId);
      expect(api.mock.calls[0][0].data).toEqual({
        position: 0,
        parentId,
        expectedMapVersion: '1',
        ...(scoped && {
          expectedActivityId: '10',
          expectedActivityVersion: '1',
        }),
      });
    },
  );

  it('notifies the recovery handler before replacing a conflicting edit', async () => {
    await initialMap();
    api
      .mockRejectedValueOnce(failure(409, 'EXPERIENCE_MAP4093'))
      .mockResolvedValueOnce(map(2));
    syncUpdateContent('101', 'edit');
    await refreshCommittedMap(commit);
    expect(api.mock.calls[0][0].data).toMatchObject({
      expectedActivityId: '10',
      expectedActivityVersion: '1',
    });
    expect(onError).toHaveBeenCalledBefore(onSnapshot);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('never writes a guest edit or refreshes a guest map on a late commit', async () => {
    setExperienceMapGuestMode(true);
    await syncDeleteBlocks(['10']);
    await refreshCommittedMap(commit);
    expect(api).not.toHaveBeenCalled();
  });
});

describe('activity scoped revert', () => {
  it('rechecks an earlier save once even if the map version stays the same', async () => {
    await initialMap();
    api.mockResolvedValueOnce(map(1));
    await Promise.all([
      refreshRevertEligibility('10', 'guide'),
      refreshRevertEligibility('10', 'guide'),
    ]);
    expect(api).toHaveBeenCalledTimes(1);
    expect(
      onSnapshot.mock.calls[0][0].activityMetaById['10'].revertibleRequestId,
    ).toBe('turn-a');
    api.mockResolvedValueOnce(map(1, null));
    await refreshRevertEligibility('10', 'later');
    expect(
      onSnapshot.mock.calls[1][0].activityMetaById['10'].revertibleRequestId,
    ).toBeNull();
    await expect(revertAgentCommit('10', 'turn-a')).rejects.toThrow();
    await refreshRevertEligibility('10', 'ordinary');
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('skips a redundant eligibility read after the new commit or a queued refresh', async () => {
    await initialMap();
    await refreshRevertEligibility('10', 'turn-a');
    await refreshRevertEligibility('30', 'ordinary');
    expect(api).not.toHaveBeenCalled();
    api.mockResolvedValueOnce(map(2, 'new'));
    await Promise.all([
      refreshCommittedMap({ request_id: 'new', map_version: 2 }),
      refreshRevertEligibility('10', 'new'),
    ]);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('only retries the GET when the revert succeeded but its refresh failed', async () => {
    await initialMap();
    api
      .mockResolvedValueOnce(
        ok({
          activity_id: '10',
          reverted_request_id: 'turn-a',
          activity_version: 2,
          map_version: 2,
        }),
      )
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(map(2, null));
    await expect(revertAgentCommit('10', 'turn-a')).rejects.toThrow('offline');
    await revertAgentCommit('10', 'turn-a');
    expect(api.mock.calls.map(([call]) => call.method)).toEqual([
      'POST',
      'GET',
      'GET',
    ]);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
  });

  it('uses activity metadata instead of the latest global request and refreshes the tree once', async () => {
    await initialMap();
    await expect(revertAgentCommit('10', 'turn-b')).rejects.toThrow();
    expect(api).not.toHaveBeenCalled();
    api
      .mockResolvedValueOnce(
        ok({
          activity_id: '10',
          reverted_request_id: 'turn-a',
          activity_version: 2,
          map_version: 2,
        }),
      )
      .mockResolvedValueOnce(map(2, null));
    await revertAgentCommit('10', 'turn-a');
    await expect(revertAgentCommit('10', 'turn-a')).rejects.toThrow();
    expect(api).toHaveBeenCalledTimes(2);
    expect(api.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/experience-map/revert',
      data: { activity_id: '10', request_id: 'turn-a' },
    });
    const snapshot = onSnapshot.mock.calls[0][0];
    expect(snapshot.activityMetaById['10']).toEqual({
      activityVersion: '2',
      revertibleRequestId: null,
    });
    expect(snapshot.activityMetaById['20'].revertibleRequestId).toBe('turn-b');
    expect(snapshot.experiences[0].blocks[0].text).toBe('v2');
  });
  it('does not submit a revert for a locked activity', async () => {
    await initialMap();
    useAgentStatusStore.getState().start('10', 'busy');
    await expect(revertAgentCommit('10', 'turn-a')).rejects.toThrow();
    expect(api).not.toHaveBeenCalled();
  });

  it('refreshes statuses and reloads the tree after an edit conflicts with an agent', async () => {
    await initialMap();
    const refresh = vi.spyOn(queryClient, 'invalidateQueries');
    api
      .mockRejectedValueOnce(failure(409, 'EXPERIENCE_MAP4094'))
      .mockResolvedValueOnce(map(2));
    await syncDeleteBlocks(['10']);
    expect(refresh).toHaveBeenCalledWith({
      queryKey: getExperienceMapAiControllerGetActivityStatusesQueryKey(),
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
  });

  it.each([
    [409, 'EXPERIENCE_MAP4093'],
    [409, 'EXPERIENCE_MAP4094'],
    [410, 'EXPIRED'],
  ] as const)(
    'refreshes metadata without reporting success after %s %s',
    async (status, code) => {
      const refresh = vi.spyOn(queryClient, 'invalidateQueries');
      await initialMap();
      api
        .mockRejectedValueOnce(failure(status, code))
        .mockResolvedValueOnce(map(2, null));
      await expect(revertAgentCommit('10', 'turn-a')).rejects.toMatchObject({
        message: '서버 안내',
        info: { status, code },
      });
      expect(refresh).toHaveBeenCalledTimes(
        code === 'EXPERIENCE_MAP4094' ? 1 : 0,
      );
      expect(api).toHaveBeenCalledTimes(2);
      expect(
        onSnapshot.mock.calls[0][0].activityMetaById['10'].revertibleRequestId,
      ).toBeNull();
      expect(onError).not.toHaveBeenCalled();
    },
  );
});
