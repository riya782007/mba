const paths = {
  counter: 'M3 4h18v12H3zM8 20h8m-4-4v4M7 8v4m3-4v4m3-4v4m4-4v4',
  history: 'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21ZM9 8h6m-6 4h6',
  orders: 'm3 7 9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
  khata:
    'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 19a2 2 0 0 1 2-2h13M9 7h6m-6 4h4',
  settings:
    'M4 6h4m4 0h8M4 12h10m4 0h2M4 18h2m4 0h10M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  seller:
    'M4 11v10h16V11M3 8l2-5h14l2 5v1a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM9 21v-6h6v6',
  methods:
    'M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 9h20M6 15h4',
  pricing: 'M3 3h9l10 10-9 9L3 12ZM9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  scanner: 'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M7 8v8m3-8v8m4-8v8m3-8v8',
  printer: 'M6 8V3h12v5M6 17H2V8h20v9h-4M6 14h12v7H6ZM17 11h1',
  grants:
    'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3.5 3.5 0 0 1 0 7m1 3a5 5 0 0 1 5 5v2',
  style: 'M4 4h7v16H4ZM13 4h7v16h-7ZM6.5 8h2m7 0h2',
  movein: 'M3 12h12m-4-4 4 4-4 4M15 4h6v16h-6',
  check: 'm5 12 4 4L19 6',
  sound: 'M3 9h4l5-5v16l-5-5H3ZM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  muted: 'M3 9h4l5-5v16l-5-5H3ZM16 10l5 5m0-5-5 5',
  cart: 'M2 3h3l3 13h11l3-9H6m4 13a1 1 0 1 1-2 0 1 1 0 0 1 2 0m9 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  next: 'm9 6 6 6-6 6',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-1v5m0-9v.5',
  tax: 'M5 19 19 5M10 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm10 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
};
export function SymbolIcon({
  name,
  size = 20,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
