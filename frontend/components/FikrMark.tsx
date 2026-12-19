// A rosette of interlocking pages, shared by the welcome and reply views.
export default function FikrMark({ small = false }: { small?: boolean }) {
  return (
    <svg aria-hidden viewBox="-50 -50 100 100" className={small ? 'size-8 shrink-0' : 'mx-auto size-20 drop-shadow-[0_8px_16px_#2563eb33]'}>
      {Array.from({ length: 12 }, (_, i) => (
        <path key={i} transform={`rotate(${i * 30})`} d="M0 -10 Q-29 -24 -9 -44 Q18 -35 0 -10Z"
          fill={`hsl(${188 + i * 2} 90% 55% / .16)`} stroke={`hsl(${188 + i * 2} 90% 52%)`} strokeWidth="2.6" />
      ))}
      <path fill="#bc9148" d="M0 -10Q1 -1 10 0Q1 1 0 10Q-1 1 -10 0Q-1 -1 0 -10"/>
    </svg>
  );
}
