import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { useAgentStatusStore } from '../model/agentStatusStore';
import * as sync from './experienceMapSync';
import {
  agentDraftKey,
  importGuestDraft,
  saveGuestAgentDraft,
} from './guestAgentDraft';
import { readGuestDraft } from './guestDraft';

vi.mock('@/lib/axios', () => ({ customInstance: vi.fn() }));

const activity = {
  id: 'e_local',
  groupId: 'g_local',
  name: '같은 이름',
  blocks: [],
};
const draft = {
  groups: [],
  experiences: [activity],
  agent: { activityId: activity.id, text: '작성 중인 요청' },
};

beforeEach(() => {
  useAuthStore.setState({ accessToken: 'logged-in', sessionVersion: 1 });
  useExperienceListStore.setState({
    experiences: ['10', '20'].map((id) => ({ ...activity, id })),
  });
  vi.spyOn(sync, 'syncImportGuestDraft').mockResolvedValue();
  vi.spyOn(sync, 'resolveSyncedId').mockReturnValue('20');
});

afterEach(() => {
  queryClient.clear();
  useAgentStatusStore.getState().reset();
  useAuthStore.setState(useAuthStore.getInitialState(), true);
  useExperienceListStore.setState(
    useExperienceListStore.getInitialState(),
    true,
  );
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('비로그인 에이전트 초안', () => {
  it('로그인 후 같은 이름의 기존 활동 대신 새로 생성된 활동으로만 복귀한다', async () => {
    await importGuestDraft(draft);
    expect(useAgentStatusStore.getState().requestedChatId).toBe('20');
    expect(queryClient.getQueryData(agentDraftKey(1, '10'))).toBeUndefined();
    expect(queryClient.getQueryData(agentDraftKey(1, '20'))).toEqual({
      text: draft.agent.text,
      files: [],
    });
  });

  it.each([activity.id, '30'])(
    '맵에 매핑된 대상이 없으면 복원하지 않는다 (%s)',
    async (id) => {
      vi.mocked(sync.resolveSyncedId).mockReturnValue(id);
      await importGuestDraft(draft);
      expect(useAgentStatusStore.getState().requestedChatId).toBeNull();
      expect(queryClient.getQueryData(agentDraftKey(1, id))).toBeUndefined();
    },
  );

  it('활동을 생성하던 중 로그인 세션이 변경되면 전송 초안을 버린다', async () => {
    const importing = importGuestDraft(draft);
    useAuthStore.setState({ sessionVersion: 2 });
    await importing;
    expect(useAgentStatusStore.getState().requestedChatId).toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('파일 저장소가 차단되어도 텍스트는 복원하고 파일 실패를 구분한다', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    vi.stubGlobal('indexedDB', undefined);
    useExperienceListStore.setState({ experiences: draft.experiences });
    await saveGuestAgentDraft(activity.id, draft.agent.text, [
      new File(['sample'], 'guest.md'),
    ]);
    const saved = readGuestDraft();
    expect(saved?.agent?.fileKey).toBeTruthy();
    expect(JSON.stringify(saved)).not.toContain('guest.md');
    useExperienceListStore.setState({
      experiences: [{ ...activity, id: '20' }],
    });
    await importGuestDraft(saved!);
    expect(queryClient.getQueryData(agentDraftKey(1, '20'))).toEqual({
      text: draft.agent.text,
      files: null,
    });
  });
});
