import type { CommandTemplate } from '@routly/contract';
import { COMMAND_LABEL, carried } from '@/screens/unit/commands/meta';

export function CommandFacts({ template }: { template: CommandTemplate }) {
  const values = carried({ name: template.command, properties: template.properties ?? {} });
  return (
    <>
      <p className="text-body text-muted-foreground">{COMMAND_LABEL[template.command]()}</p>
      {values ? (
        <pre className="whitespace-pre-wrap break-all font-mono text-label text-foreground">
          {values}
        </pre>
      ) : null}
    </>
  );
}
