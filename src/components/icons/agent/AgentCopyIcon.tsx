import type { SVGProps } from 'react';

export function AgentCopyIcon({
  className,
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden
      xmlns='http://www.w3.org/2000/svg'
      width={24}
      height={24}
      viewBox='0 0 24 24'
      fill='none'
      className={className}
      {...props}
    >
      <path
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth={1.5}
        d='M8.85 10.517q0-1.667 1.666-1.667h7.017q1.667 0 1.667 1.667v7.016q0 1.667-1.667 1.667h-7.017q-1.665 0-1.666-1.667z'
      />
      <path
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth={1.5}
        d='M15.6 8.85V6.467q0-1.667-1.667-1.667H6.466Q4.8 4.8 4.8 6.467v7.466q0 1.667 1.666 1.667H8.85'
      />
    </svg>
  );
}
