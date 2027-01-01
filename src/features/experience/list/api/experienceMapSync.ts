import { queryClient } from '@/lib/queryClient';
import { isActivityLocked } from '../model/agentStatusStore';
import {
  experienceMapAiControllerRevert,
  getExperienceMapAiControllerGetActivityStatusesQueryKey,
} from '@/api/endpoints/experiencemap-ai-integration/experiencemap-ai-integration';
import { agentHttpError, normalizeAgentError } from './experienceAgentError';
import type { ConfirmedCommit } from './experienceAgentTurn';
import { findBlock } from '../utils/blockTreeUtils';
import { BlockResDTOKind } from '@/api/models';
import type {
  CreateBlockReqDTOContent,
  CreateBlockReqDTOKind,
  RevertResDTO,
  UpdateBlockContentReqDTOContent,
} from '@/api/models';
import {
  experienceMapControllerCreateBlock,
  experienceMapControllerDeleteBlock,
  experienceMapControllerGetMap,
  experienceMapControllerMoveBlock,
  experienceMapControllerUpdateBlockContent,
} from '@/api/endpoints/experience-map/experience-map';
import {
  DTO_KIND_BY_SECTION,
  toContentPayload,
} from '@/features/experience/list/api/experienceMapKinds';
import {
  toListState,
  type ListStateFromServer,
} from '@/features/experience/list/api/experienceMapMapper';
import type {
  Block,
  Experience,
  Group,
} from '@/features/experience/list/types';

/**
 * 경험 맵 쓰기 동기화 계층.
 *
 * 모든 쓰기 API가 `expectedMapVersion`(낙관적 잠금)을 요구하고, 그 값은
 * GET /experience-map 으로만 읽을 수 있다. 그래서
 *
 *   1. 쓰기를 하나의 큐로 직렬화하고,
 *   2. 쓰기 직전에 항상 최신 mapVersion을 확보하며,
 *   3. 작업이 끝나면 맵을 다시 읽어 스토어를 서버 상태로 맞춘다.
 *
 * 3번 덕분에 낙관적으로 만든 임시 id도 서버 id로 자연스럽게 대체된다.
 * 아직 응답이 오지 않은 사이에 이어진 작업을 위해 임시 id → 서버 id 별칭을 따로 둔다.
 */

type SyncHandlers = {
  /** 서버에서 읽은 맵을 스토어에 반영한다. */
  onSnapshot: (snapshot: ListStateFromServer) => void;
  /** 요청 실패를 알린다. (스토어는 이후 서버 상태로 되돌려진다) */
  onError: (error: unknown) => void;
};

let handlers: SyncHandlers | null = null;
/**
 * 비로그인 모드.
 *
 * 화면설계서: 비로그인 사용자도 조회·편집 권한을 모두 갖지만
 * 수정 사항은 서버에 저장되지 않고 클라이언트에만 임시 유지된다.
 * 그래서 이 모드에서는 쓰기를 아예 서버로 보내지 않는다. (스토어의 낙관적 갱신만 남는다)
 */
let guestMode = false;
let queue: Promise<void> = Promise.resolve();
// 쓰기 중간에 읽은 버전과 실제 화면에 반영한 버전을 구분한다.
let writeBase: ListStateFromServer | null = null;
let appliedVersion: bigint | null = null;
// POST 성공 뒤 재조회만 실패하면 같은 작업을 다시 되돌리지 않는다.
let unreflectedRevert: RevertResDTO | null = null;
let generation = 0;
/** 큐에 남아 있는 작업 수. 0이 될 때만 화면을 서버 상태로 맞춘다. */
let pending = 0;
/** 낙관적으로 만든 임시 id → 서버가 돌려준 실제 블록 id */
const idAliases = new Map<string, string>();

export function configureExperienceMapSync(next: SyncHandlers) {
  handlers = next;
}

/** 비로그인 여부를 알린다. true인 동안에는 서버로 아무것도 쓰지 않는다. */
export function setExperienceMapGuestMode(next: boolean) {
  guestMode = next;
}

export function isExperienceMapGuestMode(): boolean {
  return guestMode;
}

/** 로그아웃·페이지 재진입 등으로 맵을 처음부터 다시 읽을 때 호출한다. */
export function resetExperienceMapSync() {
  queue = Promise.resolve();
  generation += 1;
  writeBase = null;
  appliedVersion = null;
  unreflectedRevert = null;
  pending = 0;
  idAliases.clear();
}

/**
 * 서버가 준 실패 사유를 읽을 수 있는 에러로 바꾼다.
 *
 * 공통 응답(CommonResponse)의 error.errorCode / reason이 실제 원인인데,
 * 그대로 두면 "Request failed with status code 400"만 남아 무엇이 잘못됐는지 알 수 없다.
 * 예) 블록 생성 실패 (kind=CONTENT, parentId=12) · HTTP 400 · BLOCK4001 · 해당 위치에 …
 */
function describeApiError(error: unknown, context: string): Error {
  const response = (
    error as { response?: { status?: number; data?: unknown } } | undefined
  )?.response;
  const detail = (
    response?.data as
      | { error?: { errorCode?: string; reason?: string } }
      | undefined
  )?.error;

  const parts = [context];
  if (response?.status) parts.push(`HTTP ${response.status}`);
  if (detail?.errorCode) parts.push(detail.errorCode);
  if (detail?.reason) parts.push(detail.reason);

  const wrapped = new Error(parts.join(' · '));
  wrapped.cause = error;
  return wrapped;
}

/** 임시 id로 시작된 작업이라도 서버 id로 바꿔서 요청한다. */
function serverId(clientId: string): string {
  let id = clientId;
  const visited = new Set<string>();
  while (idAliases.has(id)) {
    if (visited.has(id))
      throw new Error(`블록 ID 별칭이 순환합니다: ${clientId}`);
    visited.add(id);
    id = idAliases.get(id)!;
  }
  return id;
}

/** 낙관적으로 만든 임시 id가 서버 id로 바뀌었는지 확인한다. (선택 상태 유지용) */
export function resolveSyncedId(clientId: string): string {
  return serverId(clientId);
}

// 읽기·되돌리기도 기존 쓰기 큐에서 실행한다. 오류는 호출자에게 돌려주되 큐는 계속 진행한다.
function serialize<T>(run: () => Promise<T>) {
  const epoch = generation;
  const task = queue.then(() => {
    if (epoch !== generation) throw new DOMException('Map reset', 'AbortError');
    return run();
  });
  queue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

async function fetchMap(publish = false, minimumVersion?: number) {
  const epoch = generation;
  const response = await experienceMapControllerGetMap();
  if (epoch !== generation) throw new DOMException('Map reset', 'AbortError');
  if (!response.result || response.isSuccess === false)
    throw new Error('경험 맵 응답이 비어 있습니다.');

  const snapshot = toListState(response.result);
  const version = BigInt(snapshot.mapVersion);
  if (
    (appliedVersion !== null && version < appliedVersion) ||
    (unreflectedRevert && version < BigInt(unreflectedRevert.map_version)) ||
    (minimumVersion !== undefined && version < BigInt(minimumVersion))
  )
    throw new Error('경험 맵 버전이 최신 상태가 아닙니다.');

  // 조회 중 편집이 시작됐다면 화면과 해당 편집의 기준 버전을 덮어쓰지 않는다.
  if (publish && pending > 0) return snapshot;
  writeBase = snapshot;
  if (publish) {
    appliedVersion = version;
    unreflectedRevert = null;
    handlers?.onSnapshot(snapshot);
  }
  return snapshot;
}

// 한 활동 내부의 변경에만 활동 잠금을 함께 보낸다. 그룹·활동 이동과 활동 간 이동은 맵 단위다.
function editVersions(
  snapshot: ListStateFromServer,
  target?: string,
  move?: { parentId?: string },
) {
  const map = { expectedMapVersion: snapshot.mapVersion };
  if (!target) return map;
  const id = serverId(target);
  const activity = snapshot.experiences.find(
    (e) => e.id === id || findBlock(e.blocks, id),
  );
  if (!activity) return map;
  if (move) {
    if (activity.id === id) return map;
    const parent = move.parentId && serverId(move.parentId);
    if (parent && parent !== activity.id && !findBlock(activity.blocks, parent))
      return map;
  }
  const version = snapshot.activityMetaById[activity.id]?.activityVersion;
  return version == null
    ? map
    : {
        ...map,
        expectedActivityId: activity.id,
        expectedActivityVersion: version,
      };
}

function refreshLockedStatus(code?: string) {
  if (code === 'EXPERIENCE_MAP4094')
    void queryClient.invalidateQueries({
      queryKey: getExperienceMapAiControllerGetActivityStatusesQueryKey(),
    });
}

async function write<T>(run: (snapshot: ListStateFromServer) => Promise<T>) {
  const epoch = generation;
  const snapshot = writeBase ?? (await fetchMap());
  writeBase = null;
  const response = await run(snapshot).catch((cause) => {
    if (epoch === generation)
      refreshLockedStatus(normalizeAgentError(cause).info.code);
    throw cause;
  });
  if (epoch !== generation) throw new DOMException('Map reset', 'AbortError');
  return response;
}

export function loadExperienceMap() {
  return serialize(() => fetchMap(true));
}

/** SSE, 요청 복구, 사이드바가 같은 저장을 보고해도 큐 실행 시 이미 반영된 버전은 건너뛴다. */
export function refreshCommittedMap(commit: ConfirmedCommit) {
  return serialize(async () => {
    if (guestMode || pending > 0) return;
    if (appliedVersion !== null && appliedVersion >= BigInt(commit.map_version))
      return;
    await fetchMap(true, commit.map_version);
  });
}

// 저장 없는 답변 뒤에는 맵 버전이 같아도 이전 작업의 되돌리기 가능 여부가 달라질 수 있다.
export async function refreshRevertEligibility(
  activityId: string,
  requestId: string,
) {
  const snapshot = writeBase;
  const previousId =
    snapshot?.activityMetaById[activityId]?.revertibleRequestId;
  if (!previousId || previousId === requestId) return;
  return serialize(async () => {
    // 다른 조회나 편집이 이미 최신 활동 정보를 반영했다면 다시 읽지 않는다.
    if (guestMode || pending > 0 || writeBase !== snapshot) return;
    await fetchMap(true);
  });
}

export function revertAgentCommit(activityId: string, requestId: string) {
  return serialize(async () => {
    if (guestMode) throw new Error('되돌릴 수 없는 요청입니다.');
    const previous = unreflectedRevert;
    const base = writeBase ?? (await fetchMap(true));
    if (
      previous?.activity_id === activityId &&
      previous.reverted_request_id === requestId
    )
      return;
    if (
      isActivityLocked(activityId) ||
      base.activityMetaById[activityId]?.revertibleRequestId !== requestId
    )
      throw new Error('되돌릴 수 없는 요청입니다.');
    const epoch = generation;
    const response = await experienceMapAiControllerRevert({
      activity_id: activityId,
      request_id: requestId,
    }).catch(async (cause) => {
      const error = normalizeAgentError(cause);
      if (epoch === generation) refreshLockedStatus(error.info.code);
      // 버전 충돌·잠금·만료 후 서버의 최신 되돌리기 가능 여부를 다시 확인한다.
      if (
        epoch === generation &&
        (error.info.status === 409 || error.info.status === 410)
      )
        await fetchMap(true).catch(() => undefined);
      throw error;
    });
    if (epoch !== generation) return;
    const result = response.result;
    if (
      response.isSuccess === false ||
      result?.activity_id !== activityId ||
      result.reverted_request_id !== requestId
    )
      throw agentHttpError(200, response);
    writeBase = null;
    unreflectedRevert = result;
    await fetchMap(true);
  });
}

function enqueue(run: () => Promise<void>): Promise<void> {
  if (guestMode) return Promise.resolve();
  const epoch = generation;
  pending += 1;
  return serialize(async () => {
    try {
      await run();
    } catch (error) {
      if (epoch === generation) handlers?.onError(error);
    } finally {
      if (epoch === generation) pending -= 1;
    }
    // 마지막 작업의 재조회로 임시 블록과 AI 변경을 함께 반영한다.
    // 뒤따르는 편집이 임시 ID를 사용할 수 있어 별칭은 초기화 시에만 비운다.
    if (epoch === generation && pending === 0) {
      try {
        await fetchMap(true);
      } catch (error) {
        if (epoch === generation) handlers?.onError(error);
      }
    }
  });
}

async function createBlock(params: {
  clientId: string;
  kind: CreateBlockReqDTOKind;
  parentId?: string;
  content: string | null;
}): Promise<string> {
  const parentId = params.parentId ? serverId(params.parentId) : undefined;
  const response = await write((snapshot) =>
    experienceMapControllerCreateBlock({
      kind: params.kind,
      ...(parentId ? { parentId } : {}),
      content: toContentPayload<CreateBlockReqDTOContent>(params.content),
      ...editVersions(snapshot, parentId),
    }),
  ).catch((error) => {
    throw describeApiError(
      error,
      `블록 생성 실패 (kind=${params.kind}, parentId=${parentId ?? '루트'})`,
    );
  });

  const created = response.result;
  if (!created?.id) throw new Error('블록 생성 응답에 id가 없습니다.');

  idAliases.set(params.clientId, created.id);
  return created.id;
}

async function moveBlockTo(
  blockId: string,
  position: number,
  parentId?: string,
) {
  await write((snapshot) =>
    experienceMapControllerMoveBlock(serverId(blockId), {
      ...(parentId ? { parentId: serverId(parentId) } : {}),
      position,
      ...editVersions(snapshot, blockId, { parentId }),
    }),
  ).catch((error) => {
    throw describeApiError(error, `블록 이동 실패 (blockId=${blockId})`);
  });
}

/**
 * 만들려는 블록의 서버 종류.
 *
 * 고정 섹션(상세정보·주요성과·담당업무·문제해결·배운 점)만 SECTION_*이고,
 * 나머지는 모두 CONTENT다. 섹션은 제목을 못 고치므로 editable로 구분한다.
 * (4~5단계 블록의 kind는 드롭다운 분기용 표시라 서버 종류와 무관하다)
 */
function createKindOf(block: Block): CreateBlockReqDTOKind {
  if (block.editable || block.kind === 'free') return BlockResDTOKind.CONTENT;
  return DTO_KIND_BY_SECTION[block.kind];
}

/**
 * 블록 하나와 그 하위 블록을 순서대로 만든다.
 *
 * 생성 API에는 위치 지정이 없어 항상 부모의 마지막에 붙는다.
 * 형제 사이에 끼워 넣어야 하면 만든 뒤 위치를 옮긴다.
 */
async function createSubtree(
  block: Block,
  parentClientId: string,
  position?: number,
) {
  await createBlock({
    clientId: block.id,
    kind: createKindOf(block),
    parentId: parentClientId,
    // 고정 섹션의 제목은 서버가 정한다.
    content: block.editable ? block.text || null : null,
  });

  if (position != null) await moveBlockTo(block.id, position);

  for (const child of block.children) {
    await createSubtree(child, block.id);
  }
}

/** 서버에 이미 있는 기본 템플릿에 비로그인 초안을 위치별로 병합한다. */
async function mergeDraftSubtree(draftBlock: Block, serverBlock: Block) {
  idAliases.set(draftBlock.id, serverBlock.id);

  if (draftBlock.editable && draftBlock.text !== serverBlock.text) {
    await write((snapshot) =>
      experienceMapControllerUpdateBlockContent(serverBlock.id, {
        content: toContentPayload<UpdateBlockContentReqDTOContent>(
          draftBlock.text,
        ),
        ...editVersions(snapshot, serverBlock.id),
      }),
    ).catch((error) => {
      throw describeApiError(
        error,
        `초안 블록 병합 실패 (blockId=${serverBlock.id})`,
      );
    });
  }

  for (const [index, draftChild] of draftBlock.children.entries()) {
    const serverChild = serverBlock.children[index];
    if (serverChild) {
      await mergeDraftSubtree(draftChild, serverChild);
    } else {
      await createSubtree(draftChild, serverBlock.id);
    }
  }
}

/* ------------------------------------------------------------------ *
 * 스토어에서 호출하는 작업들
 * ------------------------------------------------------------------ */

export function syncCreateGroup(clientId: string, name: string) {
  enqueue(() =>
    createBlock({
      clientId,
      kind: BlockResDTOKind.GROUP,
      content: name,
    }).then(() => undefined),
  );
}

export function syncCreateExperience(
  clientId: string,
  groupId: string,
  name: string,
) {
  // EXPERIENCE를 만들면 서버가 5종 SECTION을 함께 만든다.
  // 응답에는 포함되지 않으므로 enqueue의 맵 재조회로 받아온다.
  return enqueue(() =>
    createBlock({
      clientId,
      kind: BlockResDTOKind.EXPERIENCE,
      parentId: groupId,
      content: name,
    }).then(() => undefined),
  );
}

/** 활동/블록 하위에 블록(및 템플릿 하위 블록)을 만든다. */
export function syncCreateBlocks(
  parentId: string,
  blocks: Block[],
  startPosition?: number,
) {
  enqueue(async () => {
    for (const [index, block] of blocks.entries()) {
      await createSubtree(
        block,
        parentId,
        startPosition == null ? undefined : startPosition + index,
      );
    }
  });
}

export function syncUpdateContent(blockId: string, text: string) {
  enqueue(() =>
    write((snapshot) =>
      experienceMapControllerUpdateBlockContent(serverId(blockId), {
        content: toContentPayload<UpdateBlockContentReqDTOContent>(text),
        ...editVersions(snapshot, blockId),
      }),
    )
      .then(() => undefined)
      .catch((error) => {
        throw describeApiError(
          error,
          `블록 내용 수정 실패 (blockId=${blockId})`,
        );
      }),
  );
}

export function syncDeleteBlocks(blockIds: string[]) {
  return enqueue(async () => {
    for (const blockId of blockIds) {
      await write((snapshot) =>
        experienceMapControllerDeleteBlock(serverId(blockId), {
          ...editVersions(snapshot, blockId),
        }),
      ).catch((error) => {
        throw describeApiError(error, `블록 삭제 실패 (blockId=${blockId})`);
      });
    }
  });
}

/**
 * 비로그인 때 편집한 내용을 로그인 후 서버에 옮긴다. (화면설계서 "페이지 권한")
 *
 * 활동을 만들면 서버가 SECTION 5종을 함께 만들어 주므로, 임시로 갖고 있던 섹션은
 * 새로 만들지 않고 종류(kind)로 짝지어 그 아래에 하위 블록만 붙인다.
 */
export function syncImportGuestDraft(draft: {
  groups: Group[];
  experiences: Experience[];
}) {
  return enqueue(async () => {
    // 서버의 미분류 그룹으로 임시 미분류의 활동을 옮겨 붙인다.
    const serverState = await fetchMap();
    const serverUnclassifiedId = serverState.groups.find(
      (g) => g.isUnclassified,
    )?.id;

    for (const group of draft.groups) {
      if (group.isUnclassified) {
        if (serverUnclassifiedId) idAliases.set(group.id, serverUnclassifiedId);
        continue;
      }
      await createBlock({
        clientId: group.id,
        kind: BlockResDTOKind.GROUP,
        content: group.name,
      });
    }

    for (const experience of draft.experiences) {
      await createBlock({
        clientId: experience.id,
        kind: BlockResDTOKind.EXPERIENCE,
        parentId: experience.groupId,
        content: experience.name,
      });

      // 서버가 만들어 준 섹션을 받아 와야 그 아래에 블록을 붙일 수 있다.
      const afterCreate = await fetchMap();
      const created = afterCreate.experiences.find(
        (e) => e.id === serverId(experience.id),
      );
      if (!created) continue;

      for (const section of experience.blocks) {
        const target = created.blocks.find((b) => b.kind === section.kind);
        // 짝이 되는 섹션이 없으면(자유 블록 등) 활동 아래에 그대로 만든다.
        const parentId = target?.id ?? serverId(experience.id);
        if (!target) {
          await createSubtree(section, parentId);
          continue;
        }
        for (const [index, child] of section.children.entries()) {
          const serverChild = target.children[index];
          if (serverChild) {
            await mergeDraftSubtree(child, serverChild);
          } else {
            await createSubtree(child, target.id);
          }
        }
      }
    }
  });
}

export function syncMoveBlock(
  blockId: string,
  position: number,
  parentId?: string,
) {
  return enqueue(() => moveBlockTo(blockId, position, parentId));
}

type HistoryTree = { groups: Group[]; experiences: Experience[] };

type HistoryNode = {
  id: string;
  parentId?: string;
  position: number;
  text: string;
  type: 'group' | 'experience' | 'block';
  block?: Block;
  isUnclassified?: boolean;
};

function historyNodes(tree: HistoryTree): HistoryNode[] {
  const nodes: HistoryNode[] = tree.groups.map((group, position) => ({
    id: group.id,
    position,
    text: group.name,
    type: 'group',
    isUnclassified: group.isUnclassified,
  }));

  const visitBlocks = (blocks: Block[], parentId: string) => {
    blocks.forEach((block, position) => {
      nodes.push({
        id: block.id,
        parentId,
        position,
        text: block.text,
        type: 'block',
        block,
      });
      visitBlocks(block.children, block.id);
    });
  };

  for (const group of tree.groups) {
    tree.experiences
      .filter((experience) => experience.groupId === group.id)
      .forEach((experience, position) => {
        nodes.push({
          id: experience.id,
          parentId: group.id,
          position,
          text: experience.name,
          type: 'experience',
        });
        visitBlocks(experience.blocks, experience.id);
      });
  }
  return nodes;
}

/**
 * 실행 취소/다시 실행의 대상 트리를 서버에도 반영한다.
 * 한 단계의 변경분만 보내고, 큐에 남은 원래 쓰기가 끝난 뒤 실행한다.
 */
export function syncRestoreHistory(from: HistoryTree, to: HistoryTree) {
  enqueue(async () => {
    const before = historyNodes(from);
    const wanted = historyNodes(to);
    const beforeById = new Map(before.map((node) => [serverId(node.id), node]));
    const initial = await fetchMap();
    const existing = new Set(historyNodes(initial).map((node) => node.id));

    const serverUnclassified = initial.groups.find(
      (group) => group.isUnclassified,
    );
    const guestUnclassified = to.groups.find((group) => group.isUnclassified);
    if (
      serverUnclassified &&
      guestUnclassified &&
      guestUnclassified.id !== serverUnclassified.id
    ) {
      idAliases.set(guestUnclassified.id, serverUnclassified.id);
    }

    // 부모를 먼저 만든다. 활동 생성 시 서버가 만드는 고정 섹션은 종류로 연결한다.
    for (const node of wanted.filter((item) => item.type === 'group')) {
      if (node.isUnclassified || existing.has(serverId(node.id))) continue;
      await createBlock({
        clientId: node.id,
        kind: BlockResDTOKind.GROUP,
        content: node.text,
      });
      existing.add(serverId(node.id));
    }

    for (const node of wanted.filter((item) => item.type === 'experience')) {
      if (existing.has(serverId(node.id))) continue;
      await createBlock({
        clientId: node.id,
        kind: BlockResDTOKind.EXPERIENCE,
        parentId: node.parentId,
        content: node.text,
      });
      const afterCreate = await fetchMap();
      const created = afterCreate.experiences.find(
        (experience) => experience.id === serverId(node.id),
      );
      if (!created) throw new Error('복원한 활동을 다시 조회하지 못했습니다.');
      existing.add(created.id);
      const restored = to.experiences.find(
        (experience) => experience.id === node.id,
      );
      // 활동 생성 API가 기본 자식 블록을 함께 만든다. 이전 활동의 내용을
      // 복원할 때는 그 자식을 제거한 후 히스토리의 자식 블록을 다시 만든다.
      if (restored?.blocks.length) {
        for (const section of created.blocks) {
          for (const child of section.children) {
            await write((snapshot) =>
              experienceMapControllerDeleteBlock(child.id, {
                ...editVersions(snapshot, child.id),
              }),
            );
          }
        }
      }
      for (const section of created.blocks) {
        existing.add(section.id);
        const original = restored?.blocks.find(
          (block) => !block.editable && block.kind === section.kind,
        );
        if (original) idAliases.set(original.id, section.id);
      }
    }

    for (const node of wanted.filter((item) => item.type === 'block')) {
      if (existing.has(serverId(node.id)) || !node.block) continue;
      await createBlock({
        clientId: node.id,
        kind: createKindOf(node.block),
        parentId: node.parentId,
        content: node.block.editable ? node.text || null : null,
      });
      existing.add(serverId(node.id));
    }

    for (const node of wanted) {
      const old = beforeById.get(serverId(node.id));
      if (!old) continue;
      if (node.type === 'group' && node.isUnclassified) continue;
      if (node.type === 'block' && !node.block?.editable) continue;
      if (old.text === node.text) continue;
      await write((snapshot) =>
        experienceMapControllerUpdateBlockContent(serverId(node.id), {
          content: toContentPayload<UpdateBlockContentReqDTOContent>(node.text),
          ...editVersions(snapshot, node.id),
        }),
      );
    }

    for (const node of wanted) {
      if (node.type === 'group' && node.isUnclassified) continue;
      const old = beforeById.get(serverId(node.id));
      if (
        old &&
        old.position === node.position &&
        (old.parentId ? serverId(old.parentId) : undefined) ===
          (node.parentId ? serverId(node.parentId) : undefined)
      ) {
        continue;
      }
      await moveBlockTo(node.id, node.position, node.parentId);
    }

    const wantedIds = new Set(wanted.map((node) => serverId(node.id)));
    const removed = before.filter(
      (node) => !wantedIds.has(serverId(node.id)) && !node.isUnclassified,
    );
    const removedIds = new Set(removed.map((node) => serverId(node.id)));
    for (const type of ['block', 'experience', 'group'] as const) {
      for (const node of removed) {
        if (node.type !== type || !existing.has(serverId(node.id))) continue;
        if (node.parentId && removedIds.has(serverId(node.parentId))) continue;
        await write((snapshot) =>
          experienceMapControllerDeleteBlock(serverId(node.id), {
            ...editVersions(snapshot, node.id),
          }),
        );
      }
    }
  });
}
