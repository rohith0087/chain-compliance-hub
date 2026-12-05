import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

/**
 * The refreshed workspace (top-bar shell + new Home), behind a switch.
 *
 * Order of precedence:
 *  1. The user's own choice on this device ("Try the new workspace" /
 *     "Back to the classic layout"), kept in localStorage.
 *  2. The organization's `workspace_v3` flag (organization_feature_flags),
 *     then the flag's default (feature_flags). Missing flag = off.
 */

const PREF_KEY = 'ws3_pref';
const EVENT = 'ws3:pref';

type Pref = 'on' | 'off' | null;

function readPref(): Pref {
  try {
    const v = localStorage.getItem(PREF_KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

/** Turn the new workspace on or off for this browser. */
export function setWorkspaceV3Preference(on: boolean) {
  try {
    localStorage.setItem(PREF_KEY, on ? 'on' : 'off');
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useWorkspaceV3(organizationId?: string | null) {
  const [pref, setPref] = useState<Pref>(readPref);
  const [orgEnabled, setOrgEnabled] = useState(false);

  useEffect(() => {
    const sync = () => setPref(readPref());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!organizationId) return;
    (async () => {
      // feature_flags tables aren't in the generated types.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const client = supabase as any;
      const [{ data: flag }, { data: override }] = await Promise.all([
        client.from('feature_flags').select('default_enabled').eq('key', 'workspace_v3').maybeSingle(),
        client
          .from('organization_feature_flags')
          .select('enabled, expires_at')
          .eq('organization_id', organizationId)
          .eq('organization_type', 'buyer')
          .eq('feature_key', 'workspace_v3')
          .maybeSingle(),
      ]);
      if (!active) return;
      if (override && (!override.expires_at || new Date(override.expires_at) > new Date())) setOrgEnabled(override.enabled === true);
      else setOrgEnabled(flag?.default_enabled === true);
    })().catch(() => {
      if (active) setOrgEnabled(false);
    });
    return () => {
      active = false;
    };
  }, [organizationId]);

  const enabled = pref === 'on' ? true : pref === 'off' ? false : orgEnabled;
  const toggle = useCallback((on: boolean) => setWorkspaceV3Preference(on), []);
  return { enabled, setEnabled: toggle };
}
