import { useId } from 'preact/hooks';

/** A sheet of paper held over heat: the lower lines come up in scorched ink. */
export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      class="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}h`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stop-color="#e4572e" stop-opacity="0.85" />
          <stop offset="0.5" stop-color="#ffb347" stop-opacity="0.5" />
          <stop offset="1" stop-color="#ffb347" stop-opacity="0" />
        </linearGradient>
        <clipPath id={`${id}c`}>
          <rect x="6" y="3" width="20" height="26" rx="2.5" />
        </clipPath>
      </defs>
      <rect class="logo-mark__paper" x="6" y="3" width="20" height="26" rx="2.5" />
      <rect x="6" y="13" width="20" height="16" fill={`url(#${id}h)`} clip-path={`url(#${id}c)`} />
      <path class="logo-mark__faint" d="M10.5 8.5h11M10.5 12.5h7.5" />
      <path class="logo-mark__scorch" d="M10.5 19.5h11M10.5 23.5h8" />
      <rect class="logo-mark__edge" x="6" y="3" width="20" height="26" rx="2.5" />
    </svg>
  );
}
