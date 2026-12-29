/** Simple line icons, drawn here so nothing is loaded from elsewhere. Words always sit beside them, so screen readers skip them. */
const PATHS = {
  home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
  bills: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  savings: 'M7 4h10M8 4v3c-2 1-3 3-3 5v6a2 2 0 002 2h10a2 2 0 002-2v-6c0-2-1-4-3-5V4M9 14h6',
  cards: 'M6 5h12a3 3 0 013 3v8a3 3 0 01-3 3H6a3 3 0 01-3-3V8a3 3 0 013-3zM3 10h18M7 15h4',
  more: 'M4.5 12a.5.5 0 101 0 .5.5 0 10-1 0M11.5 12a.5.5 0 101 0 .5.5 0 10-1 0M18.5 12a.5.5 0 101 0 .5.5 0 10-1 0',
  month: 'M6 5h12a2 2 0 012 2v11a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2zM4 10h16M9 3v4M15 3v4',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4',
  check: 'M5 12l5 5 9-10',
  clock: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0zM12 7v5l3 2',
  settings: 'M15 12a3 3 0 11-6 0 3 3 0 016 0zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  plus: 'M12 5v14M5 12h14',
  help: 'M21 12a9 9 0 11-18 0 9 9 0 0118 0zM9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1-1.5 2M12 17h.01',
  signOut: 'M10 4H6a2 2 0 00-2 2v12a2 2 0 002 2h4M15 8l4 4-4 4M19 12H9',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 8v5M12 16h.01',
  repeat: 'M4 12a8 8 0 0114-5l2 2M20 4v5h-5M20 12a8 8 0 01-14 5l-2-2M4 20v-5h5',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  forward: 'M9 5l7 7-7 7',
  back: 'M15 5l-7 7 7 7',
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, size = 1.5 }: { name: IconName; size?: number }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"
    style={{ width: `${size}rem`, height: `${size}rem` }}><path d={PATHS[name]} /></svg>
);
