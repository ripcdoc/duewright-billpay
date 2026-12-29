import { branding } from './branding.ts';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';
import { comeBackTo } from './nav.ts';
import { Row, Screen, SignOut, useApp } from './ui.tsx';

type Place = { href: string; title: string; icon: IconName; detail?: string; areas: string[] };
const MAIN: Place[] = [
  { href: '/', title: 'Home', icon: 'home', areas: ['', 'session', 'done', 'one-off', 'setup', 'catch-up'] },
  { href: '/bills', title: 'Bills', icon: 'bills', areas: ['bills', 'not-paying', 'debt-item'] },
  { href: '/savings', title: 'Savings', icon: 'savings', areas: ['savings', 'accounts', 'funds', 'move', 'refill', 'transfers'] },
  { href: '/cards', title: 'Cards', icon: 'cards', areas: ['cards', 'payoff'] },
];
const MORE: Place[] = [
  { href: '/month', title: 'Plan a month', icon: 'month', detail: 'See where the money goes before bill day', areas: ['month'] },
  { href: '/plans', title: 'Monthly plans', icon: 'list', detail: 'Normal, December, Tight Month and your own', areas: ['plans'] },
  { href: '/subscriptions', title: 'Subscriptions', icon: 'repeat', detail: 'What each one costs you in a year', areas: ['subscriptions'] },
  { href: '/reminders', title: 'Reminders and yearly jobs', icon: 'bell', detail: 'And things to look into', areas: ['reminders', 'tasks'] },
  { href: '/payments', title: 'Payments', icon: 'check', detail: 'Find a payment, compare months, reports and spreadsheets', areas: ['payments', 'payment', 'compare', 'report', 'year', 'bill-history'] },
  { href: '/handover', title: 'If something happens to me', icon: 'shield', detail: 'One page to print for someone who takes over', areas: ['handover'] },
  { href: '/history', title: 'History', icon: 'clock', detail: 'Who changed what', areas: ['history'] },
  { href: '/settings', title: 'Settings', icon: 'settings', detail: 'People, paydays, backup and import', areas: ['settings', 'backup', 'import', 'import-bills', 'reminder-days', 'calendar', 'email', 'two-step', 'about'] },
  { href: '/help', title: 'Help', icon: 'help', detail: 'How to use Duewright, with pictures', areas: ['help'] },
];

const isAt = (place: Place, path: string) => {
  const [, area = '', kind] = path.split('/');
  return place.areas.includes(area === 'pay' || area === 'notes' ? (kind === 'card' ? 'cards' : 'bills') : area);
};
// Choosing a place in the menu leaves setup or the session, so forms opened from there no longer lead back to it.
const leave = () => comeBackTo(null);
const current = (on: boolean) => (on ? { 'aria-current': 'page' as const } : {});

export const Logo = () => <a className="logo-link" href="#/" onClick={leave}><img src={branding.logo.onDark} width="743" height="104" alt={`${branding.fullName} home`} /></a>;

/** The version, and a newer one when there is one. It opens About, where the Update button is, so nothing starts with one press. */
export function Version() {
  const { state: { version, update, selfUpdate } } = useApp();
  return (
    <a className={update?.newer ? 'version newer' : 'version'} href="#/about" onClick={leave}>
      {update?.newer ? <span><strong>Version {update.newer} is available</strong><span>{selfUpdate ? `Update from ${version}` : `You have ${version}. See how to update`}</span></span> : `Version ${version}`}
    </a>
  );
}

/** On computers. */
export const SideMenu = ({ path }: { path: string }) => (
  <nav className="side" aria-label="Main">
    <Logo />
    {MAIN.map((p) => <a key={p.href} href={`#${p.href}`} onClick={leave} {...current(isAt(p, path))}><Icon name={p.icon} />{p.title}</a>)}
    <p>More</p>
    {MORE.map((p) => <a key={p.href} href={`#${p.href}`} onClick={leave} {...current(isAt(p, path))}><Icon name={p.icon} />{p.title}</a>)}
    <div className="side-end"><SignOut /><Version /></div>
  </nav>
);

/** On phones. */
export function Tabs({ path }: { path: string }) {
  const inMain = MAIN.some((p) => isAt(p, path));
  const tab = (href: string, title: string, icon: IconName, on: boolean) => (
    <a key={href} href={`#${href}`} onClick={leave} {...current(on)}><span className="pill"><Icon name={icon} /></span>{title}</a>
  );
  return (
    <nav className="tabs" aria-label="Main">
      {MAIN.map((p) => tab(p.href, p.title, p.icon, isAt(p, path)))}
      {tab('/more', 'More', 'more', !inMain)}
    </nav>
  );
}

export const More = () => (
  <Screen title="More">
    <div className="rows">{MORE.map((p) => <Row key={p.href} href={p.href} title={p.title} detail={p.detail} icon={p.icon} goes />)}</div>
    <SignOut />
  </Screen>
);
