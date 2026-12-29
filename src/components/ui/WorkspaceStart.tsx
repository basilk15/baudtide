import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type WorkspaceStartProps = {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
};

/** One clear next step when a workspace has no input yet. */
export function WorkspaceStart({ icon: Icon, title, description, children }: WorkspaceStartProps) {
  return <div className="bt-workspace-start">
    <span className="bt-start-icon"><Icon size={26} aria-hidden="true" /></span>
    <h2>{title}</h2>
    <p>{description}</p>
    {children && <div className="bt-start-actions">{children}</div>}
  </div>;
}
