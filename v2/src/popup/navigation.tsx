import { Link, useLocation } from '@tanstack/react-router';

export function BottomNav() {
  const { pathname } = useLocation();
  const active = pathname === '/activity' || pathname.startsWith('/tx/') ? '/activity'
    : ['/wallet','/send','/earnings','/claim','/settings','/accounts','/subscriptions'].some(path => pathname.startsWith(path)) ? '/wallet' : '/home';
  return <nav className="grid shrink-0 grid-cols-3 border-t border-line bg-surface text-sm font-semibold" aria-label="Main navigation">
    {([{ to:'/home', label:'Page' }, { to:'/wallet', label:'Wallet' }, { to:'/activity', label:'Activity' }] as const).map(item =>
      <Link key={item.to} to={item.to} aria-current={active === item.to ? 'page' : undefined}
        className={'flex min-h-12 items-center justify-center border-t-2 px-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-text ' + (active === item.to ? 'border-brand-text text-brand-text' : 'border-transparent text-muted hover:bg-bg')}>
        {item.label}
      </Link>)}
  </nav>;
}
