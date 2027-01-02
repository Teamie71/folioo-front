import type { SyntheticEvent } from 'react';
import { create } from 'zustand/react';
import type { ActivityStatusResDTO } from '@/api/models/activityStatusResDTO';

export const AGENT_BUSY_MESSAGE =
  '현재 작업 중인 에이전트가 있어요. 작업이 완료되면 다시 시도해주세요.';

export type AgentStatus = {
  kind: 'working' | 'success' | 'error';
  requestId: string;
  // BE는 선택 대기도 running으로 내려준다. 카드 식별자는 AI 응답에서만 얻는다.
  selectionId?: string;
};

type Statuses = Record<string, AgentStatus>;

type AgentStatusState = {
  byExperienceId: Statuses;
  textDrafts: Record<string, string>;
  setTextDraft: (id: string, text: string) => void;
  acknowledgedRequestIds: Record<string, string>;
  locallyStartedRequestIds: Record<string, string>;
  reservedExperienceIds: ReadonlySet<string>;
  pendingStopIds: Record<string, string>;
  blockedEdit: { id: string; status: AgentStatus } | null;
  viewingId: string | null;
  requestedChatId: string | null;
  mobileChatId: string | null;
  reset: () => void;
  reserve: (experienceId: string) => boolean;
  release: (experienceId: string) => void;
  start: (experienceId: string, requestId: string) => void;
  acceptStop: (id: string, requestId: string) => void;
  resolveStop: (
    id: string,
    requestId: string,
    kind: 'success' | 'error' | 'cancelled',
  ) => void;
  setSelection: (id: string, requestId: string, selectionId?: string) => void;
  finish: (
    experienceId: string,
    requestId: string,
    kind: 'success' | 'error',
  ) => void;
  clear: (experienceId: string, reason?: 'seen' | 'cancelled') => void;
  acknowledge: (experienceId: string, requestId: string) => void;
  syncFromServer: (
    statuses: ActivityStatusResDTO[],
    atFetch?: Statuses,
  ) => void;
};

const initial = () => ({
  byExperienceId: {},
  textDrafts: {},
  acknowledgedRequestIds: {},
  locallyStartedRequestIds: {},
  reservedExperienceIds: new Set<string>(),
  pendingStopIds: {},
  blockedEdit: null,
  viewingId: null,
  requestedChatId: null,
  mobileChatId: null,
});

export const useAgentStatusStore = create<AgentStatusState>((set, get) => ({
  ...initial(),
  reset: () => set(initial()),
  setTextDraft: (id, text) =>
    set((state) => {
      const textDrafts = { ...state.textDrafts };
      if (text) textDrafts[id] = text;
      else delete textDrafts[id];
      return { textDrafts };
    }),
  reserve: (experienceId) => {
    const { reservedExperienceIds, byExperienceId } = get();
    if (
      reservedExperienceIds.has(experienceId) ||
      byExperienceId[experienceId]?.kind === 'working'
    )
      return false;
    set({
      reservedExperienceIds: new Set(reservedExperienceIds).add(experienceId),
    });
    return true;
  },
  release: (experienceId) =>
    set((state) => {
      const reservedExperienceIds = new Set(state.reservedExperienceIds);
      reservedExperienceIds.delete(experienceId);
      return { reservedExperienceIds };
    }),
  start: (id, requestId) => {
    set((state) => {
      const acknowledgedRequestIds = { ...state.acknowledgedRequestIds };
      const pendingStopIds = { ...state.pendingStopIds };
      if (pendingStopIds[id]) acknowledgedRequestIds[id] = pendingStopIds[id];
      if (acknowledgedRequestIds[id] === requestId)
        delete acknowledgedRequestIds[id];
      delete pendingStopIds[id];
      return {
        acknowledgedRequestIds,
        pendingStopIds,
        locallyStartedRequestIds: {
          ...state.locallyStartedRequestIds,
          [id]: requestId,
        },
        byExperienceId: {
          ...state.byExperienceId,
          [id]: { kind: 'working', requestId },
        },
      };
    });
  },
  // 204는 중지 접수다. 해당 활동을 바로 풀되 늦은 running 응답에는 다시 잠그지 않는다.
  acceptStop: (id, requestId) =>
    set((state) => {
      const current = state.byExperienceId[id];
      if (current?.requestId !== requestId || current.kind !== 'working')
        return state;
      const byExperienceId = { ...state.byExperienceId };
      const locallyStartedRequestIds = { ...state.locallyStartedRequestIds };
      delete byExperienceId[id];
      delete locallyStartedRequestIds[id];
      return {
        byExperienceId,
        locallyStartedRequestIds,
        pendingStopIds: { ...state.pendingStopIds, [id]: requestId },
      };
    }),
  resolveStop: (id, requestId, kind) =>
    set((state) => {
      if (state.pendingStopIds[id] !== requestId) return state;
      const pendingStopIds = { ...state.pendingStopIds };
      delete pendingStopIds[id];
      if (state.byExperienceId[id]) return { pendingStopIds };
      return kind === 'cancelled'
        ? {
            pendingStopIds,
            acknowledgedRequestIds: {
              ...state.acknowledgedRequestIds,
              [id]: requestId,
            },
          }
        : {
            pendingStopIds,
            byExperienceId: {
              ...state.byExperienceId,
              [id]: { kind, requestId },
            },
          };
    }),
  setSelection: (id, requestId, selectionId) =>
    set((state) => {
      const current = state.byExperienceId[id];
      if (
        current?.kind !== 'working' ||
        current.requestId !== requestId ||
        current.selectionId === selectionId
      )
        return state;
      return {
        byExperienceId: {
          ...state.byExperienceId,
          [id]: { ...current, selectionId },
        },
      };
    }),
  finish: (id, requestId, kind) =>
    set((state) => {
      const current = state.byExperienceId[id];
      if (current?.kind !== 'working' || current.requestId !== requestId)
        return state;
      const local = { ...state.locallyStartedRequestIds };
      delete local[id];
      return {
        byExperienceId: { ...state.byExperienceId, [id]: { kind, requestId } },
        locallyStartedRequestIds: local,
      };
    }),
  clear: (id, reason) =>
    set((state) => {
      const current = state.byExperienceId[id];
      if (!current) return state;
      const next = { ...state.byExperienceId };
      const local = { ...state.locallyStartedRequestIds };
      delete next[id];
      delete local[id];
      return {
        byExperienceId: next,
        locallyStartedRequestIds: local,
        // 조회 실패로 로컬 표시만 해제한 경우에는 다음 조회에서 다시 복구할 수 있다.
        acknowledgedRequestIds: reason
          ? { ...state.acknowledgedRequestIds, [id]: current.requestId }
          : state.acknowledgedRequestIds,
      };
    }),
  acknowledge: (id, requestId) => {
    const current = get().byExperienceId[id];
    if (current?.kind !== 'working' && current?.requestId === requestId)
      get().clear(id, 'seen');
  },
  syncFromServer: (statuses, atFetch) =>
    set((state) => {
      const next = { ...state.byExperienceId };
      const local = { ...state.locallyStartedRequestIds };
      const seen = { ...state.acknowledgedRequestIds };
      const rows = new Map(statuses.map((row) => [row.block_id, row]));
      for (const id of new Set([...Object.keys(next), ...rows.keys()])) {
        const current = next[id];
        // GET 시작 이후 SSE, 중지, 재시도 또는 seen으로 바뀐 활동에는 늦은 응답을 적용하지 않는다.
        if (atFetch && atFetch[id] !== current) continue;
        const row = rows.get(id);
        if (local[id] && row?.request_id !== local[id]) continue;
        if (!row) {
          delete next[id];
          continue;
        }
        const requestId = row.request_id;
        if (seen[id] === requestId || state.pendingStopIds[id] === requestId)
          continue;
        delete local[id];
        if (
          current?.requestId === requestId &&
          current.kind !== 'working' &&
          row.status === 'running'
        )
          continue;
        if (row.status === 'running') {
          if (current?.requestId !== requestId)
            next[id] = { kind: 'working', requestId };
        } else if (row.seen || row.status === 'cancelled') {
          seen[id] = requestId;
          delete next[id];
        } else {
          const kind = row.status === 'completed' ? 'success' : 'error';
          if (current?.requestId !== requestId || current.kind !== kind)
            next[id] = { kind, requestId };
        }
      }
      return {
        byExperienceId: next,
        locallyStartedRequestIds: local,
        acknowledgedRequestIds: seen,
      };
    }),
}));

// 패널 전환이나 모바일 시트 닫기 후에도 미전송 입력을 해당 활동에만 복원한다.
export function useAgentTextDraft(id: string | undefined) {
  const input = useAgentStatusStore((s) => (id && s.textDrafts[id]) || '');
  const setTextDraft = useAgentStatusStore((s) => s.setTextDraft);
  return [
    input,
    (text: string) => {
      if (id) setTextDraft(id, text);
    },
  ] as const;
}

export function isActivityLocked(id: string | null | undefined) {
  return (
    !!id &&
    useAgentStatusStore.getState().byExperienceId[id]?.kind === 'working'
  );
}

/** 실제 편집 요청에만 사용한다. 조회·탐색 중에는 알림을 띄우지 않는다. */
export function blockActivityEdit(id: string | null | undefined) {
  if (!id) return false;
  const { byExperienceId, blockedEdit } = useAgentStatusStore.getState();
  const status = byExperienceId[id];
  if (status?.kind !== 'working') return false;
  if (blockedEdit?.status !== status)
    useAgentStatusStore.setState({ blockedEdit: { id, status } });
  return true;
}

// 편집 전용 버튼은 메뉴가 열리거나 드래그가 시작되기 전에 차단한다.
export function guardActivityEdit(id: string | undefined | null) {
  return (event: SyntheticEvent) => {
    if (!blockActivityEdit(id)) return;
    event.preventDefault();
    event.stopPropagation();
  };
}

export function useActivityLocked(id: string | null | undefined) {
  return useAgentStatusStore(
    (s) => !!id && s.byExperienceId[id]?.kind === 'working',
  );
}
