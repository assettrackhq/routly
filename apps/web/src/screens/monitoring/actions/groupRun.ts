import type { CommandTemplateGroupPreview, CommandTemplateRun } from '@routly/contract';
import { api } from '@/api';

/** Read-only: only the run endpoint may create a template submission, a command, or an audit row. */
export function previewSavedGroup(templateId: string, groupId: string) {
  return api.post<CommandTemplateGroupPreview>(`/commands/templates/${templateId}/group-preview`, {
    groupId,
  });
}

export function runSavedGroup(
  templateId: string,
  preview: CommandTemplateGroupPreview,
  expectedRemovals: Record<string, string[]>,
  targetUnitIds: string[],
) {
  return api.post<CommandTemplateRun>(`/commands/templates/${templateId}/run`, {
    kind: 'group',
    groupId: preview.groupId,
    revision: preview.templateRevision,
    targetUnitIds,
    expectedRemovals,
  });
}
