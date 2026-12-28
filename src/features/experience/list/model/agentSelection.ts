import { z } from 'zod';

const candidate = z.object({
  candidate_id: z.string().min(1),
  summary: z.string().min(1),
});

const selection = z.object({
  request_id: z.string(),
  activity_id: z.string(),
  activity_name: z.string(),
  selection_id: z.string(),
  expires_at: z.string(),
  candidates: z.array(candidate).min(1),
  notices: z.array(z.string()).default([]),
});

export type AgentSelection = z.infer<typeof selection>;

export type AgentSelectionResult = {
  selection_id: string;
  candidates: AgentSelection['candidates'];
  selected_candidate_ids: string[];
  auto_selected?: boolean;
};

export function readAgentSelection(value: unknown, requestId: string) {
  const parsed = selection.safeParse(value);
  if (parsed.success && parsed.data.request_id === requestId)
    return parsed.data;
}

export function isAgentSelectionOpen(selection: AgentSelection) {
  return Date.parse(selection.expires_at) > Date.now();
}

export function validCandidateIds(
  selection: AgentSelection,
  ids: readonly string[],
) {
  const candidates = new Set(
    selection.candidates.map((item) => item.candidate_id),
  );
  return [...new Set(ids)].filter((id) => candidates.has(id));
}
