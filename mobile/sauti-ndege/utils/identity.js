import { supabase } from '../lib/supabase';

/**
 * Makes sure every device has a Supabase session — anonymous by
 * default — before the person ever opens "Back Up Life List". This is
 * what syncAddToCloud/syncRemoveFromCloud key their rows on, so a
 * backup exists to link an email to later even if the person never
 * visits the backup screen themselves.
 */
export async function ensureAnonymousSession() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) return session;
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
    return data.session;
  } catch (e) {
    console.warn('Failed to start anonymous session', e);
    return null;
  }
}

/**
 * Returns the email linked to this device's account, or null if the
 * session is still anonymous (no email has been linked yet).
 */
export async function getLinkedEmail() {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    return user?.email ?? null;
  } catch (e) {
    console.warn('Failed to read linked email', e);
    return null;
  }
}

/**
 * Sends a 6-digit one-time code to the given email, to link it to
 * this device's (anonymous) account. No password involved.
 */
export async function requestEmailLinkCode(email) {
  const { error } = await supabase.auth.updateUser({ email });
  if (error) throw error;
}

/**
 * Verifies the code the person typed in and completes linking the
 * email to this device's account.
 */
export async function verifyEmailLinkCode(email, token) {
  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token,
    type: 'email_change',
  });
  if (error) throw error;
  return data;
}

/**
 * Best-effort upsert of one Life List entry to the cloud. Callers
 * never await this — a failure here just means the next successful
 * sync catches it up, and it silently does nothing if there's no
 * session yet (ensureAnonymousSession failed, e.g. offline at launch).
 *
 * Assumes a `life_list_backups` table: user_id (uuid), bird_id (int),
 * date_seen (timestamptz), with a unique constraint on
 * (user_id, bird_id) so upsert works, and RLS restricting each row to
 * its own user_id.
 */
export async function syncAddToCloud(birdId, dateSeen) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    await supabase.from('life_list_backups').upsert(
      { user_id: session.user.id, bird_id: birdId, date_seen: dateSeen },
      { onConflict: 'user_id,bird_id' }
    );
  } catch (e) {
    console.warn('Cloud sync (add) failed, local copy is still safe', e);
  }
}

export async function syncRemoveFromCloud(birdId) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return;
    await supabase.from('life_list_backups')
      .delete()
      .eq('user_id', session.user.id)
      .eq('bird_id', birdId);
  } catch (e) {
    console.warn('Cloud sync (remove) failed, local copy is still safe', e);
  }
}

/**
 * Pushes every entry currently in the local Life List to the cloud.
 * Used once, right after linking an email for the first time, so
 * everything already on this device is covered by the backup — not
 * just entries added afterward.
 */
export async function pushFullLifeListToCloud(lifeList) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session || lifeList.length === 0) return;
  const rows = lifeList.map(b => ({
    user_id: session.user.id,
    bird_id: b.id,
    date_seen: b.date_seen,
  }));
  const { error } = await supabase
    .from('life_list_backups')
    .upsert(rows, { onConflict: 'user_id,bird_id' });
  if (error) throw error;
}

/**
 * Pulls the cloud copy of the Life List for the currently signed-in
 * (email-linked) account — used on a new device after recovery, to
 * merge with whatever's stored locally. Returns [{ bird_id, date_seen }],
 * not full bird records — the caller reconstructs those via getBirds().
 */
export async function fetchCloudLifeList() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return [];
  const { data, error } = await supabase
    .from('life_list_backups')
    .select('bird_id, date_seen')
    .eq('user_id', session.user.id);
  if (error) throw error;
  return data || [];
}