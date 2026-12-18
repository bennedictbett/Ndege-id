import { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image, TextInput,
  FlatList, Modal, ActivityIndicator, Alert,
} from 'react-native';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { theme } from '../constants/theme';
import { getBirds } from '../utils/birdsRepository';
import {
  getActiveChecklist, getChecklistHistory, saveActiveChecklist,
  newChecklist, discardActiveChecklist, finishChecklist,
} from '../utils/checklist';

function formatDuration(startedAt, now) {
  const minutes = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 60000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function birdImage(bird) {
  const img = bird.images?.find((i) => i.is_primary) || bird.images?.[0];
  return img?.image_url || bird.image_url || null;
}

export default function ChecklistScreen({ navigation }) {
  const [loading, setLoading] = useState(true);
  const [checklist, setChecklist] = useState(null);
  const [history, setHistory] = useState([]);
  const [starting, setStarting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [now, setNow] = useState(Date.now());

  const [pickerVisible, setPickerVisible] = useState(false);
  const [allBirds, setAllBirds] = useState([]);
  const [loadingBirds, setLoadingBirds] = useState(false);
  const [search, setSearch] = useState('');

  // Only persist after the initial load, so an empty state never
  // overwrites a checklist that's still being read from storage.
  const loaded = useRef(false);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const [active, past] = await Promise.all([getActiveChecklist(), getChecklistHistory()]);
        if (cancelled) return;
        setChecklist(active);
        setHistory(past);
        setLoading(false);
        loaded.current = true;
      })();
      return () => { cancelled = true; };
    }, [])
  );

  useEffect(() => {
    if (!loaded.current || !checklist) return;
    saveActiveChecklist(checklist);
  }, [checklist]);

  useEffect(() => {
    if (!checklist) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [checklist?.id]);

  const handleStart = async () => {
    setStarting(true);
    const base = newChecklist();
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const loc = await Location.getCurrentPositionAsync({});
        base.latitude = loc.coords.latitude;
        base.longitude = loc.coords.longitude;
        try {
          const geocode = await Location.reverseGeocodeAsync(loc.coords);
          base.locationName = geocode[0]?.city || geocode[0]?.region || '';
        } catch {
          // Reverse geocoding isn't available everywhere; coordinates still work.
        }
      }
    } catch (e) {
      console.warn('Could not get location for checklist', e);
    }
    await saveActiveChecklist(base);
    setNow(Date.now());
    setChecklist(base);
    setStarting(false);
  };

  const updateSpecies = (updater) =>
    setChecklist((prev) => ({ ...prev, species: updater(prev.species) }));

  const addSpecies = (bird) => {
    updateSpecies((species) =>
      species.some((s) => s.bird.id === bird.id)
        ? species.map((s) => (s.bird.id === bird.id ? { ...s, count: s.count + 1 } : s))
        : [...species, { bird, count: 1 }]
    );
    setPickerVisible(false);
    setSearch('');
  };

  const changeCount = (birdId, delta) =>
    updateSpecies((species) =>
      species
        .map((s) => (s.bird.id === birdId ? { ...s, count: s.count + delta } : s))
        .filter((s) => s.count > 0)
    );

  const openPicker = () => {
    setPickerVisible(true);
    if (allBirds.length === 0) {
      setLoadingBirds(true);
      getBirds()
        .then(({ birds }) => setAllBirds(birds))
        .finally(() => setLoadingBirds(false));
    }
  };

  const handleDiscard = () => {
    Alert.alert('Discard checklist?', 'This will delete the checklist and everything on it.', [
      { text: 'Keep going', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          await discardActiveChecklist();
          setChecklist(null);
        },
      },
    ]);
  };

  const handleFinish = async () => {
    setFinishing(true);
    try {
      const done = await finishChecklist(checklist);
      setChecklist(null);
      setHistory(await getChecklistHistory());
      Alert.alert(
        'Checklist saved',
        `${done.species.length} species added to the map and your Life List.`
      );
    } catch (e) {
      console.error('Error finishing checklist:', e);
      Alert.alert(
        "Couldn't save checklist",
        'Your checklist is still here. Check your connection and try again.'
      );
    } finally {
      setFinishing(false);
    }
  };

  const filteredBirds = allBirds.filter((b) =>
    b.common_name?.toLowerCase().includes(search.toLowerCase()) ||
    b.scientific_name?.toLowerCase().includes(search.toLowerCase())
  );

  const Header = ({ title }) => (
    <View style={styles.header}>
      <TouchableOpacity onPress={() => navigation.goBack()}>
        <Ionicons name="arrow-back" size={24} color={theme.colors.text} />
      </TouchableOpacity>
      <Text style={styles.headerTitle}>{title}</Text>
      <View style={{ width: 24 }} />
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  if (!checklist) {
    return (
      <View style={styles.container}>
        <Header title="Checklist" />
        <FlatList
          data={history}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <View style={styles.startCard}>
              <Ionicons name="clipboard-outline" size={40} color={theme.colors.primary} />
              <Text style={styles.startTitle}>Start a checklist</Text>
              <Text style={styles.startText}>
                Record every bird you see or hear on an outing. When you finish, each species is
                added to the map and your Life List.
              </Text>
              <TouchableOpacity style={styles.primaryButton} onPress={handleStart} disabled={starting}>
                {starting ? (
                  <ActivityIndicator color={theme.colors.background} />
                ) : (
                  <Text style={styles.primaryButtonText}>Start checklist</Text>
                )}
              </TouchableOpacity>
              {history.length > 0 && <Text style={styles.sectionLabel}>Past checklists</Text>}
            </View>
          }
          renderItem={({ item }) => (
            <View style={styles.historyCard}>
              <Text style={styles.historyTitle}>
                {item.locationName || 'Unnamed location'}
              </Text>
              <Text style={styles.historyMeta}>
                {new Date(item.startedAt).toLocaleDateString()} · {item.species.length} species ·{' '}
                {formatDuration(item.startedAt, new Date(item.endedAt).getTime())}
              </Text>
              <Text style={styles.historySpecies} numberOfLines={2}>
                {item.species.map((s) => `${s.common_name} (${s.count})`).join(', ')}
              </Text>
            </View>
          )}
        />
      </View>
    );
  }

  const totalIndividuals = checklist.species.reduce((sum, s) => sum + s.count, 0);

  return (
    <View style={styles.container}>
      <Header title="Checklist in progress" />

      <View style={styles.summaryCard}>
        <TextInput
          style={styles.locationInput}
          placeholder="Location name"
          placeholderTextColor={theme.colors.textDim}
          value={checklist.locationName}
          onChangeText={(text) => setChecklist((prev) => ({ ...prev, locationName: text }))}
        />
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{checklist.species.length}</Text>
            <Text style={styles.statLabel}>Species</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{totalIndividuals}</Text>
            <Text style={styles.statLabel}>Birds</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{formatDuration(checklist.startedAt, now)}</Text>
            <Text style={styles.statLabel}>Duration</Text>
          </View>
        </View>
        {checklist.latitude == null && (
          <Text style={styles.helperText}>
            No GPS location was captured. Type a place name so the sightings can be saved.
          </Text>
        )}
      </View>

      <FlatList
        data={checklist.species}
        keyExtractor={(item) => item.bird.id.toString()}
        contentContainerStyle={styles.content}
        ListEmptyComponent={
          <Text style={styles.emptyText}>No species yet. Tap “Add species” as you spot birds.</Text>
        }
        renderItem={({ item }) => {
          const image = birdImage(item.bird);
          return (
            <View style={styles.speciesRow}>
              {image ? (
                <Image source={{ uri: image }} style={styles.speciesImage} />
              ) : (
                <View style={[styles.speciesImage, styles.imagePlaceholder]}>
                  <Text style={{ fontSize: 20 }}>🦅</Text>
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.speciesName}>{item.bird.common_name}</Text>
                <Text style={styles.speciesScientific}>{item.bird.scientific_name}</Text>
              </View>
              <View style={styles.counter}>
                <TouchableOpacity onPress={() => changeCount(item.bird.id, -1)} hitSlop={8}>
                  <Ionicons
                    name={item.count === 1 ? 'trash-outline' : 'remove-circle-outline'}
                    size={26}
                    color={theme.colors.textSecondary}
                  />
                </TouchableOpacity>
                <Text style={styles.countText}>{item.count}</Text>
                <TouchableOpacity onPress={() => changeCount(item.bird.id, 1)} hitSlop={8}>
                  <Ionicons name="add-circle" size={26} color={theme.colors.primary} />
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
      />

      <View style={styles.footer}>
        <TouchableOpacity style={styles.addButton} onPress={openPicker}>
          <Ionicons name="add" size={20} color={theme.colors.primaryLight} />
          <Text style={styles.addButtonText}>Add species</Text>
        </TouchableOpacity>
        <View style={styles.footerRow}>
          <TouchableOpacity style={styles.discardButton} onPress={handleDiscard} disabled={finishing}>
            <Text style={styles.discardText}>Discard</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.primaryButton,
              { flex: 1 },
              (checklist.species.length === 0 || (checklist.latitude == null && !checklist.locationName.trim())) &&
                styles.disabled,
            ]}
            disabled={
              finishing ||
              checklist.species.length === 0 ||
              (checklist.latitude == null && !checklist.locationName.trim())
            }
            onPress={handleFinish}
          >
            {finishing ? (
              <ActivityIndicator color={theme.colors.background} />
            ) : (
              <Text style={styles.primaryButtonText}>Finish checklist</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <Modal visible={pickerVisible} animationType="slide" onRequestClose={() => setPickerVisible(false)}>
        <View style={styles.pickerContainer}>
          <View style={styles.pickerHeader}>
            <Text style={styles.headerTitle}>Add species</Text>
            <TouchableOpacity onPress={() => setPickerVisible(false)}>
              <Ionicons name="close" size={26} color={theme.colors.text} />
            </TouchableOpacity>
          </View>
          <View style={styles.searchContainer}>
            <Ionicons name="search" size={18} color={theme.colors.textDim} style={{ marginRight: theme.spacing.sm }} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search species..."
              placeholderTextColor={theme.colors.textDim}
              value={search}
              onChangeText={setSearch}
              autoFocus
            />
          </View>
          {loadingBirds ? (
            <ActivityIndicator size="large" color={theme.colors.primary} style={{ marginTop: 40 }} />
          ) : (
            <FlatList
              data={filteredBirds}
              keyExtractor={(item) => item.id.toString()}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 40 }}
              renderItem={({ item }) => {
                const image = birdImage(item);
                const entry = checklist.species.find((s) => s.bird.id === item.id);
                return (
                  <TouchableOpacity style={styles.pickerRow} onPress={() => addSpecies(item)} activeOpacity={0.7}>
                    {image ? (
                      <Image source={{ uri: image }} style={styles.pickerImage} />
                    ) : (
                      <View style={[styles.pickerImage, styles.imagePlaceholder]}>
                        <Text style={{ fontSize: 20 }}>🦅</Text>
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.speciesName}>{item.common_name}</Text>
                      <Text style={styles.speciesScientific}>{item.scientific_name}</Text>
                    </View>
                    {entry && (
                      <View style={styles.badge}>
                        <Text style={styles.badgeText}>{entry.count}</Text>
                      </View>
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.background, paddingTop: 50 },
  centered: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: theme.spacing.md, paddingBottom: theme.spacing.xxl },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  headerTitle: { fontSize: 17, fontWeight: '700', color: theme.colors.text },
  startCard: { alignItems: 'center', paddingVertical: theme.spacing.lg, gap: theme.spacing.sm },
  startTitle: { fontSize: 20, fontWeight: '700', color: theme.colors.text },
  startText: {
    fontSize: 14,
    color: theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: theme.spacing.sm,
  },
  sectionLabel: {
    alignSelf: 'flex-start',
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.lg,
  },
  primaryButton: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.xl,
    alignItems: 'center',
  },
  primaryButtonText: { fontSize: 15, fontWeight: '700', color: theme.colors.background },
  disabled: { opacity: 0.4 },
  historyCard: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
  },
  historyTitle: { fontSize: 15, fontWeight: '600', color: theme.colors.text },
  historyMeta: { fontSize: 12, color: theme.colors.textDim, marginTop: 2 },
  historySpecies: { fontSize: 13, color: theme.colors.textSecondary, marginTop: theme.spacing.sm },
  summaryCard: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    marginHorizontal: theme.spacing.md,
    padding: theme.spacing.md,
  },
  locationInput: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '600',
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.cardBorder,
    paddingBottom: theme.spacing.sm,
  },
  statsRow: { flexDirection: 'row', marginTop: theme.spacing.md },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 20, fontWeight: '700', color: theme.colors.text },
  statLabel: { fontSize: 12, color: theme.colors.textDim },
  helperText: { fontSize: 12, color: theme.colors.warning, marginTop: theme.spacing.sm },
  emptyText: { color: theme.colors.textDim, textAlign: 'center', marginTop: theme.spacing.lg },
  speciesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    padding: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
  speciesImage: { width: 48, height: 48, borderRadius: theme.radius.md },
  imagePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface,
  },
  speciesName: { fontSize: 14, fontWeight: '600', color: theme.colors.text },
  speciesScientific: { fontSize: 12, fontStyle: 'italic', color: theme.colors.textDim },
  counter: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  countText: {
    minWidth: 24,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: theme.colors.text,
  },
  footer: {
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.divider,
  },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.xs,
    borderWidth: 1,
    borderColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingVertical: theme.spacing.sm + 2,
  },
  addButtonText: { fontSize: 14, fontWeight: '600', color: theme.colors.primaryLight },
  discardButton: { paddingHorizontal: theme.spacing.md, paddingVertical: theme.spacing.md },
  discardText: { fontSize: 14, fontWeight: '600', color: theme.colors.danger },
  pickerContainer: { flex: 1, backgroundColor: theme.colors.background, paddingTop: 50 },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    marginHorizontal: theme.spacing.md,
    marginBottom: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
  },
  searchInput: {
    flex: 1,
    paddingVertical: theme.spacing.sm,
    color: theme.colors.text,
    fontSize: 14,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  pickerImage: { width: 48, height: 48, borderRadius: theme.radius.md },
  badge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: theme.colors.primaryDim,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { fontSize: 12, fontWeight: '700', color: theme.colors.primaryLight },
});
