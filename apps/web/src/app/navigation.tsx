'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { SignOut } from './sign-out';

export const sections = [
  'Overview',
  'Applications',
  'Deployments',
  'Compute',
  'Observability',
  'Infrastructure',
  'Settings',
] as const;
export const sectionUrl = (name: string) => (name === 'Overview' ? '/' : '/' + name.toLowerCase());
const paths = [
  'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  'M3 5h18v14H3z M3 9h18',
  'M4 17l8-12 8 12z M4 21h16',
  'M6 6h12v12H6z M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4',
  'M2 13h5l3-8 4 14 3-8h5',
  'M3 4h18v6H3z M3 14h18v6H3z M6 7h2m-2 10h2',
  'M3 7h11m4 0h3M3 17h3m4 0h11 M14 4h4v6h-4z M6 14h4v6H6z',
];
export function Icon({ i }: { i: number }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden
    >
      <path d={paths[i]} />
    </svg>
  );
}
export function Navigation({ children }: { children: React.ReactNode }) {
  const path = usePathname().replace(/\/$/, '') || '/',
    router = useRouter(),
    dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(''),
    [light, setLight] = useState(false),
    [hydrated, setHydrated] = useState(false),
    [menuPath, setMenuPath] = useState<string | null>(null);
  const open = menuPath === path;
  const current = path.startsWith('/projects/')
    ? 'Applications'
    : sections.find((s) => sectionUrl(s) === path) || 'Overview';
  const matches = sections.filter((x) => x.toLowerCase().includes(query.toLowerCase()));
  function palette() {
    setQuery('');
    dialog.current?.showModal();
  }
  useEffect(() => {
    setHydrated(true);
    const saved = localStorage.getItem('cd-theme') === 'light';
    setLight(saved);
    document.documentElement.dataset.theme = saved ? 'light' : 'dark';
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else palette();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    setMenuPath(null);
    dialog.current?.close();
  }, [path]);
  if (path === '/login') return <>{children}</>;
  return (
    <div className="station">
      <aside className={'rail ' + (open ? 'expanded' : '')}>
        <Link className="brand" href="/">
          <svg aria-hidden="true" width="31" height="28" viewBox="0 0 40 36">
            <path fill="#b994ff" d="M2 3h9v30H2z" />
            <path fill="#8854ff" d="M13 16 27 3h12L20 21z" />
            <path fill="#ebddff" d="m14 21 7-6 17 18H25z" />
          </svg>
          kavyr
        </Link>
        <button
          className="mobile-nav"
          disabled={!hydrated}
          aria-expanded={open}
          onClick={() => setMenuPath(open ? null : path)}
        >
          Workspace menu
        </button>
        <div className="railbody">
          <button className="searchbar" onClick={palette}>
            ⌕ &nbsp; Jump to… <kbd>⌘ K</kbd>
          </button>
          <small className="cap">Workspace</small>
          <nav>
            {sections.map((s, i) => (
              <Link key={s} aria-current={s === current ? 'page' : undefined} href={sectionUrl(s)}>
                <Icon i={i} />
                {s}
              </Link>
            ))}
          </nav>
          <div className="railfoot">
            <a href="https://github.com/Tarang06go/CloudDeploy-Pro">Repository ↗</a>
            <button
              onClick={() => {
                setLight(!light);
                document.documentElement.dataset.theme = light ? 'dark' : 'light';
                localStorage.setItem('cd-theme', light ? 'dark' : 'light');
              }}
            >
              {light ? '◐ Dark' : '◑ Light'} appearance
            </button>
            <SignOut />
          </div>
        </div>
      </aside>
      <div className="desk">
        <header className="crumb">
          Workspace <span>/</span> <Link href={sectionUrl(current)}>{current}</Link>
          {path.startsWith('/projects/') && ' / Application details'}
        </header>
        {children}
      </div>
      <dialog
        ref={dialog}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <label>
          Jump to workspace section
          <input
            autoFocus
            placeholder="Find a section…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches[0]) {
                dialog.current?.close();
                router.push(sectionUrl(matches[0]));
              }
            }}
          />
        </label>
        {matches.map((s) => (
          <Link key={s} href={sectionUrl(s)} onClick={() => dialog.current?.close()}>
            {s} →
          </Link>
        ))}
        {!matches.length && <p>No matching section.</p>}
        <button onClick={() => dialog.current?.close()}>Close</button>
      </dialog>
    </div>
  );
}
