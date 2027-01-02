'use client';

import {
  useActivityLocked,
  guardActivityEdit,
} from '@/features/experience/list/model/agentStatusStore';
import { cn } from '@/utils/utils';
import { useExperienceListStore } from '@/store/useExperienceListStore';
import {
  DragMenuButton,
  type MenuItem,
} from '@/features/experience/list/components/ExperienceListMenu';
import { EditableLabel } from '@/features/experience/list/components/EditableLabel';
import { DropIndicator } from '@/features/experience/list/components/DropIndicator';
import { EmptySectionAddButton } from '@/features/experience/list/components/ExperienceListEmptyStates';
import {
  DEFAULT_BLOCK_PLACEHOLDER,
  SECTION_TITLE,
} from '@/features/experience/list/constants';
import {
  getDutyTemplateOptions,
  getProblemTemplateOptions,
} from '@/features/experience/list/api/templateOptions';
import {
  createDutyChildFromTemplate,
  createDutyLevel5FromTemplate,
  createFreeBlock,
  createProblemChildFromTemplate,
  createProblemLevel5FromTemplate,
  createSectionFromTemplate,
} from '@/features/experience/list/factories';
import { useBlockNodeDnd } from '@/features/experience/list/hooks/useBlockNodeDnd';
import type { Block } from '@/features/experience/list/types';
import {
  canDropAt,
  findBlock,
  findBlockLocation,
  flattenBlocks,
  isMeaningfulDrop,
} from '@/features/experience/list/utils/blockTreeUtils';
import { getAvailableSectionTemplateOptions } from '@/features/experience/list/utils/sectionTemplateOptions';

const kebabCls =
  'flex size-[20px] shrink-0 items-center justify-center rounded-[4px] text-[16px] leading-none text-gray6 hover:bg-gray3';

const firstLineSlotCls = 'flex h-[1lh] shrink-0 items-center justify-center';

const SECTION_GAP = 20;
const LEVEL4_GAP = 2;
const LEVEL5_GAP = 2;

export function ExperienceListBlockNode({
  block,
  level,
  parentKind,
  index = 0,
}: {
  block: Block;
  level: number;
  parentKind: Block['kind'] | null;
  index?: number;
}) {
  const addSiblingBlock = useExperienceListStore((s) => s.addSiblingBlock);
  const addSiblingBlocks = useExperienceListStore((s) => s.addSiblingBlocks);
  const deleteBlock = useExperienceListStore((s) => s.deleteBlock);
  const updateBlockText = useExperienceListStore((s) => s.updateBlockText);
  const splitBlockAt = useExperienceListStore((s) => s.splitBlockAt);
  const moveBlock = useExperienceListStore((s) => s.moveBlock);
  const outdentBlock = useExperienceListStore((s) => s.outdentBlock);

  const {
    dnd,
    isDragging,
    isInDragSubtree,
    hint,
    onDragOverRow,
    onDropRow,
    onDragOverInsideOnly,
    onDropInsideOnly,
  } = useBlockNodeDnd({ block, level, index });

  const locked = useActivityLocked(dnd.experienceId);
  const location = findBlockLocation(dnd.rootBlocks, block.id);
  const siblings = location
    ? location.parentId
      ? findBlock(dnd.rootBlocks, location.parentId)?.children
      : dnd.rootBlocks
    : null;
  const previousSibling =
    location && location.index > 0 ? siblings?.[location.index - 1] : null;
  const indentTargetId =
    (level === 3 || level === 4) &&
    previousSibling &&
    canDropAt(dnd.rootBlocks, block.id, previousSibling.id, 'inside')
      ? previousSibling.id
      : null;

  const indentBlock = (caret: number) => {
    if (!indentTargetId) return;
    moveBlock(dnd.experienceId, block.id, {
      kind: 'inside',
      targetId: indentTargetId,
    });
    dnd.setEditRequest({ id: block.id, caret });
  };

  const deleteEmptyBlock = () => {
    const flat = flattenBlocks(dnd.rootBlocks);
    const at = flat.findIndex((item) => item.id === block.id);
    const prev = at > 0 ? flat[at - 1] : null;
    const prevLevel = prev
      ? findBlockLocation(dnd.rootBlocks, prev.id)?.level
      : undefined;

    deleteBlock(dnd.experienceId, block.id);

    if (prev && prevLevel != null && prevLevel >= 4) {
      dnd.setEditRequest({ id: prev.id, caret: prev.text.length });
    }
  };

  const canShowInsideHint =
    level === 4 &&
    hint === 'inside' &&
    dnd.draggingId != null &&
    isMeaningfulDrop(dnd.rootBlocks, dnd.draggingId, block.id, 'inside');

  const usesProblemTemplateAdd = level === 4 && parentKind === 'problem';
  const usesDutyTemplateAdd = level === 4 && parentKind === 'duty';
  const usesLevel5TemplateAdd =
    level === 5 && (parentKind === 'problem' || parentKind === 'duty');

  const sectionTemplateOptions =
    level === 3 ? getAvailableSectionTemplateOptions(dnd.rootBlocks) : null;
  const hasMissingSectionTemplate =
    sectionTemplateOptions?.some((option) => option.key !== 'free') ?? false;

  const problemTemplateOptions = usesProblemTemplateAdd
    ? getProblemTemplateOptions().map((opt) => ({
        key: opt.key,
        label: opt.label,
        onSelect: () =>
          addSiblingBlock(
            dnd.experienceId,
            block.id,
            createProblemChildFromTemplate(opt.key),
          ),
      }))
    : null;

  const dutyTemplateOptions = usesDutyTemplateAdd
    ? getDutyTemplateOptions().map((opt) => ({
        key: opt.key,
        label: opt.label,
        onSelect: () =>
          addSiblingBlock(
            dnd.experienceId,
            block.id,
            createDutyChildFromTemplate(opt.key),
          ),
      }))
    : null;

  const level5TemplateOptions = usesLevel5TemplateAdd
    ? parentKind === 'duty'
      ? getDutyTemplateOptions().map((opt) => ({
          key: opt.key,
          label: opt.label,
          onSelect: () =>
            addSiblingBlocks(
              dnd.experienceId,
              block.id,
              createDutyLevel5FromTemplate(opt.key),
            ),
        }))
      : getProblemTemplateOptions().map((opt) => ({
          key: opt.key,
          label: opt.label,
          onSelect: () =>
            addSiblingBlocks(
              dnd.experienceId,
              block.id,
              createProblemLevel5FromTemplate(opt.key),
            ),
        }))
    : null;

  let addMenuItem: MenuItem;
  if (sectionTemplateOptions && hasMissingSectionTemplate) {
    addMenuItem = {
      key: 'add',
      label: '아래에 추가',
      submenu: sectionTemplateOptions.map((opt) => ({
        key: opt.key,
        label: opt.label,
        onSelect: () =>
          addSiblingBlock(
            dnd.experienceId,
            block.id,
            createSectionFromTemplate(opt.key),
          ),
      })),
      submenuTitle: '템플릿 선택',
    };
  } else if (problemTemplateOptions) {
    addMenuItem = {
      key: 'add',
      label: '아래에 추가',
      submenu: problemTemplateOptions,
      submenuTitle: '템플릿 선택',
    };
  } else if (dutyTemplateOptions) {
    addMenuItem = {
      key: 'add',
      label: '아래에 추가',
      submenu: dutyTemplateOptions,
      submenuTitle: '템플릿 선택',
    };
  } else if (level5TemplateOptions) {
    addMenuItem = {
      key: 'add',
      label: '아래에 추가',
      submenu: level5TemplateOptions,
      submenuTitle: '템플릿 선택',
    };
  } else {
    addMenuItem = {
      key: 'add',
      label: '아래에 추가',
      onSelect: () =>
        addSiblingBlock(dnd.experienceId, block.id, createFreeBlock()),
    };
  }

  const menu: MenuItem[] = [
    addMenuItem,
    {
      key: 'delete',
      label: '삭제',
      onSelect: () => deleteBlock(dnd.experienceId, block.id),
    },
  ];

  const guardEdit = guardActivityEdit(dnd.experienceId);
  const dragKebab = (
    <DragMenuButton
      items={menu}
      variant='block'
      ariaLabel='블록 메뉴'
      tooltipAlign='center'
      className={cn(
        kebabCls,
        isInDragSubtree && !isDragging
          ? 'pointer-events-none !opacity-0'
          : level === 3
            ? 'pointer-events-none opacity-0 group-hover/sec:pointer-events-auto group-hover/sec:opacity-100'
            : 'pointer-events-none opacity-0 group-hover/blk:pointer-events-auto group-hover/blk:opacity-100',
      )}
      payload={{
        type: 'block',
        experienceId: dnd.experienceId,
        id: block.id,
      }}
      onDragBegin={(size) => {
        dnd.setDraggingId(block.id);
        dnd.setDragSize(size);
      }}
      onDragFinish={() => dnd.finishDrag(block.id)}
    />
  );

  if (level === 3) {
    const title = SECTION_TITLE[block.kind];
    const canEditSectionTitle = block.kind === 'free';
    return (
      <div
        data-section-dnd
        data-block-id={block.id}
        className='group/sec relative flex flex-col gap-[8px]'
      >
        <DropIndicator
          visible={hint === 'before'}
          place='before'
          gap={SECTION_GAP}
          variant='sibling'
        />
        <div
          data-dnd-measure
          data-section-title-dnd
          onClickCapture={(event) => {
            if (
              canEditSectionTitle &&
              event.target instanceof HTMLHeadingElement
            )
              guardEdit(event);
          }}
          className='relative -mx-[4px] rounded-[6px] px-[4px]'
          onDragOver={onDragOverRow}
          onDrop={onDropRow}
        >
          <div
            onClickCapture={guardEdit}
            onDragStartCapture={guardEdit}
            className={cn(
              'absolute top-1/2 left-[-20px] flex -translate-y-1/2',
              isDragging && '[&_button]:!bg-transparent [&_img]:opacity-0',
            )}
          >
            {dragKebab}
          </div>
          {canEditSectionTitle ? (
            <EditableLabel
              as='h3'
              value={block.text}
              placeholder={DEFAULT_BLOCK_PLACEHOLDER}
              editable={!locked && canEditSectionTitle}
              editOn='click'
              maxLength={500}
              onCommit={(next) =>
                updateBlockText(dnd.experienceId, block.id, next)
              }
              onTab={indentTargetId ? indentBlock : undefined}
              onDeleteEmpty={
                block.children.length === 0
                  ? () => deleteBlock(dnd.experienceId, block.id)
                  : undefined
              }
              requestEdit={dnd.editRequest?.id === block.id}
              requestEditCaret={
                dnd.editRequest?.id === block.id ? dnd.editRequest.caret : 0
              }
              onRequestEditHandled={() => {
                if (dnd.editRequest?.id === block.id) {
                  dnd.setEditRequest(null);
                }
              }}
              className={cn(
                'typo-b2-sb',
                isDragging || !block.text ? 'text-gray5' : 'text-gray9',
              )}
              inputClassName='typo-b2-sb w-full text-gray9'
            />
          ) : (
            <h3
              className={cn(
                'typo-b2-sb',
                isDragging ? 'text-gray5' : 'text-gray9',
              )}
            >
              {title}
            </h3>
          )}
        </div>

        {block.children.length === 0 ? (
          <div
            className='relative'
            onDragOver={onDragOverInsideOnly}
            onDrop={onDropInsideOnly}
            onClickCapture={guardEdit}
          >
            <DropIndicator
              visible={hint === 'inside'}
              place='before'
              offset={16}
              variant='child'
            />
            <EmptySectionAddButton
              experienceId={dnd.experienceId}
              section={block}
            />
          </div>
        ) : (
          <div
            className='border-gray5 flex w-full flex-col overflow-visible rounded-[12px] border bg-white p-[16px]'
            onDragOver={onDragOverInsideOnly}
            onDrop={onDropInsideOnly}
          >
            <div className='relative flex w-full flex-col gap-[2px]'>
              {block.children.map((child, i) => (
                <ExperienceListBlockNode
                  key={child.id}
                  block={child}
                  level={4}
                  parentKind={block.kind}
                  index={i}
                />
              ))}
              <div className='relative h-0 w-full'>
                <DropIndicator
                  visible={hint === 'inside'}
                  place='before'
                  variant='child'
                />
              </div>
            </div>
          </div>
        )}
        <DropIndicator
          visible={hint === 'after'}
          place='after'
          gap={SECTION_GAP}
          variant='sibling'
        />
      </div>
    );
  }

  const rowGap = level === 4 ? LEVEL4_GAP : LEVEL5_GAP;
  return (
    <div
      className={cn(
        'group/blk relative',
        isDragging && 'bg-sub1 -mx-[4px] rounded-[6px] px-[4px] py-[2px]',
      )}
    >
      <div
        data-dnd-measure
        className='relative flex w-full min-w-0 flex-col gap-[2px]'
        onDragOver={onDragOverRow}
        onDrop={onDropRow}
      >
        <DropIndicator
          visible={hint === 'before'}
          place='before'
          gap={rowGap}
          variant='sibling'
        />
        <div className='relative'>
          <div className='relative -my-[4px] py-[4px]'>
            <div
              data-block-row-dnd
              className={cn(
                'relative -mx-[4px] rounded-[6px] px-[4px]',
                !isInDragSubtree && 'hover:bg-sub1',
                canShowInsideHint && 'bg-sub1',
              )}
            >
              <div
                onClickCapture={guardEdit}
                onDragStartCapture={guardEdit}
                className={cn(
                  firstLineSlotCls,
                  'typo-text-field absolute top-0 left-[-14px] z-10 w-[20px]',
                  isDragging && '[&_button]:!bg-transparent [&_img]:opacity-0',
                )}
              >
                {dragKebab}
              </div>
              <div
                onClickCapture={block.editable ? guardEdit : undefined}
                className='typo-text-field relative flex w-full min-w-0 items-start'
              >
                <span className={cn(firstLineSlotCls, 'w-[24px]')} aria-hidden>
                  <span
                    className={cn(
                      'size-[4px] rounded-full',
                      isInDragSubtree ? 'bg-gray5' : 'bg-gray9',
                    )}
                  />
                </span>
                <EditableLabel
                  value={block.text}
                  editable={!locked && block.editable}
                  maxLength={500}
                  editOn='click'
                  onCommit={(next) =>
                    updateBlockText(dnd.experienceId, block.id, next)
                  }
                  onEnter={(draft, start, end) => {
                    let left = draft.slice(0, start);
                    let right = draft.slice(end);
                    if (left.endsWith('\n')) left = left.slice(0, -1);
                    else if (right.startsWith('\n')) right = right.slice(1);
                    // 분할로 새로 생기는 형제 블록은 원래 블록과 같은 슬롯이므로
                    // placeholder(문제해결/담당업무 템플릿 문구 등)를 그대로 물려받아야 한다.
                    // 이걸 빠뜨리면 Enter로 줄을 나누는 순간 안내 문구가 기본값
                    // '내용을 입력해 주세요.'로 바뀌어 보인다.
                    const sibling = createFreeBlock(right, block.placeholder);
                    splitBlockAt(dnd.experienceId, block.id, left, sibling);
                    dnd.setEditRequest({ id: sibling.id, caret: 0 });
                  }}
                  onTab={indentTargetId ? indentBlock : undefined}
                  onBackspaceEmpty={
                    level === 5
                      ? () => {
                          outdentBlock(dnd.experienceId, block.id);
                          dnd.setEditRequest({ id: block.id, caret: 0 });
                        }
                      : level === 4
                        ? deleteEmptyBlock
                        : undefined
                  }
                  onDeleteEmpty={
                    block.children.length > 0 ? undefined : deleteEmptyBlock
                  }
                  requestEdit={dnd.editRequest?.id === block.id}
                  requestEditCaret={
                    dnd.editRequest?.id === block.id ? dnd.editRequest.caret : 0
                  }
                  onRequestEditHandled={() => {
                    if (dnd.editRequest?.id === block.id) {
                      dnd.setEditRequest(null);
                    }
                  }}
                  className={cn(
                    'block min-w-0 flex-1 text-left',
                    isInDragSubtree || !block.text
                      ? 'text-gray5'
                      : 'text-gray9',
                  )}
                  inputClassName='typo-text-field w-full text-gray9'
                  placeholder={block.placeholder ?? DEFAULT_BLOCK_PLACEHOLDER}
                />
              </div>
            </div>
          </div>
          <DropIndicator
            visible={canShowInsideHint}
            place='after'
            gap={0}
            variant='child'
          />
        </div>

        {block.children.length > 0 && (
          <div
            className='ml-[24px] flex flex-col gap-[2px]'
            onDragOver={level === 4 ? onDragOverInsideOnly : undefined}
            onDrop={level === 4 ? onDropInsideOnly : undefined}
          >
            {block.children.map((child, i) => (
              <ExperienceListBlockNode
                key={child.id}
                block={child}
                level={level + 1}
                parentKind={
                  parentKind === 'duty' || parentKind === 'problem'
                    ? parentKind
                    : block.kind
                }
                index={i}
              />
            ))}
          </div>
        )}
        <DropIndicator
          visible={hint === 'after'}
          place='after'
          gap={rowGap}
          variant='sibling'
        />
      </div>
    </div>
  );
}
