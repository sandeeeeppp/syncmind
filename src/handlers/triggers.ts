import { SyncMindService } from '../service/syncmind-service';

const defaultService = new SyncMindService();

export async function jiraIssueUpdatedTrigger(
  event: Record<string, unknown>,
  _context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  if (event?.selfGenerated) {
    return { skipped: true, reason: 'selfGenerated' };
  }
  return service.handleJiraIssueUpdatedEvent(
    event as Parameters<SyncMindService['handleJiraIssueUpdatedEvent']>[0]
  );
}

export async function confluencePageUpdatedTrigger(
  event: Record<string, unknown>,
  _context?: Record<string, unknown>,
  service: SyncMindService = defaultService
) {
  if (event?.selfGenerated) {
    return { skipped: true, reason: 'selfGenerated' };
  }
  return service.handleConfluencePageUpdatedEvent(
    event as Parameters<SyncMindService['handleConfluencePageUpdatedEvent']>[0]
  );
}
