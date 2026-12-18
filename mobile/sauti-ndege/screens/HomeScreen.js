import { useState, useEffect, useCallback } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../constants/theme';
import {
  View, Text, TouchableOpacity, StyleSheet,
  ScrollView, Animated, ImageBackground
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../lib/supabase';
import { NEARBY_BIRDS_KEY, DISTANCE_UNIT_KEY, DEFAULT_LOCATION_KEY } from '../constants/settingsKeys';
import { haversineKm, formatDistance } from '../utils/geo';
import { isOnline } from '../utils/network';
import { processQueue, consumeFlushSummary } from '../utils/pendingQueue';

const NEARBY_RADIUS_KM = 50; // sightings farther than this aren't "nearby" for birding purposes
const NEARBY_FETCH_LIMIT = 30;
const NEARBY_DISPLAY_COUNT = 6;

const IdentifyCard = ({ icon, title, subtitle, onPress }) => (
  <TouchableOpacity style={styles.identifyCard} onPress={onPress}>
    <View style={styles.identifyIconGlow}>
      <View style={styles.identifyIconContainer}>
        <Ionicons name={icon} size={24} color={theme.colors.primary} />
      </View>
    </View>
    <Text style={styles.identifyTitle}>{title}</Text>
    <Text style={styles.identifySubtitle}>{subtitle}</Text>
  </TouchableOpacity>
);

const SightingCard = ({ sighting, badgeText }) => {
  const bird = sighting.birds;
  const primaryImage = bird?.images?.find(img => img.is_primary);
  return (
    <View style={styles.recentCard}>
      {primaryImage ? (
        <View style={styles.recentImageContainer}>
          <img
            src={primaryImage.image_url}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            alt={bird?.common_name}
          />
        </View>
      ) : (
        <View style={[styles.recentImageContainer, styles.nearbyPlaceholder]}>
          <Text style={{ fontSize: 32 }}>🦅</Text>
        </View>
      )}
      <View style={styles.confidenceBadge}>
        <Text style={styles.confidenceText}>{badgeText}</Text>
      </View>
      <View style={styles.recentCardOverlay}>
        <Text style={styles.recentBirdName}>{bird?.common_name ?? 'Unknown bird'}</Text>
        <Text style={styles.recentLocation}>📍 {sighting.location_name || 'Unnamed location'}</Text>
      </View>
    </View>
  );
};

const formatRelativeTime = (dateString) => {
  const diffMin = Math.floor((Date.now() - new Date(dateString).getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
};

export default function HomeScreen({ navigation }) {
  const [recentSightings, setRecentSightings] = useState([]);
  const [nearbySightings, setNearbySightings] = useState([]);
  const [nearbyEnabled, setNearbyEnabled] = useState(false);
  const [nearbyLocation, setNearbyLocation] = useState(null);
  const [nearbyLoaded, setNearbyLoaded] = useState(false);
  const [queueFlushMessage, setQueueFlushMessage] = useState(null);

  const fetchRecentSightings = async () => {
    const { data, error } = await supabase
      .from('sightings')
      .select('*, birds(*, images:bird_images(*))')
      .order('created_at', { ascending: false })
      .limit(4);

    if (error) {
      console.error('Error fetching recent sightings:', error);
      return;
    }

    setRecentSightings(data || []);
  };

  useEffect(() => {
    fetchRecentSightings();
  }, []);

  // Re-read on focus, not just mount — the settings that drive this
  // (Show Nearby Birds, Default Location, Distance Units) live on the
  // Profile tab, which stays mounted in the background as a sibling tab.
  useFocusEffect(
    useCallback(() => {
      loadNearbySightings();
      flushPendingQueue();
    }, [])
  );

  // Only ever triggered by opening/returning to this screen — there's
  // no background task or persistent connectivity listener here, so a
  // capture made offline resolves the next time the app is open with a
  // connection, not the instant connectivity actually returns.
  const flushPendingQueue = async () => {
    const online = await isOnline();
    if (!online) return;

    await processQueue();
    const summary = await consumeFlushSummary();
    if (summary) {
      const names = summary.map(s => s.commonName).join(', ');
      setQueueFlushMessage(
        summary.length === 1
          ? `Identified while you were offline: ${names}`
          : `Identified ${summary.length} sightings while you were offline: ${names}`
      );
      fetchRecentSightings(); // surface the newly-submitted sighting(s) right away
    }
  };

  const loadNearbySightings = async () => {
    try {
      const [enabled, unit, locationRaw] = await Promise.all([
        AsyncStorage.getItem(NEARBY_BIRDS_KEY),
        AsyncStorage.getItem(DISTANCE_UNIT_KEY),
        AsyncStorage.getItem(DEFAULT_LOCATION_KEY),
      ]);

      const isEnabled = enabled === 'true';
      const distanceUnit = unit || 'km';
      const location = locationRaw ? JSON.parse(locationRaw) : null;

      setNearbyEnabled(isEnabled);
      setNearbyLocation(location);

      if (!isEnabled || !location) {
        setNearbySightings([]);
        setNearbyLoaded(true);
        return;
      }

      const { data, error } = await supabase
        .from('sightings')
        .select('*, birds(*, images:bird_images(*))')
        .order('created_at', { ascending: false })
        .limit(NEARBY_FETCH_LIMIT);

      if (error) {
        console.error('Failed to load nearby sightings', error);
        setNearbySightings([]);
        return;
      }
      const sightings = data || [];

      const withDistance = sightings
        .filter(s => typeof s.latitude === 'number' && typeof s.longitude === 'number')
        .map(s => ({
          ...s,
          distanceKm: haversineKm(location.latitude, location.longitude, s.latitude, s.longitude),
          distanceUnit,
        }))
        .filter(s => s.distanceKm <= NEARBY_RADIUS_KM)
        .sort((a, b) => a.distanceKm - b.distanceKm)
        .slice(0, NEARBY_DISPLAY_COUNT);

      setNearbySightings(withDistance);
    } catch (e) {
      console.error('Failed to load nearby sightings', e);
      setNearbySightings([]);
    } finally {
      setNearbyLoaded(true);
    }
  };
  

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>

      {queueFlushMessage && (
        <TouchableOpacity style={styles.flushBanner} onPress={() => setQueueFlushMessage(null)} activeOpacity={0.8}>
          <Ionicons name="checkmark-circle" size={16} color={theme.colors.primary} />
          <Text style={styles.flushBannerText}>{queueFlushMessage}</Text>
          <Ionicons name="close" size={16} color={theme.colors.textDim} />
        </TouchableOpacity>
      )}

      {/* Hero */}
<View style={styles.heroContainer}>

  {/* Layered background - clipped */}
<View style={{
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    overflow: 'hidden',
    zIndex: 0,
  }}>
    <img
      src="https://cbhvaqscbttfdokbktxj.supabase.co/storage/v1/object/public/bird-images/hero/lilac-breasted-roller-hero.jpg"
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        objectPosition: 'center 30%'
      }}
      alt="Lilac-breasted roller"
    />
    <View style={[styles.heroGradient, {
      background: `
        linear-gradient(180deg, rgba(9,12,9,0.75) 0%, rgba(9,12,9,0.25) 30%, rgba(9,12,9,0.55) 100%),
        linear-gradient(90deg, rgba(9,12,9,0.9) 0%, rgba(9,12,9,0.4) 50%, rgba(9,12,9,0.15) 100%)
      `,
    }]} />
</View>

  {/* Header */}
  <View style={styles.header}>
    <TouchableOpacity>
      <Text style={styles.menuIcon}>☰</Text>
    </TouchableOpacity>
    <View style={styles.logoContainer}>
      <Text style={styles.logoText}>🦅 Sauti ya <Text style={styles.logoAccent}>Ndege</Text></Text>
    </View>
    <TouchableOpacity>
      <Text style={styles.notifIcon}>🔔</Text>
    </TouchableOpacity>
  </View>

  {/* Split content */}
  <View style={styles.heroContent}>
    {/* Left - Text */}
    <View style={styles.heroLeft}>
      <Text style={styles.heroTitle}>Know{'\n'}Every{'\n'}Bird.</Text>
      <Text style={styles.heroSub}>Anywhere in</Text>
      <Text style={styles.heroAccent}>East Africa.</Text>
      <Text style={styles.heroSubtitle}>
        AI-powered bird recognition by sound, photo or sighting.
      </Text>
    </View>
  </View>

  {/* Search bar */}
  <View style={styles.searchBar}>
    <Ionicons name="search" size={16} color={theme.colors.primary} style={{ marginRight: 8 }} />
    <Text style={styles.searchPlaceholder}>Search birds, calls, places...</Text>
    <Ionicons name="options-outline" size={16} color={theme.colors.textDim} />
  </View>

</View>

      {/* Identify Section */}
<View style={styles.section}>
  <View style={styles.identifySectionCard}>
    <View style={styles.sectionHeader}>
      <Ionicons name="sparkles" size={18} color={theme.colors.primary} style={{ marginRight: theme.spacing.sm }} />
      <Text style={styles.sectionTitle}>Identify a bird</Text>
      <Ionicons name="chevron-forward" size={18} color={theme.colors.textDim} />
    </View>
    <View style={styles.identifyCards}>
      <IdentifyCard
        icon="mic"
        title="By Sound"
        subtitle="Record or upload a bird sound"
        onPress={() => navigation.navigate('Recording')}
      />
      <IdentifyCard
        icon="camera"
        title="By Photo"
        subtitle="Take or upload a photo"
        onPress={() => navigation.navigate('PhotoIdentify')}
      />
      <IdentifyCard
        icon="eye-outline"
        title="By Sight"
        subtitle="Describe what you saw"
        onPress={() => navigation.navigate('BrowseTab')}
      />
    </View>
  </View>
</View>

      {/* Checklist */}
      <View style={styles.section}>
        <TouchableOpacity
          style={styles.checklistCard}
          activeOpacity={0.8}
          onPress={() => navigation.navigate('Checklist')}
        >
          <Ionicons name="clipboard-outline" size={26} color={theme.colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.checklistTitle}>Start a checklist</Text>
            <Text style={styles.checklistSubtitle}>Record every bird you see on an outing</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textDim} />
        </TouchableOpacity>
      </View>

      {/* Recent Sightings */}
      {recentSightings.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionIcon}>📍</Text>
            <Text style={styles.sectionTitle}>Recent Sightings</Text>
            <TouchableOpacity>
              <Text style={styles.viewAllText}>View all →</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {recentSightings.map((sighting) => (
              <SightingCard key={sighting.id} sighting={sighting} badgeText={formatRelativeTime(sighting.created_at)} />
            ))}
          </ScrollView>
        </View>
      )}

      {/* Nearby Sightings — only shown when the user has opted in via
          Profile > Birding Preferences > Show Nearby Birds */}
      {nearbyEnabled && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="radio-outline" size={18} color={theme.colors.primary} style={{ marginRight: theme.spacing.sm }} />
            <Text style={styles.sectionTitle}>Nearby Sightings</Text>
          </View>

          {!nearbyLocation && nearbyLoaded && (
            <View style={styles.nearbyNudge}>
              <Text style={styles.nearbyNudgeText}>
                Set a default location in Profile to see sightings reported near you.
              </Text>
              <TouchableOpacity onPress={() => navigation.navigate('ProfileTab')}>
                <Text style={styles.nearbyNudgeLink}>Go to Profile →</Text>
              </TouchableOpacity>
            </View>
          )}

          {nearbyLocation && nearbyLoaded && nearbySightings.length === 0 && (
            <View style={styles.nearbyNudge}>
              <Text style={styles.nearbyNudgeText}>
                No sightings reported within {NEARBY_RADIUS_KM}km yet — check back as more birders log sightings nearby.
              </Text>
            </View>
          )}

          {nearbyLocation && nearbySightings.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {nearbySightings.map((sighting) => (
                <SightingCard key={sighting.id} sighting={sighting} badgeText={formatDistance(sighting.distanceKm, sighting.distanceUnit)} />
              ))}
            </ScrollView>
          )}
        </View>
      )}

      {/* Explore Section */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="compass-outline" size={18} color={theme.colors.primary} />
          <Text style={styles.sectionTitle}>Explore</Text>
        </View>
        <View style={styles.exploreGrid}>
          {[
            { icon: 'binoculars-outline', title: 'Birds', subtitle: 'Explore species in East Africa', image: 'https://cbhvaqscbttfdokbktxj.supabase.co/storage/v1/object/public/bird-images/explore-cards/birds-card.jpg', onPress: () => navigation.navigate('BrowseTab') },
            { icon: 'book-outline', title: 'Field Guide', subtitle: 'Learn calls, behaviors and habitats', image: 'https://cbhvaqscbttfdokbktxj.supabase.co/storage/v1/object/public/bird-images/explore-cards/field-guide-card.jpg', onPress: () => navigation.navigate('BrowseTab') },
            { icon: 'navigate-outline', title: 'Hotspots', subtitle: 'Discover best places for birding', image: 'https://cbhvaqscbttfdokbktxj.supabase.co/storage/v1/object/public/bird-images/explore-cards/hotspots-card.jpg', onPress: () => navigation.navigate('Hotspots') },
            { icon: 'trophy-outline', title: 'Life List', subtitle: 'Track your streaks and achievements', image: 'https://cbhvaqscbttfdokbktxj.supabase.co/storage/v1/object/public/bird-images/explore-cards/life-list-card.jpg', onPress: () => navigation.navigate('LifeList') },
          ].map((item, index) => (
              <TouchableOpacity key={index} style={styles.exploreCard} onPress={item.onPress}>
              <ImageBackground source={{ uri: item.image }} style={styles.exploreCardBg} imageStyle={{ borderRadius: theme.radius.lg }} resizeMode="cover">
                <View style={styles.exploreOverlay} />
                <View>
                  <Ionicons name={item.icon} size={26} color={theme.colors.primary} style={{ marginBottom: theme.spacing.sm }} />
                  <Text style={styles.exploreTitle}>{item.title}</Text>
                  <Text style={styles.exploreSubtitle}>{item.subtitle}</Text>
                </View>
                <View style={styles.exploreArrowCircle}>
                  <Ionicons name="arrow-forward" size={14} color={theme.colors.text} />
                </View>
              </ImageBackground>
                </TouchableOpacity>
                ))}
        </View>
      </View>

      <View style={{ height: 100 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  flushBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: theme.colors.primaryDim,
    paddingVertical: 10, paddingHorizontal: theme.spacing.md,
  },
  flushBannerText: { flex: 1, fontSize: 12.5, color: theme.colors.text, fontWeight: '600' },
  heroContainer: {
  position: 'relative',
  overflow: 'visible', 
  paddingBottom: theme.spacing.lg,
  borderBottomWidth: 1,
  borderBottomColor: theme.colors.cardBorder,
  minHeight: 340,
  },
  heroGradient: {
  position: 'absolute',
  top: 0, left: 0, right: 0, bottom: 0,
  zIndex: 1,
  },
  heroBg: {
  position: 'absolute',
  top: 0, left: 0, right: 0, bottom: 0,
  },
  heroOverlay: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    zIndex: 1,
  },
  header: {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  paddingHorizontal: theme.spacing.md,
  paddingTop: 50,
  paddingBottom: theme.spacing.sm,
  zIndex: 3,
  position: 'relative',
  },
  heroContent: {
  flexDirection: 'row',
  paddingHorizontal: theme.spacing.md,
  paddingTop: theme.spacing.sm,
  alignItems: 'center',
  minHeight: 220,
  zIndex: 2,
  position: 'relative',
  },
  menuIcon: { fontSize: 24, color: theme.colors.text },
  logoContainer: { alignItems: 'center' },
  logoText: { fontSize: 18, fontWeight: 'bold', color: theme.colors.text },
  logoAccent: { color: theme.colors.primary },
  notifIcon: { fontSize: 24 },
  heroText: {
    position: 'absolute',
    bottom: 20,
    left: theme.spacing.md,
    right: theme.spacing.md,
    zIndex: 2,
  },
  heroLeft: {
  flex: 1, 
  zIndex: 2,
  paddingRight: theme.spacing.sm,
  },
  heroRight: {
  flex: 0.9,
  height: 220,
  position: 'relative',
  overflow: 'hidden',
  zIndex: 2,
  },
  heroTitle: {
  fontSize: 38,
  fontWeight: 'bold',
  color: theme.colors.text,
  lineHeight: 44,
  letterSpacing: -1,
  },
  heroSub: {
  fontSize: 13,
  color: theme.colors.textSecondary,
  marginTop: 6,
  },
  heroAccent: {
  fontSize: 22,
  fontWeight: 'bold',
  color: theme.colors.primary,
  marginBottom: 8,
  },
  heroSubtitle: {
  fontSize: 12,
  color: theme.colors.textDim,
  lineHeight: 18,
  marginBottom: 0,
  },
  searchBar: {
  flexDirection: 'row',
  alignItems: 'center',
  backgroundColor: 'rgba(255,255,255,0.06)',
  borderRadius: 30,
  paddingHorizontal: 16,
  paddingVertical: 12,
  borderWidth: 1,
  borderColor: 'rgba(126,217,87,0.3)',
  marginHorizontal: theme.spacing.md,
  marginTop: theme.spacing.md,
  zIndex: 3,
  position: 'relative',
  },
  searchPlaceholder: {
  color: theme.colors.textDim,
  fontSize: 13,
  flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: theme.spacing.md,
  },
  sectionIcon: { fontSize: 18, marginRight: theme.spacing.sm },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: theme.colors.text,
    flex: 1,
  },
  viewAllText: { color: theme.colors.primary, fontSize: 14 },
  identifyCards: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  identifyCard: {
  flex: 1,
  backgroundColor: 'rgba(255,255,255,0.02)', // very faint lift, not fully transparent
  borderRadius: theme.radius.md,
  padding: theme.spacing.sm,
  alignItems: 'center',
  },
  identifySectionCard: {
  backgroundColor: theme.colors.surface, // #111411, a step brighter than card
  borderRadius: theme.radius.lg,
  borderWidth: 1,
  borderColor: 'rgba(126,217,87,0.15)', // green-tinted border instead of near-invisible cardBorder
  padding: theme.spacing.md,
  },
  identifyIconGlow: {
  width: 60,
  height: 60,
  borderRadius: 30,
  alignItems: 'center',
  justifyContent: 'center',
  marginBottom: theme.spacing.sm,
  shadowColor: theme.colors.primary,
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.5,
  shadowRadius: 12,
  elevation: 6, // Android glow approximation
  },
  identifyIconContainer: {
  width: 52,
  height: 52,
  borderRadius: 26,
  backgroundColor: '#0A2A0A',
  alignItems: 'center',
  justifyContent: 'center',
  borderWidth: 1,
  borderColor: theme.colors.primary,
  },
  identifyTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.colors.text,
    textAlign: 'center',
    marginBottom: 4,
  },
  identifySubtitle: {
    fontSize: 11,
    color: theme.colors.textDim,
    textAlign: 'center',
    lineHeight: 15,
  },
  recentCard: {
    width: 160,
    height: 220,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    marginRight: theme.spacing.sm,
    backgroundColor: theme.colors.card,
    position: 'relative',
  },
  recentImageContainer: {
    width: '100%',
    height: '100%',
    position: 'absolute',
  },
  confidenceBadge: {
    position: 'absolute',
    top: theme.spacing.sm,
    right: theme.spacing.sm,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: 8,
    paddingVertical: 3,
    zIndex: 1,
  },
  confidenceText: {
    color: '#000',
    fontSize: 11,
    fontWeight: 'bold',
  },
  recentCardOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: theme.spacing.sm,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  recentBirdName: {
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  recentLocation: {
    color: theme.colors.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  nearbyPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface,
  },
  checklistCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(126,217,87,0.15)',
    padding: theme.spacing.md,
  },
  checklistTitle: { fontSize: 16, fontWeight: '600', color: theme.colors.text },
  checklistSubtitle: { fontSize: 13, color: theme.colors.textDim, marginTop: 2 },
  nearbyNudge: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  nearbyNudgeText: {
    fontSize: 13,
    color: theme.colors.textDim,
    lineHeight: 19,
  },
  nearbyNudgeLink: {
    fontSize: 13,
    color: theme.colors.primary,
    fontWeight: '600',
    marginTop: theme.spacing.sm,
  },
  exploreGrid: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  exploreCard: {
  flex: 1,
  height: 170, 
  borderRadius: theme.radius.lg,
  overflow: 'hidden',
  },
  exploreCardBg: {
  flex: 1,
  padding: theme.spacing.md,
  justifyContent: 'space-between', 
  },
  exploreOverlay: {
  position: 'absolute',
  top: 0, left: 0, right: 0, bottom: 0,
   backgroundColor: 'rgba(0,0,0,0.65)', 
  },
  exploreTitle: {
  fontSize: 15,
  fontWeight: '600',
  color: theme.colors.text,
  marginBottom: 4,
  },
  exploreSubtitle: {
  fontSize: 11,
  color: theme.colors.textSecondary,
  lineHeight: 15,
  },
  exploreArrowCircle: {
  width: 26,
  height: 26,
  borderRadius: 13,
  backgroundColor: 'rgba(255,255,255,0.15)',
  alignItems: 'center',
  justifyContent: 'center',
  marginTop: theme.spacing.sm,
  }
});