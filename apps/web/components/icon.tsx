const strokes = {
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  moon: 'M20 14a8.5 8.5 0 0 1-10-10 8.5 8.5 0 1 0 10 10Z',
  organization:
    'M3 21h18M5 21V6l8-3v18m0-12h6v12M8 9h1m-1 4h1m-1 4h1m7-4h1m-1 4h1',
  venture: 'M3 8h18v12H3Zm5 0V5h8v3M3 12q9 5 18 0m-9 1v3',
  blueprint: 'm2 8 10-5 10 5-10 5Zm1 5 9 5 9-5M3 17l9 5 9-5',
};

export function Icon({
  name,
  size = 20,
}: {
  name: keyof typeof strokes;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
    >
      <path d={strokes[name]} />
    </svg>
  );
}
