import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { addToLifeList } from '../screens/LifeListScreen';

const ACTIVE_KEY = 'ndege_active_checklist';
const HISTORY_KEY = 'ndege_checklist_history';
const HISTORY_LIMIT = 50;

async function readJson(key, fallback) {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    console.warn(`Failed to read ${key}`, e);
    return fallback;
  }
}

export const getActiveChecklist = () => readJson(ACTIVE_KEY, null);

export const getChecklistHistory = () => readJson(HISTORY_KEY, []);

/**
 * The active checklist lives only on this device until it's finished,
 * so a checklist started in the field survives the app being closed or
 * having no signal.
 */
export async function saveActiveChecklist(checklist) {
  await AsyncStorage.setItem(ACTIVE_KEY, JSON.stringify(checklist));
}

export function newChecklist({ latitude = null, longitude = null, locationName = '' } = {}) {
  return {
    id: `${Date.now()}`,
    startedAt: new Date().toISOString(),
    latitude,
    longitude,
    locationName,
    species: [], // [{ bird, count }]
  };
}

export async function discardActiveChecklist() {
  await AsyncStorage.removeItem(ACTIVE_KEY);
}

/**
 * Submits each species as a sighting and adds it to the Life List,
 * then moves the checklist into history. If saving the sightings
 * fails (e.g. offline) this throws and the checklist stays active, so
 * nothing is lost and finishing can simply be retried.
 */
export async function finishChecklist(checklist) {
  if (checklist.species.length === 0) {
    throw new Error('Checklist has no species');
  }

  const rows = checklist.species.map(({ bird }) => ({
    bird_id: bird.id,
    latitude: checklist.latitude,
    longitude: checklist.longitude,
    location_name: checklist.locationName?.trim() || null,
  }));
  const { error } = await supabase.from('sightings').insert(rows);
  if (error) throw error;

  for (const { bird } of checklist.species) {
    await addToLifeList(bird);
  }

  const completed = {
    id: checklist.id,
    startedAt: checklist.startedAt,
    endedAt: new Date().toISOString(),
    locationName: checklist.locationName?.trim() || null,
    species: checklist.species.map(({ bird, count }) => ({
      bird_id: bird.id,
      common_name: bird.common_name,
      count,
    })),
  };
  const history = await getChecklistHistory();
  await AsyncStorage.setItem(
    HISTORY_KEY,
    JSON.stringify([completed, ...history].slice(0, HISTORY_LIMIT))
  );
  await discardActiveChecklist();
  return completed;
}
