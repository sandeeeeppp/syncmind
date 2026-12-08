export interface RedactionRule {
  name: string;
  pattern: RegExp;
  replacement: string;
}

export const REDACTION_RULES: RedactionRule[] = [
  {
    name: 'PEM_PRIVATE_KEY',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED:PEM_PRIVATE_KEY]'
  },
  {
    name: 'ATLASSIAN_API_TOKEN',
    pattern: /\bATATT3x[A-Za-z0-9_\-=]{16,}\b/g,
    replacement: '[REDACTED:ATLASSIAN_TOKEN]'
  },
  {
    name: 'JWT_TOKEN',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED:JWT]'
  },
  {
    name: 'AWS_ACCESS_KEY',
    pattern: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}\b/g,
    replacement: '[REDACTED:AWS_KEY]'
  },
  {
    name: 'GITHUB_TOKEN',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED:GITHUB_TOKEN]'
  },
  {
    name: 'GITLAB_TOKEN',
    pattern: /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:GITLAB_TOKEN]'
  },
  {
    name: 'SLACK_TOKEN',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: '[REDACTED:SLACK_TOKEN]'
  },
  {
    name: 'PROVIDER_SECRET_KEY',
    pattern: /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:API_KEY]'
  },
  {
    name: 'AUTH_HEADER',
    pattern: /\b(Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s,;'"`]+/gi,
    replacement: '$1[REDACTED:AUTH_CREDENTIAL]'
  },
  {
    name: 'URL_EMBEDDED_CREDENTIALS',
    pattern: /(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
    replacement: '$1[REDACTED:USER]:[REDACTED:PASSWORD]@'
  },
  {
    name: 'KV_SECRET_ASSIGNMENT',
    pattern: /((?:api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|private[_-]?key)\s*[:=]\s*['"]?)([^'"\s,;}{[\]]{6,})(['"]?)/gi,
    replacement: '$1[REDACTED:SECRET]$3'
  }
];

export interface RedactionResult<T> {
  value: T;
  redactionCount: number;
  redactedTypes: string[];
}

export function redactString(input: string): RedactionResult<string> {
  if (!input) {
    return { value: input, redactionCount: 0, redactedTypes: [] };
  }
  let output = input;
  let redactionCount = 0;
  const types = new Set<string>();

  for (const rule of REDACTION_RULES) {
    // Reset lastIndex for stateful global RegExp safety across invocations
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    let matches = 0;
    output = output.replace(re, (...args) => {
      matches += 1;
      // Preserve capture groups when replacement contains $1/$3
      if (rule.replacement.includes('$1')) {
        const g1 = args[1] ?? '';
        const g3 = args[3] ?? '';
        return rule.replacement.replace('$1', g1).replace('$3', g3);
      }
      return rule.replacement;
    });
    if (matches > 0) {
      redactionCount += matches;
      types.add(rule.name);
    }
  }

  return {
    value: output,
    redactionCount,
    redactedTypes: Array.from(types)
  };
}

export function redactDeep<T>(input: T): RedactionResult<T> {
  const types = new Set<string>();
  let total = 0;

  function walk(val: unknown, depth: number): unknown {
    if (depth > 32) {
      return val;
    }
    if (typeof val === 'string') {
      const res = redactString(val);
      total += res.redactionCount;
      for (const t of res.redactedTypes) types.add(t);
      return res.value;
    }
    if (Array.isArray(val)) {
      return val.map((item) => walk(item, depth + 1));
    }
    if (val !== null && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = walk(v, depth + 1);
      }
      return out;
    }
    return val;
  }

  const sanitized = walk(input, 0) as T;
  return {
    value: sanitized,
    redactionCount: total,
    redactedTypes: Array.from(types)
  };
}
