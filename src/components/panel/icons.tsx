export function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M8 5.5v13l11-6.5-11-6.5Z" fill="currentColor" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <rect x="7" y="5.5" width="3.7" height="13" rx="1.2" fill="currentColor" />
      <rect x="13.3" y="5.5" width="3.7" height="13" rx="1.2" fill="currentColor" />
    </svg>
  );
}

export function ResetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path
        d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 5.2v4.4h4.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SkipIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path d="M6 6.2v11.6l8.3-5.8-8.3-5.8Z" fill="currentColor" opacity="0.9" />
      <rect x="15.6" y="6" width="2.6" height="12" rx="1.2" fill="currentColor" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path
        d="M12 5.5v13M5.5 12h13"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
      <path
        d="M5.2 12.6l4.3 4.2 9.3-9.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path
        d="M5.5 7h13M9.5 7V5.4h5V7M7.2 7l.7 12h8.2l.7-12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TargetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="2.4" fill="currentColor" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path
        d="M6 6l12 12M18 6L6 18"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function HideIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path d="M6 9.5l6 6 6-6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export function TomatoIcon({ size = 22 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d="M12 7.2 9.6 3.8l2.4 1.2 2.4-1.2L12 7.2Z" fill="#7cb56f" />
      <path
        d="M12 7.4c4.4 0 7 3 7 7.2 0 4.1-3 7-7 7s-7-2.9-7-7c0-4.2 2.6-7.2 7-7.2Z"
        fill="#ef6f63"
      />
      <ellipse cx="9.5" cy="12.4" rx="2.4" ry="1.8" fill="#fff" opacity="0.45" />
    </svg>
  );
}
