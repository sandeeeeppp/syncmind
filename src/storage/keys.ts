const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,30}$/;
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,30}-\d{1,10}$/;
const PAGE_ID_RE = /^\d{1,20}$/;

export function normalizeIssueKey(raw: string): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function normalizeProjectKey(raw: string): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function assertValidIssueKey(raw: string): string {
  const key = normalizeIssueKey(raw);
  if (!ISSUE_KEY_RE.test(key)) {
    throw new Error(`Invalid Jira issueKey "${String(raw).slice(0, 40)}". Expected format PROJECT-123.`);
  }
  return key;
}

export function assertValidProjectKey(raw: string): string {
  const key = normalizeProjectKey(raw);
  if (!PROJECT_KEY_RE.test(key)) {
    throw new Error(`Invalid Jira projectKey "${String(raw).slice(0, 40)}".`);
  }
  return key;
}

export function extractProjectKey(issueKey: string): string {
  const valid = assertValidIssueKey(issueKey);
  const dashIdx = valid.lastIndexOf('-');
  return assertValidProjectKey(valid.slice(0, dashIdx));
}

export function assertValidPageId(raw: string | number): string {
  const id = String(raw ?? '').trim();
  if (!PAGE_ID_RE.test(id)) {
    throw new Error(`Invalid Confluence pageId "${String(raw).slice(0, 40)}".`);
  }
  return id;
}

export function issueStateKey(projectKey: string, issueKey: string): string {
  return `sm:issue:${assertValidProjectKey(projectKey)}:${assertValidIssueKey(issueKey)}`;
}

export function issueIndexKey(projectKey: string, issueKey: string): string {
  return `idx:${assertValidProjectKey(projectKey)}:${assertValidIssueKey(issueKey)}`;
}

export function issueIndexPrefix(projectKey: string): string {
  return `idx:${assertValidProjectKey(projectKey)}:`;
}

export function issueArchivalChunkKey(projectKey: string, issueKey: string, chunkIndex: number): string {
  const idx = Math.max(0, Math.floor(chunkIndex));
  return `sm:arch:${assertValidProjectKey(projectKey)}:${assertValidIssueKey(issueKey)}:${idx}`;
}

export function confluenceSpecKey(pageId: string): string {
  return `sm:conf:${assertValidPageId(pageId)}`;
}
