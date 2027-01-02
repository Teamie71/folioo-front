import { afterEach, describe, expect, it, vi } from 'vitest';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { setExperienceMapGuestMode } from '../api/experienceMapSync';
import { isActivityLocked, useAgentStatusStore } from './agentStatusStore';

vi.mock('@/lib/axios', () => ({ customInstance: vi.fn() }));
const agent = useAgentStatusStore.getState;
const list = useExperienceListStore.getState;
const running = {
  block_id: '10',
  request_id: 'a',
  status: 'running',
  seen: false,
} as const;

afterEach(() => {
  agent().reset();
  useExperienceListStore.setState(
    useExperienceListStore.getInitialState(),
    true,
  );
  setExperienceMapGuestMode(false);
});

describe('활동별 AI 처리 상태', () => {
  it('새 요청 완료 시 해당 활동의 이전 되돌리기만 재조회 전까지 숨긴다', () => {
    const activityMetaById = {
      '10': { activityVersion: '1', revertibleRequestId: 'saved' },
      '20': { activityVersion: '2', revertibleRequestId: 'other' },
    };
    useExperienceListStore.setState({ activityMetaById });
    list().invalidatePreviousRevert('10', 'saved');
    expect(list().activityMetaById).toBe(activityMetaById);
    list().invalidatePreviousRevert('10', 'guide');
    expect(list().activityMetaById['10']).toEqual({
      activityVersion: '1',
      revertibleRequestId: null,
    });
    expect(list().activityMetaById['20']).toBe(activityMetaById['20']);
    expect(activityMetaById['10'].revertibleRequestId).toBe('saved');
  });

  it('실패한 활동의 초안을 다른 활동과 분리하고 세션 초기화 시 제거한다', () => {
    agent().setTextDraft('10', '거절된 질문');
    agent().start('10', 'a');
    agent().finish('10', 'a', 'error');
    agent().setTextDraft('20', '다른 질문');
    agent().acknowledge('10', 'a');
    expect(agent().textDrafts['10']).toBe('거절된 질문');
    agent().setTextDraft('10', '');
    expect(agent().textDrafts).toEqual({ '20': '다른 질문' });
    agent().reset();
    expect(agent().textDrafts).toEqual({});
  });

  it('티켓 발급 중과 선택 대기 중에는 같은 활동의 중복 전송만 막는다', () => {
    expect(agent().reserve('10')).toBe(true);
    expect(agent().reserve('10')).toBe(false);
    expect(agent().reserve('20')).toBe(true);
    agent().start('10', 'a');
    agent().release('10');
    expect(agent().reserve('20')).toBe(false);
    agent().release('20');
    agent().setSelection('10', 'a', 'card');
    expect(agent().reserve('10')).toBe(false);
    expect(agent().reserve('20')).toBe(true);
    expect(agent().byExperienceId['10'].selectionId).toBe('card');
  });
  it('중지 접수 직후 편집 및 전송을 허용하고 늦은 실행 상태는 무시한다', () => {
    agent().start('10', 'a');
    agent().setSelection('10', 'a', 'card');
    agent().acceptStop('10', 'a');
    agent().syncFromServer([running]);
    expect(isActivityLocked('10')).toBe(false);
    expect(agent().reserve('10')).toBe(true);
    agent().resolveStop('10', 'a', 'cancelled');
    agent().syncFromServer([running]);
    expect(agent().byExperienceId).toEqual({});
    expect(agent().pendingStopIds).toEqual({});
  });
  it('중지 접수보다 저장이 앞섰다면 해당 활동의 완료를 표시한다', () => {
    agent().start('10', 'a');
    agent().acceptStop('10', 'a');
    agent().resolveStop('10', 'a', 'success');
    expect(agent().byExperienceId['10']).toEqual({
      kind: 'success',
      requestId: 'a',
    });
    expect(agent().pendingStopIds).toEqual({});
  });
  it.each(['success', 'cancelled'] as const)(
    '이전 중지의 늦은 %s 결과가 새 요청을 덮어쓰지 않는다',
    (kind) => {
      agent().start('10', 'a');
      agent().acceptStop('10', 'a');
      agent().start('10', 'b');
      agent().setSelection('10', 'b', 'next');
      agent().acceptStop('10', 'a');
      agent().resolveStop('10', 'a', kind);
      agent().syncFromServer([running]);
      expect(agent().byExperienceId['10']).toEqual({
        kind: 'working',
        requestId: 'b',
        selectionId: 'next',
      });
    },
  );
  it('선택 대기와 완료, 미확인 실패를 다른 활동에 섞지 않는다', () => {
    const failed = {
      ...running,
      block_id: '20',
      request_id: 'b',
      status: 'failed',
    } as const;
    agent().syncFromServer([running, failed]);
    agent().setSelection('10', 'a', 'card');
    agent().setSelection('10', 'old', 'other');
    agent().syncFromServer([running, failed]);
    expect(agent().byExperienceId['10'].selectionId).toBe('card');
    expect(isActivityLocked('10')).toBe(true);
    expect(isActivityLocked('20')).toBe(false);
    agent().syncFromServer([{ ...running, status: 'completed' }, failed]);
    expect(agent().byExperienceId).toEqual({
      '10': { kind: 'success', requestId: 'a' },
      '20': { kind: 'error', requestId: 'b' },
    });
    agent().acknowledge('10', 'a');
    agent().syncFromServer([
      { ...running, status: 'completed' },
      { ...failed, seen: true },
    ]);
    expect(agent().byExperienceId).toEqual({});
  });
  it('이전 GET과 이전 SSE 종료가 새 요청을 덮어쓰지 않는다', () => {
    agent().syncFromServer([running]);
    const before = agent().byExperienceId;
    agent().start('10', 'b');
    agent().syncFromServer([{ ...running, status: 'completed' }], before);
    agent().finish('10', 'a', 'error');
    agent().syncFromServer([]);
    expect(agent().byExperienceId['10']).toEqual({
      kind: 'working',
      requestId: 'b',
    });
    agent().finish('10', 'b', 'success');
    agent().syncFromServer([{ ...running, request_id: 'b' }]);
    expect(agent().byExperienceId['10'].kind).toBe('success');
  });
  it('중지 후 늦은 running과 확인 응답을 무시하고 같은 ID의 명시적인 재시도를 허용한다', () => {
    agent().start('10', 'a');
    agent().syncFromServer([{ ...running, status: 'cancelled' }]);
    agent().syncFromServer([running]);
    expect(agent().byExperienceId).toEqual({});
    agent().start('10', 'a');
    agent().acknowledge('10', 'a');
    expect(isActivityLocked('10')).toBe(true);
  });
  it('조회 실패와 확정 중지를 구분해 서버에서 실행 중인 요청을 복구한다', () => {
    agent().start('10', 'a');
    agent().clear('10');
    agent().syncFromServer([running]);
    expect(isActivityLocked('10')).toBe(true);
    agent().clear('10', 'cancelled');
    agent().syncFromServer([running]);
    expect(isActivityLocked('10')).toBe(false);
  });
  it('이전 세션에서 진행하던 상태와 열려던 채팅을 초기화한다', () => {
    agent().start('10', 'a');
    useAgentStatusStore.setState({ viewingId: '20', requestedChatId: '10' });
    agent().reset();
    expect(agent()).toMatchObject({
      byExperienceId: {},
      viewingId: null,
      requestedChatId: null,
    });
  });
});

describe('활동 편집 제한', () => {
  function setup() {
    setExperienceMapGuestMode(true);
    useExperienceListStore.setState({
      experiences: ['10', '20'].map((id) => ({
        id,
        name: id,
        groupId: '1',
        blocks: [
          {
            id: id + '1',
            text: '원본',
            kind: 'free',
            editable: true,
            children: [],
          },
        ],
      })),
    });
  }
  it('조회와 다른 활동의 변경은 알림을 띄우지 않고 실제 편집 시도만 한 번 알린다', () => {
    setup();
    agent().start('10', 'a');
    expect(isActivityLocked('10')).toBe(true);
    list().moveExperienceToGroup('20', '2');
    list().renameExperience('20', '다른 활동');
    expect(agent().blockedEdit).toBeNull();
    list().renameExperience('10', '차단');
    const notice = agent().blockedEdit;
    expect(notice?.id).toBe('10');
    expect(notice?.status).toBe(agent().byExperienceId['10']);
    list().deleteBlock('10', '101');
    expect(agent().blockedEdit).toBe(notice);
    agent().reset();
    expect(agent().blockedEdit).toBeNull();
  });
  it('선택 대기 중 삭제 모달을 차단하고 중지 후에는 편집을 허용한다', () => {
    setup();
    agent().syncFromServer([running]);
    agent().setSelection('10', 'a', 'card');
    const modal = list().modal;
    list().openModal({ type: 'experience-delete', experienceId: '10' });
    expect(list().modal).toBe(modal);
    expect(agent().blockedEdit?.status.selectionId).toBe('card');
    agent().syncFromServer([running]);
    expect(agent().blockedEdit?.status).toBe(agent().byExperienceId['10']);
    agent().clear('10', 'cancelled');
    list().renameExperience('10', '허용');
    expect(list().experiences[0].name).toBe('허용');
    agent().start('10', 'a');
    expect(agent().blockedEdit?.status).not.toBe(agent().byExperienceId['10']);
  });
  it('작업 중인 활동의 직접 변경과 선택 삭제, 그룹 이동을 차단하고 다른 활동 편집은 허용한다', () => {
    setup();
    agent().start('10', 'a');
    const original = list().experiences[0];
    list().renameExperience('10', '수정');
    list().updateBlockText('10', '101', '수정');
    list().deleteBlock('10', '101');
    list().deleteExperience('10');
    list().setBlockSelection(['e:10', 'b:10:101', 'e:20'], true);
    expect(list().selectedBlockIds).toEqual({ 'e:20': true });
    expect(list().experiences[0]).toBe(original);
    list().moveExperienceToGroup('10', '2');
    list().renameExperience('20', '허용');
    expect(list().experiences[0].groupId).toBe('1');
    expect(list().experiences[1].name).toBe('허용');
    agent().clear('10');
    list().renameExperience('10', '해제');
    expect(list().experiences[0].name).toBe('해제');
  });
  it('선택 대기 중인 활동이 속한 그룹의 삭제를 막고 종료 후에는 미분류로 이동한다', () => {
    setup();
    useExperienceListStore.setState({
      groups: [
        { id: '1', name: '테스트', isUnclassified: false },
        { id: '2', name: '미분류', isUnclassified: true },
      ],
    });
    list().setBlockSelection(['g:1'], true);
    agent().start('10', 'a');
    agent().setSelection('10', 'a', 'card');
    list().openModal({ type: 'group-delete', groupId: '1' });
    expect(list().modal).toBeNull();
    expect(agent().blockedEdit?.id).toBe('10');
    list().deleteSelectedBlocks();
    expect(list().groups).toHaveLength(2);
    list().cancelBlockSelection();
    list().setBlockSelection(['g:1'], true);
    expect(list().selectedBlockIds).toEqual({});
    list().deleteGroup('1');
    expect(list().experiences[0].groupId).toBe('1');
    expect(list().groups).toHaveLength(2);
    agent().finish('10', 'a', 'success');
    list().deleteGroup('1');
    expect(list().experiences[0]).toMatchObject({ id: '10', groupId: '2' });
    expect(list().groups).toHaveLength(1);
  });
  it('드래그 대상이 그룹이든 다른 그룹의 활동이든 그룹 이동을 막는다', () => {
    setup();
    list().moveExperienceToGroup('20', '2');
    agent().start('10', 'a');
    const original = list().experiences;
    list().reorderExperience('10', { kind: 'group', id: '2' });
    list().reorderExperience('10', {
      kind: 'experience',
      id: '20',
      place: 'after',
    });
    expect(list().experiences).toBe(original);
    expect(agent().blockedEdit?.id).toBe('10');
  });
  it('그룹 이동을 실행 취소하거나 다시 실행할 때도 해당 활동의 잠금을 확인한다', () => {
    setup();
    list().moveExperienceToGroup('10', '2');
    agent().start('10', 'a');
    list().undo();
    expect(list().experiences[0].groupId).toBe('2');
    agent().clear('10');
    list().undo();
    agent().start('10', 'b');
    list().redo();
    expect(list().experiences[0].groupId).toBe('1');
  });
  it('잠금 전에 선택한 블록의 삭제와 실행 취소·다시 실행 경로도 보호한다', () => {
    setup();
    list().renameExperience('10', '변경');
    list().setBlockSelection(['b:10:101'], true);
    agent().start('10', 'a');
    list().deleteSelectedBlocks();
    list().undo();
    expect(list().experiences[0]).toMatchObject({
      name: '변경',
      blocks: [{ text: '원본' }],
    });
    agent().clear('10');
    list().undo();
    agent().start('10', 'b');
    list().redo();
    expect(list().experiences[0].name).toBe('10');
  });
});
