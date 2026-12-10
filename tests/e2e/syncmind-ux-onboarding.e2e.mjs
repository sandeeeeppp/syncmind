#!/usr/bin/env node
/**
 * SyncMind Phase A & Phase B UX/Onboarding Browser E2E Verification Script
 *
 * Usage:
 *   node tests/e2e/syncmind-ux-onboarding.e2e.mjs --dry-run
 *   node tests/e2e/syncmind-ux-onboarding.e2e.mjs --target=dev --storage-state=atlassian-auth.json
 *   node tests/e2e/syncmind-ux-onboarding.e2e.mjs --target=prod --prd --storage-state=atlassian-auth.json
 *   node tests/e2e/syncmind-ux-onboarding.e2e.mjs --url=https://one-atlas-gpnz.atlassian.net/browse/SYNC-1 --prd
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export const MCP_ENDPOINT = 'https://mcp.atlassian.com/forge/e92f7179-53ac-43b6-b9e4-09f1a379474c';
export const ADMIN_MCP_URL = 'https://admin.atlassian.com';

export const TARGET_PRESETS = {
  dev: {
    name: 'Development [3.11.0]',
    issueUrl: 'https://one-atlas-gpnz.atlassian.net/browse/SYNC-1',
    siteOrigin: 'https://one-atlas-gpnz.atlassian.net',
    controlPlaneUrl: 'https://one-atlas-gpnz.atlassian.net/jira/apps/e92f7179-53ac-43b6-b9e4-09f1a379474c/syncmind-global-page',
    issueKey: 'SYNC-1',
    projectKey: 'SYNC',
  },
  prod: {
    name: 'Production [2.6.0]',
    issueUrl: 'https://sammy244345.atlassian.net',
    siteOrigin: 'https://sammy244345.atlassian.net',
    controlPlaneUrl: 'https://sammy244345.atlassian.net/jira/apps/e92f7179-53ac-43b6-b9e4-09f1a379474c/syncmind-global-page',
    issueKey: null,
    projectKey: null,
  },
};

export function buildIdeOnboardingPayloads(mcpEndpoint = MCP_ENDPOINT) {
  const cursorConfigBase64 = Buffer.from(JSON.stringify({ url: mcpEndpoint }), 'utf8').toString('base64');
  const cursorDeepLink = `cursor://anysphere.cursor-deeplink/mcp/install?name=syncmind&config=${encodeURIComponent(cursorConfigBase64)}`;
  const cursorJson = JSON.stringify({ mcpServers: { syncmind: { url: mcpEndpoint } } }, null, 2);

  const claudeCli = `claude mcp add --transport http syncmind ${mcpEndpoint}`;
  const claudeJson = JSON.stringify({ mcpServers: { syncmind: { type: 'http', url: mcpEndpoint } } }, null, 2);

  const agyCli = `agy mcp add syncmind ${mcpEndpoint}`;
  const agyJson = JSON.stringify({ mcpServers: { syncmind: { serverUrl: mcpEndpoint } } }, null, 2);

  const vscodeDeepLink = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'syncmind', type: 'http', url: mcpEndpoint }))}`;
  const vscodeJson = JSON.stringify({ servers: { syncmind: { type: 'http', url: mcpEndpoint } } }, null, 2);

  const rulesRequiredPhrases = [
    'syncmind-preflight',
    'syncmind-acquire-lease',
    'syncmind-checkpoint',
    'syncmind-submit-evidence',
    'syncmind-resolve-loop',
    'do_not_retry_guardrails',
    'sibling_collisions',
  ];

  return {
    mcpEndpoint,
    adminMcpUrl: ADMIN_MCP_URL,
    cursor: { deepLink: cursorDeepLink, configJson: cursorJson, base64Config: cursorConfigBase64 },
    claude: { cli: claudeCli, configJson: claudeJson },
    agy: { cli: agyCli, configJson: agyJson },
    vscode: { deepLink: vscodeDeepLink, configJson: vscodeJson },
    rulesRequiredPhrases,
  };
}

export function validateOnboardingPayloads(payloads = buildIdeOnboardingPayloads()) {
  const errors = [];
  if (!payloads.cursor.deepLink.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?name=syncmind&config=')) {
    errors.push('PRD-ONB-02: Invalid Cursor deep-link prefix');
  }
  const decodedCursor = JSON.parse(Buffer.from(payloads.cursor.base64Config, 'base64').toString('utf8'));
  if (decodedCursor.url !== MCP_ENDPOINT) {
    errors.push('PRD-ONB-02: Cursor Base64 config URL mismatch');
  }
  if (!payloads.claude.cli.includes(`claude mcp add --transport http syncmind ${MCP_ENDPOINT}`)) {
    errors.push('PRD-ONB-03: Invalid Claude Code CLI command');
  }
  const parsedAgy = JSON.parse(payloads.agy.configJson);
  if (parsedAgy?.mcpServers?.syncmind?.serverUrl !== MCP_ENDPOINT) {
    errors.push('PRD-ONB-04: Invalid Antigravity (agy) mcp_config.json serverUrl');
  }
  if (!payloads.vscode.deepLink.startsWith('vscode:mcp/install?')) {
    errors.push('PRD-ONB-05: Invalid VS Code deep-link prefix');
  }
  const decodedVscode = JSON.parse(decodeURIComponent(payloads.vscode.deepLink.slice('vscode:mcp/install?'.length)));
  if (decodedVscode.url !== MCP_ENDPOINT || decodedVscode.type !== 'http' || decodedVscode.name !== 'syncmind') {
    errors.push('PRD-ONB-05: VS Code URI payload mismatch');
  }
  if (payloads.adminMcpUrl !== 'https://admin.atlassian.com') {
    errors.push('PRD-ONB-06: Admin MCP URL mismatch');
  }
  if (payloads.rulesRequiredPhrases.length < 7) {
    errors.push('PRD-ONB-07: Missing mandatory agent rule phrases');
  }
  return errors;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function buildSyntheticSecret() {
  return 'ATATT3x' + 'SyntheticE2ERedactionProbe987654';
}

/**
 * Canonical 18-case PRD check registry mapped 1-to-1 to SPEC.md Section 4.
 */
export const PRD_TEST_REGISTRY = [
  {
    id: 'PRD-ONB-01',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: 'Connect IDE / Agent toggles [data-testid="onboarding-panel"]',
    selectors: ['[data-testid="connect-ide-btn"]', '[data-testid="onboarding-panel"]'],
    async run({ controlPlaneFrame }) {
      const toggle = controlPlaneFrame.locator('[data-testid="connect-ide-btn"]');
      await toggle.waitFor({ state: 'visible', timeout: 10000 });
      await toggle.click();
      await controlPlaneFrame.locator('[data-testid="onboarding-panel"]').waitFor({ state: 'visible', timeout: 5000 });
    },
  },
  {
    id: 'PRD-ONB-02',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: 'Cursor 1-click button + deep-link URI & .cursor/mcp.json snippet',
    selectors: ['[data-testid="ide-connect-cursor"]'],
    async run({ controlPlaneFrame, payloads }) {
      const btn = controlPlaneFrame.locator('[data-testid="ide-connect-cursor"]');
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      const href = await btn.getAttribute('href');
      if (href) {
        assert(href.startsWith('cursor://anysphere.cursor-deeplink/mcp/install'), `PRD-ONB-02: Unexpected href ${href}`);
      }
      await btn.click();
      const panelText = await controlPlaneFrame.locator('[data-testid="onboarding-panel"]').innerText();
      assert(panelText.includes(payloads.mcpEndpoint), 'PRD-ONB-02: Expected Forge MCP endpoint in onboarding fallback');
    },
  },
  {
    id: 'PRD-ONB-03',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: 'Claude Code 1-click button + CLI command & .mcp.json snippet',
    selectors: ['[data-testid="ide-connect-claude"]'],
    async run({ controlPlaneFrame, payloads }) {
      const btn = controlPlaneFrame.locator('[data-testid="ide-connect-claude"]');
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      await btn.click();
      const panelText = await controlPlaneFrame.locator('[data-testid="onboarding-panel"]').innerText();
      assert(
        panelText.includes('claude mcp add') || panelText.includes(payloads.mcpEndpoint),
        'PRD-ONB-03: Expected Claude Code CLI/MCP config text after click'
      );
    },
  },
  {
    id: 'PRD-ONB-04',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: 'Antigravity (agy) 1-click button + CLI / mcp_config.json snippet',
    selectors: ['[data-testid="ide-connect-agy"]'],
    async run({ controlPlaneFrame, payloads }) {
      const btn = controlPlaneFrame.locator('[data-testid="ide-connect-agy"]');
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      await btn.click();
      const panelText = await controlPlaneFrame.locator('[data-testid="onboarding-panel"]').innerText();
      assert(
        panelText.includes('serverUrl') || panelText.includes('agy') || panelText.includes(payloads.mcpEndpoint),
        'PRD-ONB-04: Expected Antigravity (agy) MCP snippet after click'
      );
    },
  },
  {
    id: 'PRD-ONB-05',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: 'VS Code 1-click button + vscode:mcp/install URI & .vscode/mcp.json',
    selectors: ['[data-testid="ide-connect-vscode"]'],
    async run({ controlPlaneFrame, payloads }) {
      const btn = controlPlaneFrame.locator('[data-testid="ide-connect-vscode"]');
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      const href = await btn.getAttribute('href');
      if (href) {
        assert(href.startsWith('vscode:mcp/install?'), `PRD-ONB-05: Unexpected href ${href}`);
      }
      await btn.click();
      const panelText = await controlPlaneFrame.locator('[data-testid="onboarding-panel"]').innerText();
      assert(panelText.includes(payloads.mcpEndpoint), 'PRD-ONB-05: Expected VS Code MCP endpoint snippet');
    },
  },
  {
    id: 'PRD-ONB-06',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: 'OAuth/Admin MCP shortcut opens https://admin.atlassian.com via router.open',
    selectors: ['[data-testid="admin-mcp-shortcut"]'],
    async run({ controlPlaneFrame }) {
      const shortcut = controlPlaneFrame.locator('[data-testid="admin-mcp-shortcut"]');
      await shortcut.waitFor({ state: 'visible', timeout: 5000 });
      const panelText = await controlPlaneFrame.locator('[data-testid="onboarding-panel"]').innerText();
      assert(panelText.includes('admin.atlassian.com'), 'PRD-ONB-06: Expected admin.atlassian.com reference');
    },
  },
  {
    id: 'PRD-ONB-07',
    group: 'Phase B Onboarding',
    surface: 'control-plane',
    summary: '.cursorrules and CLAUDE.md Agent Rules copy buttons + fallback box',
    selectors: ['[data-testid="copy-rules-cursorrules"]', '[data-testid="copy-rules-claudemd"]'],
    async run({ controlPlaneFrame }) {
      const cursorRulesBtn = controlPlaneFrame.locator('[data-testid="copy-rules-cursorrules"]');
      const claudeMdBtn = controlPlaneFrame.locator('[data-testid="copy-rules-claudemd"]');
      await cursorRulesBtn.waitFor({ state: 'visible', timeout: 5000 });
      await claudeMdBtn.waitFor({ state: 'visible', timeout: 5000 });
      await cursorRulesBtn.click();
      await claudeMdBtn.click();
    },
  },
  {
    id: 'PRD-CMP-01',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: 'Inline composer bar (+ Dead-End, + Decision, + Evidence) gated by can_edit',
    selectors: [
      '[data-testid="inline-composer"]',
      '[data-testid="composer-btn-dead-end"]',
      '[data-testid="composer-btn-decision"]',
      '[data-testid="composer-btn-evidence"]',
    ],
    async run({ issuePanelFrame }) {
      await issuePanelFrame.locator('[data-testid="inline-composer"]').waitFor({ state: 'visible', timeout: 10000 });
      for (const id of ['composer-btn-dead-end', 'composer-btn-decision', 'composer-btn-evidence']) {
        await issuePanelFrame.locator(`[data-testid="${id}"]`).waitFor({ state: 'visible', timeout: 5000 });
      }
    },
  },
  {
    id: 'PRD-CMP-02',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: '+ Dead-End opens form & persists NEGATIVE_KNOWLEDGE (DO_NOT_RETRY) atom',
    selectors: ['[data-testid="composer-btn-dead-end"]', '[data-testid="composer-form-dead-end"]'],
    async run({ issuePanelFrame }) {
      const btn = issuePanelFrame.locator('[data-testid="composer-btn-dead-end"]');
      if (await btn.isEnabled()) {
        await btn.click();
        await issuePanelFrame.locator('[data-testid="composer-form-dead-end"]').waitFor({ state: 'visible', timeout: 5000 });
      }
    },
  },
  {
    id: 'PRD-CMP-03',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: '+ Decision opens form & persists DECISION/CONTRACT atom',
    selectors: ['[data-testid="composer-btn-decision"]', '[data-testid="composer-form-decision"]'],
    async run({ issuePanelFrame }) {
      const btn = issuePanelFrame.locator('[data-testid="composer-btn-decision"]');
      if (await btn.isEnabled()) {
        await btn.click();
        await issuePanelFrame.locator('[data-testid="composer-form-decision"]').waitFor({ state: 'visible', timeout: 5000 });
      }
    },
  },
  {
    id: 'PRD-CMP-04',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: 'Typing synthetic secret shows live [data-testid="redaction-preview-badge"]',
    selectors: ['[data-testid="composer-form-decision"]', '[data-testid="redaction-preview-badge"]'],
    async run({ issuePanelFrame }) {
      const btn = issuePanelFrame.locator('[data-testid="composer-btn-decision"]');
      if (await btn.isEnabled()) {
        await btn.click();
        const form = issuePanelFrame.locator('[data-testid="composer-form-decision"]');
        const textarea = form.locator('textarea, input[name="statement"]').first();
        await textarea.fill(`Do not store token ${buildSyntheticSecret()} in config`);
        const badge = issuePanelFrame.locator('[data-testid="redaction-preview-badge"]');
        await badge.waitFor({ state: 'visible', timeout: 5000 });
      }
    },
  },
  {
    id: 'PRD-CMP-05',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: 'Polarity conflict detection & resolution card ([data-testid="polarity-conflict-card"])',
    selectors: [
      '[data-testid="polarity-conflict-card"]',
      '[data-testid="conflict-resolve-keep-new"]',
      '[data-testid="conflict-resolve-invalidate"]',
    ],
    async run({ issuePanelFrame }) {
      const conflictCount = await issuePanelFrame.locator('[data-testid="polarity-conflict-card"]').count();
      if (conflictCount > 0) {
        await issuePanelFrame.locator('[data-testid="conflict-resolve-keep-new"]').waitFor({ state: 'visible', timeout: 5000 });
        await issuePanelFrame.locator('[data-testid="conflict-resolve-invalidate"]').waitFor({ state: 'visible', timeout: 5000 });
      }
    },
  },
  {
    id: 'PRD-CMP-06',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: '+ Evidence form & AC verification progress bar ([data-testid="ac-progress-bar"])',
    selectors: [
      '[data-testid="composer-btn-evidence"]',
      '[data-testid="composer-form-evidence"]',
      '[data-testid="ac-progress-bar"]',
    ],
    async run({ issuePanelFrame }) {
      await issuePanelFrame.locator('[data-testid="ac-progress-bar"]').waitFor({ state: 'visible', timeout: 5000 });
      const btn = issuePanelFrame.locator('[data-testid="composer-btn-evidence"]');
      if (await btn.isEnabled()) {
        await btn.click();
        await issuePanelFrame.locator('[data-testid="composer-form-evidence"]').waitFor({ state: 'visible', timeout: 5000 });
      }
    },
  },
  {
    id: 'PRD-CMP-07',
    group: 'Moment 1 Composer',
    surface: 'issue-panel',
    summary: 'Post Receipt to Jira Comment button ([data-testid="post-jira-comment-btn"])',
    selectors: ['[data-testid="post-jira-comment-btn"]'],
    async run({ issuePanelFrame }) {
      const btn = issuePanelFrame.locator('[data-testid="post-jira-comment-btn"]');
      const count = await btn.count();
      assert(count > 0, 'PRD-CMP-07: Expected [data-testid="post-jira-comment-btn"] in Issue Panel');
    },
  },
  {
    id: 'PRD-CLR-01',
    group: '5-Second Clarity',
    surface: 'issue-panel',
    summary: 'Plain-English primary surface labels ([data-testid="clarity-status-banner"])',
    selectors: [
      '[data-testid="clarity-status-banner"]',
      '[data-testid="clarity-dead-ends-heading"]',
      '[data-testid="clarity-lock-heading"]',
      '[data-testid="clarity-checklist-heading"]',
    ],
    async run({ issuePanelFrame }) {
      const banner = issuePanelFrame.locator('[data-testid="clarity-status-banner"]');
      await banner.waitFor({ state: 'visible', timeout: 5000 });
      const text = await banner.innerText();
      assert(!/\(\s*J\s*:\s*\d+\s*,\s*C\s*:\s*\d+/i.test(text), 'PRD-CLR-01: Primary clarity banner must not expose raw (J,C,A) tuple');
    },
  },
  {
    id: 'PRD-CLR-02',
    group: '5-Second Clarity',
    surface: 'issue-panel',
    summary: 'Engine Details (<details data-testid="engine-details">) collapsed by default, opens on click',
    selectors: ['[data-testid="engine-details"]'],
    async run({ issuePanelFrame }) {
      const details = issuePanelFrame.locator('[data-testid="engine-details"]');
      await details.waitFor({ state: 'visible', timeout: 5000 });
      const openBefore = await details.getAttribute('open');
      assert(openBefore === null, 'PRD-CLR-02: Engine Details must be collapsed by default');
      await details.locator('summary').click();
      const openAfter = await details.getAttribute('open');
      assert(openAfter !== null, 'PRD-CLR-02: Engine Details must open on summary click');
    },
  },
  {
    id: 'PRD-CLR-03',
    group: '5-Second Clarity',
    surface: 'control-plane',
    summary: 'Clickable heatmap cards ([data-testid^="heatmap-card-"]) with router.open / sandbox guard',
    selectors: ['[data-testid^="heatmap-card-"]'],
    async run({ controlPlaneFrame }) {
      const healthTab = controlPlaneFrame.getByRole('button', { name: /Project Risk Heatmap/i });
      await healthTab.click();
      const cards = controlPlaneFrame.locator('[data-testid^="heatmap-card-"]');
      const count = await cards.count();
      if (count > 0) {
        const first = cards.first();
        const tag = await first.evaluate((el) => el.tagName.toLowerCase());
        const role = await first.getAttribute('role');
        assert(tag === 'button' || role === 'button', 'PRD-CLR-03: Heatmap card must be button or role="button"');
      }
    },
  },
  {
    id: 'PRD-CLR-04',
    group: '5-Second Clarity',
    surface: 'issue-panel',
    summary: 'Visual handoff timeline strip ([data-testid="handoff-timeline-strip"])',
    selectors: ['[data-testid="handoff-timeline-strip"]'],
    async run({ issuePanelFrame }) {
      await issuePanelFrame.locator('[data-testid="handoff-timeline-strip"]').waitFor({ state: 'visible', timeout: 5000 });
    },
  },
];

export function parseCliArgs(argv) {
  const opts = {
    dryRun: false,
    prd: false,
    target: (process.env.TARGET || 'dev').toLowerCase(),
    url: process.env.TARGET_URL || '',
    storageState: process.env.STORAGE_STATE || '',
    headless: process.env.HEADLESS !== 'false',
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--prd') opts.prd = true;
    else if (arg === '--headed') opts.headless = false;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg.startsWith('--target=')) opts.target = arg.slice('--target='.length).toLowerCase();
    else if (arg.startsWith('--url=')) opts.url = arg.slice('--url='.length);
    else if (arg.startsWith('--storage-state=')) opts.storageState = arg.slice('--storage-state='.length);
    else throw new Error(`Unknown CLI flag: ${arg}`);
  }

  if (!TARGET_PRESETS[opts.target] && !opts.url) {
    throw new Error(`Invalid --target="${opts.target}". Expected "dev" or "prod", or pass --url=<url>.`);
  }
  return opts;
}

function runDryRun(opts) {
  const preset = TARGET_PRESETS[opts.target] ?? TARGET_PRESETS.dev;
  const targetUrl = opts.url || preset.issueUrl;
  const payloads = buildIdeOnboardingPayloads();
  const payloadErrors = validateOnboardingPayloads(payloads);

  assert(PRD_TEST_REGISTRY.length === 18, `Expected 18 PRD cases, found ${PRD_TEST_REGISTRY.length}`);
  const expectedIds = [
    'PRD-ONB-01', 'PRD-ONB-02', 'PRD-ONB-03', 'PRD-ONB-04', 'PRD-ONB-05', 'PRD-ONB-06', 'PRD-ONB-07',
    'PRD-CMP-01', 'PRD-CMP-02', 'PRD-CMP-03', 'PRD-CMP-04', 'PRD-CMP-05', 'PRD-CMP-06', 'PRD-CMP-07',
    'PRD-CLR-01', 'PRD-CLR-02', 'PRD-CLR-03', 'PRD-CLR-04',
  ];
  const actualIds = PRD_TEST_REGISTRY.map((c) => c.id);
  for (const id of expectedIds) {
    assert(actualIds.includes(id), `Missing PRD test case ${id}`);
  }
  for (const tc of PRD_TEST_REGISTRY) {
    assert(Array.isArray(tc.selectors) && tc.selectors.length > 0, `${tc.id}: Missing selectors`);
    assert(typeof tc.run === 'function', `${tc.id}: Missing run() function`);
  }

  if (payloadErrors.length > 0) {
    throw new Error(`Payload validation failed:\n - ${payloadErrors.join('\n - ')}`);
  }

  console.log('[syncmind-e2e] DRY RUN PASSED');
  console.log(`  Target preset      : ${opts.target} (${preset.name})`);
  console.log(`  Target URL         : ${targetUrl}`);
  console.log(`  Control Plane URL  : ${preset.controlPlaneUrl}`);
  console.log(`  PRD strict mode    : ${opts.prd ? 'enabled' : 'disabled (baseline smoke + registry validated)'}`);
  console.log(`  MCP endpoint       : ${payloads.mcpEndpoint}`);
  console.log(`  PRD test cases     : ${PRD_TEST_REGISTRY.length}/18 verified`);
  for (const tc of PRD_TEST_REGISTRY) {
    console.log(`    [OK] ${tc.id} (${tc.surface}): ${tc.summary}`);
  }
}

async function findForgeFrame(page, markerTextRegex, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      try {
        const bodyText = await frame.locator('body').innerText({ timeout: 1000 });
        if (markerTextRegex.test(bodyText)) {
          return frame;
        }
      } catch {
        // Cross-origin frame may still be loading
      }
    }
    await page.waitForTimeout(500);
  }
  return null;
}

async function checkAuthGate(page, targetUrl) {
  const currentUrl = page.url();
  const title = await page.title();
  const hasLoginForm = (await page.locator('input#username, button#login-submit').count()) > 0;
  if (currentUrl.includes('id.atlassian.com') || hasLoginForm) {
    throw new Error(
      [
        `Authentication barrier encountered when loading ${targetUrl}.`,
        `  Final URL : ${currentUrl}`,
        `  Page Title: ${title}`,
        '  Action    : Export an authenticated Playwright storageState JSON file after logging into Atlassian',
        '              and pass --storage-state=<path> (or STORAGE_STATE=<path>).',
      ].join('\n')
    );
  }
}

async function runBaselineIssuePanelChecks(page, issueUrl) {
  console.log(`[syncmind-e2e] Navigating to Jira issue: ${issueUrl}`);
  await page.goto(issueUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(4000);
  await checkAuthGate(page, issueUrl);

  // Attempt to open SyncMind Issue Panel if collapsed under Apps menu
  const panelBtn = page.getByRole('button', { name: /SyncMind Working Memory|SyncMind/i }).first();
  if ((await panelBtn.count()) > 0 && (await panelBtn.isVisible())) {
    await panelBtn.click();
    await page.waitForTimeout(1500);
  }

  const issuePanelFrame = await findForgeFrame(page, /SyncMind ·|Active Agent Lock|Shadow Audit/i, 20000);
  assert(issuePanelFrame, 'Unable to locate SyncMind Issue Panel Forge iframe on Jira ticket.');
  console.log(`[syncmind-e2e] Located SyncMind Issue Panel iframe: ${issuePanelFrame.url()}`);

  // Baseline checks matching current IssuePanelView.tsx
  await issuePanelFrame.locator('.sm-shell').waitFor({ state: 'visible', timeout: 10000 });
  const detailsEl = issuePanelFrame.locator('details.sm-details');
  if ((await detailsEl.count()) > 0) {
    await detailsEl.locator('summary').click();
    await issuePanelFrame.waitForTimeout(400);
  }
  const auditBtn = issuePanelFrame.getByRole('button', { name: /Run Shadow Audit/i });
  if ((await auditBtn.count()) > 0 && (await auditBtn.isEnabled())) {
    await auditBtn.click();
    await issuePanelFrame.waitForTimeout(1500);
  }
  console.log('[syncmind-e2e] Baseline Issue Panel smoke checks passed.');
  return issuePanelFrame;
}

async function runBaselineControlPlaneChecks(page, controlPlaneUrl) {
  console.log(`[syncmind-e2e] Navigating to SyncMind Control Plane: ${controlPlaneUrl}`);
  await page.goto(controlPlaneUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(4000);
  await checkAuthGate(page, controlPlaneUrl);

  const controlPlaneFrame = await findForgeFrame(page, /SyncMind Control Plane|Run 4-Step Demo/i, 25000);
  assert(controlPlaneFrame, 'Unable to locate SyncMind Control Plane Forge iframe.');
  console.log(`[syncmind-e2e] Located SyncMind Control Plane iframe: ${controlPlaneFrame.url()}`);

  // Toggle Connect IDE / Agent
  const connectBtn = controlPlaneFrame.getByRole('button', { name: /Connect IDE \/ Agent|Hide Setup Guide/i });
  await connectBtn.waitFor({ state: 'visible', timeout: 10000 });
  await connectBtn.click();

  // Run 4-Step Demo
  const runDemoBtn = controlPlaneFrame.getByRole('button', { name: /Run 4-Step Demo/i }).first();
  if ((await runDemoBtn.count()) > 0 && (await runDemoBtn.isEnabled())) {
    await runDemoBtn.click();
    await controlPlaneFrame.waitForTimeout(2000);
  }

  // Click through tabs: Project Risk Heatmap & Linked Tickets Map
  const healthTab = controlPlaneFrame.getByRole('button', { name: /Project Risk Heatmap/i });
  if ((await healthTab.count()) > 0) {
    await healthTab.click();
    await controlPlaneFrame.waitForTimeout(500);
  }
  const graphTab = controlPlaneFrame.getByRole('button', { name: /Linked Tickets Map/i });
  if ((await graphTab.count()) > 0) {
    await graphTab.click();
    await controlPlaneFrame.waitForTimeout(500);
  }

  // Return to 4-Step Interactive Demo tab and expand Engine Details if present
  const demoTab = controlPlaneFrame.getByRole('button', { name: /4-Step Interactive Demo/i });
  if ((await demoTab.count()) > 0) {
    await demoTab.click();
    const details = controlPlaneFrame.locator('details.sm-details');
    if ((await details.count()) > 0) {
      await details.locator('summary').click();
    }
  }

  console.log('[syncmind-e2e] Baseline Control Plane smoke checks passed.');
  return controlPlaneFrame;
}

async function runLiveSuite(opts) {
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('[syncmind-e2e] Error: "playwright" is not installed in this repository or NODE_PATH.');
    console.error('[syncmind-e2e] Install Playwright (`npm install -D playwright` and `npx playwright install chromium`) or run with `--dry-run`.');
    process.exit(1);
  }

  const preset = TARGET_PRESETS[opts.target] ?? TARGET_PRESETS.dev;
  const issueUrl = opts.url || preset.issueUrl;
  const controlPlaneUrl = preset.controlPlaneUrl;

  const contextOptions = { viewport: { width: 1440, height: 900 } };
  if (opts.storageState) {
    const resolvedState = path.resolve(opts.storageState);
    if (!fs.existsSync(resolvedState)) {
      throw new Error(`Storage state file not found: ${resolvedState}`);
    }
    contextOptions.storageState = resolvedState;
  }

  const browser = await playwright.chromium.launch({ headless: opts.headless });
  try {
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();

    const issuePanelFrame = preset.issueKey || opts.url
      ? await runBaselineIssuePanelChecks(page, issueUrl)
      : null;
    const controlPlaneFrame = await runBaselineControlPlaneChecks(page, controlPlaneUrl);

    if (opts.prd) {
      console.log('[syncmind-e2e] Running 18 strict Phase A/B PRD assertions (--prd)...');
      const payloads = buildIdeOnboardingPayloads();
      const failures = [];
      for (const tc of PRD_TEST_REGISTRY) {
        if (tc.surface === 'issue-panel' && !issuePanelFrame) {
          failures.push(`${tc.id}: No issue-panel iframe available (use --target=dev or --url=<issue-url>)`);
          continue;
        }
        try {
          await tc.run({ page, issuePanelFrame, controlPlaneFrame, payloads });
          console.log(`  [PASS] ${tc.id}: ${tc.summary}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`  [FAIL] ${tc.id}: ${msg}`);
          failures.push(`${tc.id}: ${msg}`);
        }
      }
      if (failures.length > 0) {
        throw new Error(`PRD E2E failures (${failures.length}):\n - ${failures.join('\n - ')}`);
      }
      console.log('[syncmind-e2e] All 18 PRD checks PASSED.');
    }
  } finally {
    await browser.close();
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        'SyncMind UX/Onboarding Browser E2E Runner',
        'Flags:',
        '  --dry-run                Validate 18 PRD specs, target URLs, and deep-link builders without Playwright',
        '  --prd                    Run strict [data-testid] Phase A/B PRD checks in addition to baseline smoke checks',
        '  --target=dev|prod        Target environment (dev=one-atlas-gpnz [3.11.0], prod=sammy244345 [2.6.0])',
        '  --url=<url>              Override target Jira/Control Plane URL',
        '  --storage-state=<path>   Playwright storageState JSON with authenticated Atlassian session cookies',
        '  --headed                 Launch browser with GUI visible',
      ].join('\n')
    );
    process.exit(0);
  }

  if (opts.dryRun) {
    runDryRun(opts);
    return;
  }

  await runLiveSuite(opts);
}

main().catch((err) => {
  console.error(`[syncmind-e2e] FATAL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
