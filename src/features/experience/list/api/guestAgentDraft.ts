import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/store/useAuthStore';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import { useAgentStatusStore } from '../model/agentStatusStore';
import { resolveSyncedId, syncImportGuestDraft } from './experienceMapSync';
import { readGuestDraft, saveGuestDraft, type GuestDraft } from './guestDraft';

const FILES = 'files';
const MAX_AGE = 30 * 60 * 1000;

// OAuth 이동 중에만 File을 보존한다. 탭의 sessionStorage에는 임의 키만 기록하고
// 복귀 시 읽기와 삭제를 같은 트랜잭션에서 처리한다.
async function guestFiles(key: string, files?: File[]) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('folioo-guest-agent', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(FILES);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<File[] | null>((resolve, reject) => {
      const tx = db.transaction(FILES, 'readwrite');
      const store = tx.objectStore(FILES);
      // 로그인 중 탭을 닫고 돌아오지 않은 경우 다음 접근 시 만료 파일을 정리한다.
      store.delete(IDBKeyRange.upperBound(String(Date.now() - MAX_AGE)));
      const read = files ? null : store.get(key);
      if (files) store.put(files, key);
      else store.delete(key);
      tx.oncomplete = () => resolve(read?.result ?? null);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveGuestAgentDraft(
  activityId: string,
  text: string,
  files: File[],
) {
  const { groups, experiences } = useExperienceListStore.getState();
  const previous = readGuestDraft()?.agent?.fileKey;
  if (previous) void guestFiles(previous).catch(() => null);
  const fileKey = files.length
    ? `${Date.now()}:${crypto.randomUUID()}`
    : undefined;
  const saved = saveGuestDraft({
    groups,
    experiences,
    agent: { activityId, text, fileKey },
  });
  // 저장소를 사용할 수 없어도 로그인은 진행하고 복귀 후 업로드 오류를 알린다.
  if (saved && fileKey) await guestFiles(fileKey, files).catch(() => null);
}

export type ReturningAgentDraft = { text: string; files: File[] | null };

export const agentDraftKey = (session: number, activityId?: string) =>
  ['experience-agent-draft', session, activityId] as const;

export async function importGuestDraft(draft: GuestDraft) {
  const { sessionVersion } = useAuthStore.getState();
  const { agent } = draft;
  const [, files] = await Promise.all([
    syncImportGuestDraft(draft),
    agent?.fileKey ? guestFiles(agent.fileKey).catch(() => null) : [],
  ]);
  if (!agent || sessionVersion !== useAuthStore.getState().sessionVersion)
    return;
  // 같은 이름의 기존 활동에는 절대 복원하지 않는다.
  const id = resolveSyncedId(agent.activityId);
  if (
    id === agent.activityId ||
    !useExperienceListStore
      .getState()
      .experiences.some((item) => item.id === id)
  )
    return;
  queryClient.setQueryData<ReturningAgentDraft>(
    agentDraftKey(sessionVersion, id),
    {
      text: agent.text,
      files,
    },
  );
  useAgentStatusStore.setState({ requestedChatId: id });
}
