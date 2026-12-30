// The lightning button in a group's header: the saved templates at least one unit of that group can
// take and this person may send, read when the menu opens, and the check window one of them opens.
import type { GroupCommandTemplate, GroupCommandTemplates } from '@routly/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { can } from '@/access';
import { api, type Me } from '@/api';
import { Zap } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { type MenuItem, MoreMenu } from '@/components/ui/menu';
import { m } from '@/paraglide/messages.js';
import { rawCommandText } from './actions/GroupCommandText';

export type GroupCommandPick = {
  group: { id: string; name: string };
  template: GroupCommandTemplate;
  trigger: HTMLButtonElement | null;
  /** Called on a 409 so the menu reads the templates again. */
  onStale?: () => void;
};

export function GroupCommand({
  groupId,
  groupName,
  me,
  onPick,
}: {
  groupId: string;
  groupName: string;
  me?: Me | null;
  onPick?: (pick: GroupCommandPick) => void;
}) {
  const allowed = can(me, 'unit.control');
  const [data, setData] = useState<GroupCommandTemplates | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const load = useCallback(() => {
    if (!allowed) return;
    const now = ++request.current;
    setLoading(true);
    setError(null);
    setData(null);
    api.get<GroupCommandTemplates>(`/unit-groups/${groupId}/command-templates?byName=1`).then(
      (answer) => {
        if (request.current !== now) return;
        setData(answer);
        setLoading(false);
      },
      (failed: Error) => {
        if (request.current !== now) return;
        setError(failed.message);
        setLoading(false);
      },
    );
  }, [allowed, groupId]);
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );
  if (!allowed) return null;
  const label = m.monitoring_tip_group_commands({ group: groupName });
  const templates = data?.templates.filter((t) => t.selection) ?? [];
  const items: MenuItem[] = templates.map((template) => {
    const raw = template.mixed ? '' : rawCommandText(template);
    return {
      key: template.id,
      label: template.name,
      ...(raw ? { detail: raw } : {}),
      ...(data && template.canTake < data.units
        ? {
            value: m.monitoring_text_group_template_count({
              count: template.canTake,
              total: data.units,
            }),
          }
        : {}),
      onSelect: () =>
        onPick?.({
          group: { id: groupId, name: groupName },
          template,
          trigger: trigger.current,
          onStale: load,
        }),
    };
  });
  const empty = loading
    ? m.monitoring_text_group_commands_loading()
    : (error ?? m.monitoring_empty_group_commands());
  return (
    <MoreMenu
      label={label}
      items={items}
      empty={empty}
      onOpenChange={(open) => {
        if (open) load();
      }}
      trigger={
        <Button ref={trigger} variant="ghost" size="icon" aria-label={label} title={label}>
          <Zap className="size-4" />
        </Button>
      }
    />
  );
}
