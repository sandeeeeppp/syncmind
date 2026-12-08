import React, { useEffect, useState } from 'react';
import { view } from '@forge/bridge';
import { IssuePanelView } from './components/IssuePanelView';
import { ProjectPageView } from './components/ProjectPageView';

interface ForgeViewContext {
  moduleKey?: string;
  extension?: {
    issue?: { key?: string };
    project?: { key?: string };
  };
}

export const App: React.FC = () => {
  const [ctx, setCtx] = useState<ForgeViewContext | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    view
      .getContext()
      .then((c) => setCtx(c as ForgeViewContext))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to read Forge context'));
  }, []);

  if (error) {
    return <div className="sm-shell sm-banner sm-banner-error">{error}</div>;
  }

  if (!ctx) {
    return <div className="sm-shell">Initializing SyncMind UI...</div>;
  }

  const moduleKey = ctx.moduleKey ?? '';
  if (moduleKey.includes('project-page') || moduleKey.includes('global-page')) {
    const projectKey = ctx.extension?.project?.key ?? '';
    return (
      <ProjectPageView
        projectKey={projectKey}
        isGlobalPage={moduleKey.includes('global-page')}
      />
    );
  }

  const issueKey = ctx.extension?.issue?.key;
  if (!issueKey) {
    return (
      <div className="sm-shell">
        <div className="sm-card sm-card-white">
          <div className="sm-card-title">SyncMind Working Memory &amp; Audit</div>
          <p className="sm-subtitle">Open a Jira issue to inspect SyncMind.</p>
        </div>
      </div>
    );
  }
  return <IssuePanelView issueKey={issueKey} />;
};

export default App;
