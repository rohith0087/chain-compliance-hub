import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useTour } from '@/components/support/TourProvider';
import ChatPage from '@/pages/ChatPage';
import './FloatingComplianceAssistant.css';
import './compass/dock.css';

/* Compliance Compass, docked. Opens as a panel on the right that pushes the
   page aside on wide screens (the tracer2c.com product demo layout) and
   covers it on small ones. It stays open, with its conversation, as you move
   around the workspace. Ctrl/Cmd+J toggles it; Esc closes it. */

const OPEN_KEY = 'compass_dock_open';
/** Read by ChatPage (panel) and sent once it is ready. Same key there. */
const PENDING_PROMPT_KEY = 'compass_pending_prompt';
const hiddenRoutes = ['/chat', '/audit-assistant'];

const TAB_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  suppliers: 'Suppliers',
  documents: 'Documents',
  'document-activity': 'Document activity',
  requests: 'Requests',
  compliance: 'Compliance',
  'compliance-decisions': 'Compliance decisions',
  frameworks: 'Frameworks',
  'supplier-risk': 'Supplier risk',
  'supplier-map': 'Supplier map',
  dossiers: 'Dossiers',
  settings: 'Settings',
};

const ROUTE_LABELS: [RegExp, string][] = [
  [/^\/supplier\//, 'Supplier profile'],
  [/^\/documents/, 'Documents'],
  [/^\/settings/, 'Settings'],
  [/^\/help/, 'Help Center'],
  [/^\/requirements?/, 'Requirements'],
];

function humanize(s: string) {
  return s.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** What the user is looking at, in words: the dashboard tab or the page. */
function readPageContext(pathname: string): string {
  if (pathname.startsWith('/dashboard') || pathname === '/') {
    const tab = localStorage.getItem('buyerDashboard_activeTab') || 'dashboard';
    return TAB_LABELS[tab] ?? humanize(tab);
  }
  for (const [re, label] of ROUTE_LABELS) if (re.test(pathname)) return label;
  const seg = pathname.split('/').filter(Boolean)[0];
  return seg ? humanize(seg) : 'Dashboard';
}

export function FloatingComplianceAssistant() {
  const location = useLocation();
  const { isRunning } = useTour();
  const [open, setOpen] = useState(() => {
    try { return sessionStorage.getItem(OPEN_KEY) === '1'; } catch { return false; }
  });
  // The chat mounts on first open and then stays mounted while hidden, so a
  // closed panel keeps its conversation and reopens instantly.
  const [mounted, setMounted] = useState(open);
  const [pageContext, setPageContext] = useState(() => readPageContext(location.pathname));
  const dockRef = useRef<HTMLElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  const hidden = hiddenRoutes.some((route) => location.pathname.startsWith(route)) || isRunning;
  const docked = open && !hidden;

  useEffect(() => {
    try { sessionStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* private mode */ }
    if (open) setMounted(true);
  }, [open]);

  // A closed panel is out of the tab order and the accessibility tree.
  useEffect(() => {
    dockRef.current?.toggleAttribute('inert', !open);
  }, [open, hidden]);

  // Push the page aside (see dock.css: body.cc-docked).
  useEffect(() => {
    document.body.classList.toggle('cc-docked', docked);
    return () => document.body.classList.remove('cc-docked');
  }, [docked]);

  // Dashboard tabs switch without a route change, so re-read while open.
  useEffect(() => {
    setPageContext(readPageContext(location.pathname));
    if (!docked) return;
    const id = window.setInterval(() => setPageContext(readPageContext(location.pathname)), 1200);
    return () => window.clearInterval(id);
  }, [location.pathname, docked]);

  const toggle = useCallback((next?: boolean) => setOpen((o) => (typeof next === 'boolean' ? next : !o)), []);

  // Other parts of the app open Compass without holding a ref to it:
  //   compass:toggle  { open?: boolean }  open, close or flip the panel
  //   compass:ask     { prompt: string }  open the panel and send the prompt
  // The panel's chat picks the prompt up from sessionStorage, so it still
  // arrives when the chat mounts for the first time.
  useEffect(() => {
    const onToggle = (e: Event) => {
      const next = (e as CustomEvent<{ open?: boolean }>).detail?.open;
      toggle(typeof next === 'boolean' ? next : undefined);
    };
    const onAsk = (e: Event) => {
      const prompt = String((e as CustomEvent<{ prompt?: string }>).detail?.prompt || '').trim();
      if (!prompt) return;
      try { sessionStorage.setItem(PENDING_PROMPT_KEY, prompt); } catch { /* private mode */ }
      setOpen(true);
      window.dispatchEvent(new Event('compass:pending'));
    };
    window.addEventListener('compass:toggle', onToggle);
    window.addEventListener('compass:ask', onAsk);
    return () => {
      window.removeEventListener('compass:toggle', onToggle);
      window.removeEventListener('compass:ask', onAsk);
    };
  }, [toggle]);

  // Let buttons elsewhere (the workspace bar) show whether the panel is open.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('compass:state', { detail: { open: docked } }));
  }, [docked]);

  // Focus the composer when the panel opens; give focus back to the launcher when it closes.
  useEffect(() => {
    if (!docked) return;
    const t = window.setTimeout(() => dockRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus(), 380);
    return () => window.clearTimeout(t);
  }, [docked]);

  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggle();
        return;
      }
      // Esc closes the panel only when focus is inside it, so it never
      // fights a dialog or menu elsewhere on the page.
      if (e.key === 'Escape' && open && dockRef.current?.contains(document.activeElement)) {
        if (document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
        setOpen(false);
        window.setTimeout(() => launcherRef.current?.focus(), 0);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [hidden, open, toggle]);

  if (hidden) return null;

  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

  return (
    <>
      <aside
        ref={dockRef}
        className={`cc-dock${open ? ' on' : ''}`}
        aria-label="Compliance Compass"
        aria-hidden={!open}
      >
        {mounted && (
          <ChatPage
            variant="panel"
            pageContext={pageContext}
            onClose={() => {
              setOpen(false);
              window.setTimeout(() => launcherRef.current?.focus(), 0);
            }}
          />
        )}
      </aside>

      {!open && (
        <Tooltip delayDuration={250}>
          <TooltipTrigger asChild>
            <button
              ref={launcherRef}
              type="button"
              className="compliance-assistant-launcher cc-launch"
              onClick={() => toggle(true)}
              aria-label="Open Compliance Compass"
              aria-expanded={false}
            >
              <span className="compliance-assistant-launcher__halo" aria-hidden="true" />
              <span className="cc-launch-mk" aria-hidden="true">
                <img src="/brand/compliance-compass-on-dark.svg" alt="" />
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="left">
            Ask Compass <kbd className="cc-kbd">{isMac ? '⌘' : 'Ctrl'} J</kbd>
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
}
