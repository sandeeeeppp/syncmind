import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Button,
  CodeBlock,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  useProductContext
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';

interface IssueContextSummary {
  issue_key: string;
  clock: { J: number; C: number; A: number };
  clock_label: string;
  lease_holder: string;
  dead_end_count: number;
  collision_count?: number;
  verdict: 'PASS' | 'DRIFT' | 'BLOCKED' | 'UNAUDITED';
  coverage_score: number;
  reopen_count: number;
  estimated_tokens: number;
  raw_estimated_tokens?: number;
  savings_pct?: number;
  token_budget: number;
  can_edit?: boolean;
  handoff_prompt?: string;
}

function verdictAppearance(verdict: IssueContextSummary['verdict']) {
  if (verdict === 'PASS') return 'success';
  if (verdict === 'BLOCKED') return 'removed';
  if (verdict === 'DRIFT') return 'moved';
  return 'default';
}

function verdictPlainLabel(verdict: IssueContextSummary['verdict']): string {
  if (verdict === 'PASS') return 'Verified';
  if (verdict === 'BLOCKED') return 'Action Needed';
  if (verdict === 'DRIFT') return 'Spec Changed';
  return 'Not Checked Yet';
}

function specSyncPlainStatus(verdict: IssueContextSummary['verdict']): string {
  if (verdict === 'PASS') return 'Up to date';
  if (verdict === 'DRIFT') return 'Update detected';
  if (verdict === 'BLOCKED') return 'Checks failing';
  return 'Ready for audit';
}

const JiraIssueContextApp = () => {
  const context = useProductContext();
  const issueKey = (context?.extension as { issue?: { key?: string } } | undefined)?.issue?.key;

  const [data, setData] = useState<IssueContextSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [auditing, setAuditing] = useState<boolean>(false);
  const [showDetails, setShowDetails] = useState<boolean>(false);

  const loadSummary = async (key: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<IssueContextSummary>('getIssueContextSummary', { issueKey: key });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load SyncMind context');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!issueKey) {
      setLoading(false);
      return;
    }
    void loadSummary(issueKey);
  }, [issueKey]);

  const handleShadowAudit = async () => {
    if (!issueKey) return;
    setAuditing(true);
    setNotice(null);
    setError(null);
    try {
      await invoke('runShadowAuditLocal', { issueKey });
      await loadSummary(issueKey);
      let rovoMsg = 'Shadow Reviewer Confidence Receipt updated.';
      try {
        const enabled = await rovo.isEnabled();
        if (enabled) {
          await rovo.open({
            type: 'forge',
            agentName: 'SyncMind Shadow Reviewer',
            agentKey: 'syncmind-shadow-reviewer',
            prompt: `Audit ${issueKey} AC-to-Evidence Confidence Receipt and check for Jira/Confluence spec drift.`
          });
          rovoMsg = 'Confidence Receipt updated & Rovo Shadow Reviewer opened.';
        } else {
          rovoMsg = 'Deterministic Confidence Receipt updated (Rovo Chat not enabled on this site).';
        }
      } catch {
        rovoMsg = 'Deterministic Confidence Receipt updated.';
      }
      setNotice(rovoMsg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shadow audit failed');
    } finally {
      setAuditing(false);
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Spinner size="small" />
        <Text>Loading SyncMind...</Text>
      </Inline>
    );
  }

  if (error) {
    return (
      <SectionMessage appearance="warning" title="SyncMind">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) {
    return <Text>Select a Jira issue to inspect SyncMind.</Text>;
  }

  const promptText =
    data.handoff_prompt ??
    `Call syncmind-preflight(issueKey="${data.issue_key}", role="model_handoff", format="toon") before editing.`;

  return (
    <Stack space="space.100">
      <Inline space="space.100" spread="space-between" alignBlock="center" shouldWrap>
        <Lozenge appearance={verdictAppearance(data.verdict)}>
          {verdictPlainLabel(data.verdict)}
        </Lozenge>
        <Text>
          <Strong>Spec Sync:</Strong> {specSyncPlainStatus(data.verdict)}
        </Text>
      </Inline>

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Inline space="space.050" alignBlock="center">
          <Text>
            <Strong>Dead-Ends:</Strong>
          </Text>
          <Badge appearance={data.dead_end_count > 0 ? 'important' : 'default'}>
            {data.dead_end_count}
          </Badge>
        </Inline>
        {(data.collision_count ?? 0) > 0 && (
          <Inline space="space.050" alignBlock="center">
            <Text>
              <Strong>Conflicts:</Strong>
            </Text>
            <Badge appearance="removed">{data.collision_count}</Badge>
          </Inline>
        )}
        <Text>
          <Strong>Lock:</Strong> {data.lease_holder}
        </Text>
      </Inline>

      <Stack space="space.050">
        <Text>
          <Strong>Acceptance Criteria Proof:</Strong> {data.coverage_score}% verified
        </Text>
        <ProgressBar
          ariaLabel="Acceptance Criteria Coverage"
          value={Math.max(0, Math.min(1, data.coverage_score / 100))}
        />
      </Stack>

      {notice && (
        <SectionMessage appearance="information" title="Shadow Audit Receipt">
          <Text>{notice}</Text>
        </SectionMessage>
      )}

      <Inline space="space.075" shouldWrap>
        <Button
          appearance="primary"
          isDisabled={auditing || loading || data.can_edit === false}
          onClick={handleShadowAudit}
        >
          {auditing ? 'Auditing...' : 'Run Shadow Audit'}
        </Button>
        <Button
          appearance="subtle"
          isDisabled={loading || auditing}
          onClick={() => issueKey && void loadSummary(issueKey)}
        >
          Refresh
        </Button>
        <Button
          appearance="subtle"
          onClick={() => setShowDetails((prev) => !prev)}
        >
          {showDetails ? 'Hide' : 'Details'}
        </Button>
      </Inline>

      {data.can_edit === false && (
        <Text>Read-only preview (EDIT_ISSUES permission required to run writes).</Text>
      )}

      {showDetails && (
        <Stack space="space.075">
          <Text>
            <Strong>Vector Clock:</Strong> {data.clock_label}
          </Text>
          <Text>
            <Strong>Context:</Strong> {data.estimated_tokens}/{data.token_budget} tok
            {data.raw_estimated_tokens
              ? ` (${data.savings_pct ?? 0}% saved)`
              : ''}
          </Text>
          <CodeBlock text={promptText} language="text" />
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <JiraIssueContextApp />
  </React.StrictMode>
);
