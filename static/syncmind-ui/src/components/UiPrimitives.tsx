import React, { useCallback, useEffect, useRef, useState } from 'react';
import { token } from '@atlaskit/tokens';
import { motion } from 'motion/react';
import { Bot, Check, Code2, Cpu, Terminal, User } from 'lucide-react';
import type { IdeTargetId } from '../utils/onboarding';

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  placement?: 'top' | 'bottom';
  align?: 'center' | 'start' | 'end';
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  placement = 'top',
  align = 'center'
}) => {
  if (!content) return <>{children}</>;
  return (
    <span className={`sm-tip sm-tip-${placement} sm-tip-align-${align}`}>
      {children}
      <span role="tooltip" className="sm-tip-bubble">
        {content}
      </span>
    </span>
  );
};

interface CoverageRingProps {
  score: number;
  verdict?: string | null;
  size?: number;
}

export const CoverageRing: React.FC<CoverageRingProps> = ({
  score,
  verdict,
  size = 52
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const strokeWidth = 4.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  const strokeColor =
    verdict === 'PASS'
      ? token('color.border.success', '#1F845A')
      : verdict === 'BLOCKED'
        ? token('color.border.danger', '#AE2E24')
        : verdict === 'DRIFT'
          ? token('color.border.warning', '#A54800')
          : token('color.border.brand', '#0C66E4');

  const trackColor = token('color.background.neutral', '#DFE1E6');

  return (
    <div
      className="sm-ring-wrap"
      style={{ width: size, height: size }}
      aria-label={`${clamped}% acceptance criteria verified`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="sm-ring-svg">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: dashOffset }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="sm-ring-value">{clamped}%</span>
    </div>
  );
};

export const IdeGlyph: React.FC<{ ide: IdeTargetId; size?: number }> = ({ ide, size = 18 }) => {
  if (ide === 'cursor') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4L12 2.5Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M12 12L20.5 7.4M12 12V21.5M12 12L3.5 7.4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          opacity="0.72"
        />
      </svg>
    );
  }
  if (ide === 'claude') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.75" />
        <path
          d="M7.5 9.5L10.5 12L7.5 14.5M12.5 14.5H16.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (ide === 'agy') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 3L19.5 19.5H15.8L12 11L8.2 19.5H4.5L12 3Z"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="17.5" r="1.5" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M16.5 3.5L20.5 5.4V18.6L16.5 20.5L7.5 13.5L4.5 15.8L3 14.5V9.5L4.5 8.2L7.5 10.5L16.5 3.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M16.5 3.5V20.5" stroke="currentColor" strokeWidth="1.5" opacity="0.6" />
    </svg>
  );
};

export const ActorBadgeIcon: React.FC<{ actor: string }> = ({ actor }) => {
  const lower = actor.toLowerCase();
  if (lower.includes('cursor')) return <IdeGlyph ide="cursor" size={14} />;
  if (lower.includes('claude')) return <Terminal size={14} strokeWidth={1.8} />;
  if (lower.includes('antigravity') || lower.includes('agy')) return <IdeGlyph ide="agy" size={14} />;
  if (lower.includes('vscode') || lower.includes('code')) return <Code2 size={14} strokeWidth={1.8} />;
  if (lower.includes('jira-ui') || lower.includes('human')) return <User size={14} strokeWidth={1.8} />;
  if (lower.includes('rovo')) return <Bot size={14} strokeWidth={1.8} />;
  return <Cpu size={14} strokeWidth={1.8} />;
};

export const SyncMindMark: React.FC<{ size?: number }> = ({ size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className="sm-brand-mark">
    <rect
      x="2"
      y="2"
      width="20"
      height="20"
      rx="5"
      fill={token('color.background.brand.bold', '#0C66E4')}
    />
    <circle cx="8.5" cy="9" r="2" fill={token('color.text.inverse', '#FFFFFF')} />
    <circle cx="15.5" cy="9" r="2" fill={token('color.text.inverse', '#FFFFFF')} />
    <circle cx="12" cy="15.5" r="2" fill={token('color.text.inverse', '#FFFFFF')} />
    <path
      d="M9.8 10.4L11.2 13.8M14.2 10.4L12.8 13.8M10.5 9H13.5"
      stroke={token('color.text.inverse', '#FFFFFF')}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

export const CopiedPill: React.FC<{ visible: boolean }> = ({ visible }) => {
  if (!visible) return null;
  return (
    <span className="sm-copied-inline">
      <Check size={12} strokeWidth={2.5} /> Copied
    </span>
  );
};

export function useCopiedKey(timeoutMs = 1800) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const markCopied = useCallback(
    (key: string) => {
      setCopiedKey(key);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiedKey(null), timeoutMs);
    },
    [timeoutMs]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  return { copiedKey, markCopied };
}
