import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Button,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tag,
  TagGroup,
  Text,
  Textfield,
  useProductContext
} from '@forge/react';
import { invoke } from '@forge/bridge';

interface LinkedIssueStatus {
  issue_key: string;
  verdict: 'PASS' | 'DRIFT' | 'BLOCKED' | 'UNAUDITED';
  coverage_score: number;
  clock: { J: number; C: number; A: number };
  drift_count: number;
}

interface ConfluenceBylineSummary {
  page_id: string;
  title: string;
  version: number;
  content_hash: string;
  linked_issues: string[];
  issue_statuses?: LinkedIssueStatus[];
  updated_at: string | null;
  degraded: boolean;
  sync_reason?: string;
  status_label: string;
}

function tagColorForVerdict(verdict?: string): 'green' | 'yellow' | 'red' | 'blue' {
  if (verdict === 'PASS') return 'green';
  if (verdict === 'DRIFT') return 'yellow';
  if (verdict === 'BLOCKED') return 'red';
  return 'blue';
}

const ConfluenceBylineApp = () => {
  const context = useProductContext();
  const pageId = (context?.extension as { content?: { id?: string | number } } | undefined)?.content
    ?.id;

  const [data, setData] = useState<ConfluenceBylineSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [linkInput, setLinkInput] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadByline = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<ConfluenceBylineSummary>('getConfluenceBylineSummary', { pageId: id });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read SyncMind spec metadata');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!pageId) {
      setLoading(false);
      return;
    }
    void loadByline(String(pageId));
  }, [pageId]);

  const handleSyncSpec = async () => {
    if (!pageId) return;
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await invoke<ConfluenceBylineSummary>('syncConfluenceBylineSpec', {
        pageId: String(pageId),
        linkedIssueKey: linkInput.trim() || undefined
      });
      setData(res);
      setLinkInput('');
      if (res.degraded) {
        setNotice(
          `Saved local SyncMind metadata v${res.version} (${res.content_hash}); Confluence Content Property unavailable (${res.sync_reason ?? 'read-only fallback mode'}).`
        );
      } else {
        setNotice(`Synced Confluence Spec v${res.version} (${res.content_hash}) to Content Property.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync spec metadata');
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Checking SyncMind ADR clock...</Text>
      </Inline>
    );
  }

  if (error) {
    return (
      <SectionMessage appearance="warning" title="SyncMind Spec">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) {
    return <Text>SyncMind Spec Anchor Ready</Text>;
  }

  const statuses = data.issue_statuses ?? data.linked_issues.map((issue_key) => ({
    issue_key,
    verdict: 'UNAUDITED' as const,
    coverage_score: 0,
    clock: { J: 1, C: data.version, A: 0 },
    drift_count: 0
  }));

  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={data.content_hash !== 'untracked' ? 'inprogress' : 'default'}>
          {data.status_label}
        </Lozenge>
        <Inline space="space.050" alignBlock="center">
          <Text>
            <Strong>Linked Issues:</Strong>
          </Text>
          <Badge appearance="primary">{statuses.length}</Badge>
        </Inline>
      </Inline>

      <Text>
        <Strong>Confluence Clock (C):</Strong> v{data.version} · <Strong>Hash:</Strong>{' '}
        {data.content_hash}
      </Text>

      {statuses.length > 0 && (
        <TagGroup>
          {statuses.map((st) => (
            <Tag
              key={st.issue_key}
              text={`${st.issue_key} · ${st.verdict}${st.drift_count > 0 ? ` (${st.drift_count} drift)` : ''}`}
              color={tagColorForVerdict(st.verdict)}
            />
          ))}
        </TagGroup>
      )}

      {notice && (
        <SectionMessage
          appearance={data.degraded ? 'warning' : 'success'}
          title={data.degraded ? 'Local Fallback Saved' : 'Spec Synced'}
        >
          <Text>{notice}</Text>
        </SectionMessage>
      )}

      <Inline space="space.100" alignBlock="center">
        <Textfield
          name="linkedIssueKey"
          placeholder="Link Jira key (e.g. SYNC-101)"
          value={linkInput}
          onChange={(e) => setLinkInput(e.target.value)}
        />
        <Button appearance="primary" isDisabled={syncing} onClick={handleSyncSpec}>
          {syncing ? 'Syncing...' : 'Sync / Refresh Spec'}
        </Button>
      </Inline>

      {data.degraded && (
        <SectionMessage appearance="information" title="Read-Only Spec Anchor">
          <Text>
            Confluence property is in fallback mode without modifying page XML.
          </Text>
        </SectionMessage>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <ConfluenceBylineApp />
  </React.StrictMode>
);
