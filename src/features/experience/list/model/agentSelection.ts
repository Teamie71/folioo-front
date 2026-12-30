import type { SelectionRequiredEvent } from '@/api/ai/models';

export function isAgentSelectionOpen(selection: SelectionRequiredEvent) {
  return Date.parse(selection.expires_at) > Date.now();
}

export function validCandidateIds(
  selection: SelectionRequiredEvent,
  ids: readonly string[],
) {
  const candidates = new Set(
    selection.candidates.map((item) => item.candidate_id),
  );
  return [...new Set(ids)].filter((id) => candidates.has(id));
}
