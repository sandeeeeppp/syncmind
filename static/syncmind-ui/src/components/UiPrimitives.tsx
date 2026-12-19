import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { token } from '@atlaskit/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  Info,
  Loader2,
  Terminal,
  User,
  X,
  XCircle
} from 'lucide-react';
import type { IdeTargetId } from '../utils/onboarding';

const TOOLTIP_OPEN_EVENT = 'sm-tooltip-open';

export const SPRING_TACTILE = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 32,
  mass: 0.7
};

export const SPRING_SOFT = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 30,
  mass: 0.85
};

export const SPRING_GENTLE = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 28,
  mass: 0.9
};

export interface KeycapProps {
  children: React.ReactNode;
  className?: string;
}

export const Keycap: React.FC<KeycapProps> = ({ children, className = '' }) => (
  <kbd className={`sm-kbd ${className}`.trim()}>{children}</kbd>
);

export type StatusPillTone = 'pass' | 'drift' | 'blocked' | 'brand' | 'purple' | 'neutral';

export interface StatusPillProps {
  tone?: StatusPillTone;
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const StatusPill: React.FC<StatusPillProps> = ({
  tone = 'neutral',
  dot = true,
  className = '',
  children
}) => (
  <span className={`sm-pill sm-pill-${tone} ${className}`.trim()}>
    {dot && <span className="sm-pill-dot" aria-hidden="true" />}
    {children}
  </span>
);

export interface TooltipProps {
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
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const bubbleRef = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false
  });

  const closeTooltip = useCallback(() => {
    setOpen(false);
    setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
  }, []);

  const openTooltip = useCallback(() => {
    if (!content) return;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(TOOLTIP_OPEN_EVENT, { detail: tooltipId }));
    }
    setOpen(true);
  }, [content, tooltipId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOtherOpen = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (custom.detail !== tooltipId) {
        closeTooltip();
      }
    };
    window.addEventListener(TOOLTIP_OPEN_EVENT, onOtherOpen);
    return () => {
      window.removeEventListener(TOOLTIP_OPEN_EVENT, onOtherOpen);
    };
  }, [tooltipId, closeTooltip]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onScrollOrResize = () => closeTooltip();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeTooltip();
      }
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, closeTooltip]);

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const triggerEl = triggerRef.current;
    const bubbleEl = bubbleRef.current;
    if (!triggerEl || !bubbleEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const bubbleRect = bubbleEl.getBoundingClientRect();
    const bubbleW = bubbleRect.width;
    const bubbleH = bubbleRect.height;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const gap = 8;
    const margin = 8;

    let resolvedPlacement: 'top' | 'bottom' = placement;
    if (placement === 'top' && triggerRect.top < bubbleH + 12) {
      if (
        triggerRect.bottom + bubbleH + 12 <= viewportH ||
        viewportH - triggerRect.bottom > triggerRect.top
      ) {
        resolvedPlacement = 'bottom';
      }
    } else if (placement === 'bottom' && triggerRect.bottom + bubbleH + 12 > viewportH) {
      if (
        triggerRect.top >= bubbleH + 12 ||
        triggerRect.top > viewportH - triggerRect.bottom
      ) {
        resolvedPlacement = 'top';
      }
    }

    const rawTop =
      resolvedPlacement === 'top'
        ? triggerRect.top - bubbleH - gap
        : triggerRect.bottom + gap;
    const maxTop = Math.max(margin, viewportH - bubbleH - margin);
    const top = Math.max(margin, Math.min(rawTop, maxTop));

    let rawLeft: number;
    if (align === 'start') {
      rawLeft = triggerRect.left;
    } else if (align === 'end') {
      rawLeft = triggerRect.right - bubbleW;
    } else {
      rawLeft = triggerRect.left + triggerRect.width / 2 - bubbleW / 2;
    }
    const maxLeft = Math.max(margin, viewportW - bubbleW - margin);
    const left = Math.max(margin, Math.min(rawLeft, maxLeft));

    setCoords({ top, left, ready: true });
  }, [open, placement, align, content]);

  const handleFocus = useCallback(
    (event: React.FocusEvent<HTMLSpanElement>) => {
      try {
        const target = event.target as Element | null;
        if (target && typeof target.matches === 'function' && target.matches(':focus-visible')) {
          openTooltip();
        }
      } catch {
        // Ignore environments that do not support :focus-visible
      }
    },
    [openTooltip]
  );

  if (!content) return <>{children}</>;

  return (
    <span
      ref={triggerRef}
      className="sm-tip"
      aria-describedby={open ? tooltipId : undefined}
      onMouseEnter={openTooltip}
      onMouseLeave={closeTooltip}
      onPointerDown={closeTooltip}
      onClick={closeTooltip}
      onFocus={handleFocus}
      onBlur={closeTooltip}
    >
      {children}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            ref={bubbleRef}
            id={tooltipId}
            role="tooltip"
            className="sm-tip-portal"
            style={{
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? 'visible' : 'hidden',
              opacity: coords.ready ? 1 : 0
            }}
          >
            {content}
          </span>,
          document.body
        )}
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
  const strokeWidth = 4;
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
    <motion.span
      className="sm-copied-inline"
      initial={{ opacity: 0, scale: 0.82 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={SPRING_TACTILE}
    >
      <Check size={12} strokeWidth={2.5} aria-hidden="true" /> Copied
    </motion.span>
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

export interface SkeletonBlockProps {
  width?: string | number;
  height?: number;
  className?: string;
}

export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({
  width = '100%',
  height = 14,
  className = ''
}) => (
  <span
    aria-hidden="true"
    className={`sm-skeleton ${className}`.trim()}
    style={{ width, height }}
  />
);

export interface LoadingSkeletonViewProps {
  variant?: 'panel' | 'control-plane';
}

export const LoadingSkeletonView: React.FC<LoadingSkeletonViewProps> = ({ variant = 'panel' }) => {
  if (variant === 'control-plane') {
    return (
      <div className="sm-shell" role="status" aria-busy="true" aria-label="Loading SyncMind Control Plane">
        <div className="sm-header">
          <div className="sm-header-brand">
            <SkeletonBlock width={220} height={18} />
            <SkeletonBlock width={310} height={12} />
          </div>
          <div className="sm-header-controls">
            <SkeletonBlock width={132} height={28} />
            <SkeletonBlock width={124} height={28} />
            <SkeletonBlock width={32} height={28} />
          </div>
        </div>

        <div className="sm-skeleton-card sm-mb-12">
          <SkeletonBlock width="48%" height={13} />
          <SkeletonBlock width="76%" height={11} />
        </div>

        <div className="sm-kpi-ribbon">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="sm-kpi-cell">
              <SkeletonBlock width="68%" height={11} />
              <SkeletonBlock width={54} height={24} />
              <SkeletonBlock width="52%" height={10} />
            </div>
          ))}
        </div>

        <div className="sm-grid-2">
          {[0, 1].map((i) => (
            <div key={i} className="sm-skeleton-card">
              <SkeletonBlock width="45%" height={14} />
              <SkeletonBlock className="sm-skeleton-line" />
              <SkeletonBlock width="84%" height={12} />
              <SkeletonBlock width="66%" height={12} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="sm-shell" role="status" aria-busy="true" aria-label="Loading SyncMind Issue Panel">
      <div className="sm-header">
        <div className="sm-header-brand">
          <SkeletonBlock width={190} height={18} />
          <SkeletonBlock width={280} height={12} />
        </div>
        <div className="sm-header-controls">
          <SkeletonBlock width={132} height={32} />
          <SkeletonBlock width={32} height={32} />
        </div>
      </div>

      <div className="sm-status-card">
        <div className="sm-status-top">
          <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <SkeletonBlock width="72%" height={14} />
            <SkeletonBlock width="54%" height={11} />
          </div>
          <SkeletonBlock width={120} height={28} />
        </div>
        <div className="sm-status-divider" />
        <div className="sm-status-progress-row">
          <div className="sm-status-progress-head">
            <SkeletonBlock width={180} height={13} />
            <SkeletonBlock width={42} height={14} />
          </div>
          <SkeletonBlock width="100%" height={6} />
          <SkeletonBlock width="38%" height={11} />
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <SkeletonBlock width={340} height={38} />
      </div>

      <div className="sm-skeleton-card sm-mb-12">
        <SkeletonBlock width="46%" height={14} />
        <SkeletonBlock className="sm-skeleton-line" />
        <SkeletonBlock width="88%" height={12} />
        <SkeletonBlock width="74%" height={12} />
      </div>
    </div>
  );
};

export interface BannerCloseButtonProps {
  onClick: () => void;
  label?: string;
}

export const BannerCloseButton: React.FC<BannerCloseButtonProps> = ({
  onClick,
  label = 'Dismiss notice'
}) => (
  <button
    type="button"
    className="sm-banner-close"
    onClick={onClick}
    aria-label={label}
    title={label}
  >
    <X size={14} strokeWidth={2} aria-hidden="true" />
  </button>
);

export interface DismissibleBannerProps {
  tone: 'info' | 'error' | 'drift' | 'pass';
  onDismiss?: () => void;
  children: React.ReactNode;
  testId?: string;
  className?: string;
}

export const DismissibleBanner: React.FC<DismissibleBannerProps> = ({
  tone,
  onDismiss,
  children,
  testId,
  className = ''
}) => {
  const Icon =
    tone === 'error'
      ? XCircle
      : tone === 'drift'
        ? AlertTriangle
        : tone === 'pass'
          ? CheckCircle2
          : Info;

  return (
    <div
      data-testid={testId}
      role={tone === 'error' ? 'alert' : 'status'}
      className={`sm-banner sm-banner-${tone} ${className}`.trim()}
    >
      <Icon size={15} className="sm-banner-icon" aria-hidden="true" />
      <div className="sm-banner-body">{children}</div>
      {onDismiss && <BannerCloseButton onClick={onDismiss} />}
    </div>
  );
};

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
  durationMs?: number;
}

export function useToastQueue(): {
  toasts: ToastItem[];
  pushToast: (tone: ToastTone, message: string, durationMs?: number) => void;
  dismissToast: (id: string) => void;
} {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seqRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback((tone: ToastTone, message: string, durationMs?: number) => {
    seqRef.current += 1;
    const id = `sm-toast-${Date.now()}-${seqRef.current}`;
    const next: ToastItem = { id, tone, message, durationMs };
    setToasts((prev) => [...prev.slice(-3), next]);
  }, []);

  return { toasts, pushToast, dismissToast };
}

const ToastCard: React.FC<{
  toast: ToastItem;
  onDismiss: (id: string) => void;
}> = ({ toast, onDismiss }) => {
  const duration = toast.durationMs ?? 4200;
  const remainingRef = useRef<number>(duration);
  const startedAtRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    if (duration <= 0 || typeof window === 'undefined') return;
    clearTimer();
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      onDismiss(toast.id);
    }, Math.max(400, remainingRef.current));
  }, [clearTimer, duration, onDismiss, toast.id]);

  const pauseTimer = useCallback(() => {
    if (timerRef.current === null) return;
    clearTimer();
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(400, remainingRef.current - elapsed);
  }, [clearTimer]);

  useEffect(() => {
    remainingRef.current = duration;
    startTimer();
    return () => {
      clearTimer();
    };
  }, [duration, startTimer, clearTimer]);

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'warning'
        ? AlertTriangle
        : toast.tone === 'error'
          ? XCircle
          : Info;

  return (
    <motion.div
      layout
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-testid={`toast-${toast.tone}`}
      className={`sm-toast sm-toast-${toast.tone}`}
      initial={{ opacity: 0, y: -10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, scale: 0.96 }}
      transition={SPRING_TACTILE}
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
      onFocus={pauseTimer}
      onBlur={startTimer}
    >
      <Icon size={16} className="sm-toast-icon" aria-hidden="true" />
      <span className="sm-toast-message">{toast.message}</span>
      <button
        type="button"
        className="sm-toast-close"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss notification"
        title="Dismiss notification"
      >
        <X size={14} strokeWidth={2} aria-hidden="true" />
      </button>
    </motion.div>
  );
};

export interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="sm-toast-stack"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      aria-atomic="false"
      data-testid="toast-stack"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>,
    document.body
  );
};

export interface InlineConfirmBarProps {
  tone?: 'warning' | 'danger';
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
}

export const InlineConfirmBar: React.FC<InlineConfirmBarProps> = ({
  tone = 'warning',
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  busy = false,
  onConfirm,
  onCancel,
  testId
}) => (
  <motion.div
    data-testid={testId}
    role={tone === 'danger' ? 'alert' : 'status'}
    className={`sm-confirm-bar sm-confirm-bar-${tone}`}
    initial={{ opacity: 0, y: -6 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -6 }}
    transition={SPRING_SOFT}
  >
    <span className="sm-confirm-message">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{message}</span>
    </span>
    <span className="sm-confirm-actions">
      <button
        type="button"
        className="sm-btn sm-btn-compact"
        disabled={busy}
        onClick={onCancel}
      >
        {cancelLabel}
      </button>
      <button
        type="button"
        className={
          tone === 'danger'
            ? 'sm-btn sm-btn-compact sm-btn-danger'
            : 'sm-btn sm-btn-compact sm-btn-primary'
        }
        disabled={busy}
        onClick={onConfirm}
      >
        {busy && <Loader2 size={13} className="sm-spin" aria-hidden="true" />}
        {confirmLabel}
      </button>
    </span>
  </motion.div>
);

export interface BackToTopButtonProps {
  threshold?: number;
}

export const BackToTopButton: React.FC<BackToTopButtonProps> = ({ threshold = 360 }) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleScroll = () => {
      setVisible(window.scrollY > threshold);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
    };
  }, [threshold]);

  const scrollToTop = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.button
          type="button"
          className="sm-back-to-top"
          data-testid="back-to-top-btn"
          aria-label="Back to top"
          onClick={scrollToTop}
          initial={{ opacity: 0, y: 12, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.94 }}
          transition={SPRING_TACTILE}
        >
          <ArrowUp size={14} strokeWidth={2.2} aria-hidden="true" />
          Top
        </motion.button>
      )}
    </AnimatePresence>
  );
};

export interface SlideOverDrawerProps {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  headerActions?: React.ReactNode;
  onClose: () => void;
  testId?: string;
  width?: number;
  children: React.ReactNode;
}

export const SlideOverDrawer: React.FC<SlideOverDrawerProps> = ({
  open,
  title,
  subtitle,
  headerActions,
  onClose,
  testId,
  width = 540,
  children
}) => {
  const titleId = useId();
  const prefersReducedMotion = useReducedMotion();
  const onCloseRef = useRef(onClose);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof window === 'undefined' || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    if (panelRef.current && !panelRef.current.contains(document.activeElement)) {
      panelRef.current.focus({ preventScroll: true });
    }
  }, [open]);

  if (typeof document === 'undefined') return null;

  const backdropDuration = prefersReducedMotion ? 0.01 : 0.18;
  const panelTransition = prefersReducedMotion ? { duration: 0.01 } : SPRING_SOFT;
  const panelWidthStyle = width ? { width: `min(${width}px, 100vw)` } : undefined;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="sm-drawer-backdrop"
          className="sm-drawer-backdrop"
          data-testid={testId ? `${testId}-backdrop` : undefined}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: backdropDuration, ease: [0.2, 0, 0, 1] }}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onCloseRef.current();
            }
          }}
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            data-testid={testId}
            className="sm-drawer-panel"
            style={panelWidthStyle}
            initial={prefersReducedMotion ? { opacity: 0 } : { x: '100%' }}
            animate={prefersReducedMotion ? { opacity: 1 } : { x: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { x: '100%' }}
            transition={panelTransition}
          >
            <div className="sm-drawer-header">
              <div className="sm-drawer-title-wrap">
                <h2 id={titleId} className="sm-drawer-title">
                  {title}
                </h2>
                {subtitle && <div className="sm-drawer-subtitle">{subtitle}</div>}
              </div>
              <div className="sm-drawer-header-actions">
                {headerActions}
                <Keycap>Esc</Keycap>
                <button
                  type="button"
                  className="sm-drawer-close"
                  aria-label="Close drawer"
                  title="Close drawer (Esc)"
                  onClick={() => onCloseRef.current()}
                >
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="sm-drawer-body">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
