import { useState, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  ActivityIndicator, Alert, ScrollView,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../constants/theme';
import { LIFE_LIST_KEY } from './LifeListScreen';
import { getBirds } from '../utils/birdsRepository';
import {
  getLinkedEmail, requestEmailLinkCode, verifyEmailLinkCode,
  pushFullLifeListToCloud, fetchCloudLifeList,
} from '../utils/identity';

// 'checking' | 'unlinked' | 'codeSent' | 'linked'
export default function BackupRecoveryScreen({ navigation }) {
  const [step, setStep] = useState('checking');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [linkedEmail, setLinkedEmail] = useState(null);

  useEffect(() => {
    getLinkedEmail().then(existing => {
      if (existing) {
        setLinkedEmail(existing);
        setStep('linked');
      } else {
        setStep('unlinked');
      }
    });
  }, []);

  const handleRequestCode = async () => {
    if (!email.includes('@')) {
      Alert.alert('Enter a valid email', 'We need a real email address to send the code to.');
      return;
    }
    setBusy(true);
    try {
      await requestEmailLinkCode(email.trim());
      setStep('codeSent');
    } catch (e) {
      Alert.alert('Could not send code', e.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCode = async () => {
    if (code.trim().length < 6) {
      Alert.alert('Enter the code', 'Type the 6-digit code we emailed you.');
      return;
    }
    setBusy(true);
    try {
      await verifyEmailLinkCode(email.trim(), code.trim());
      await reconcileLifeList();
      setLinkedEmail(email.trim());
      setStep('linked');
    } catch (e) {
      Alert.alert('Could not verify code', e.message || 'Check the code and try again.');
    } finally {
      setBusy(false);
    }
  };

  // Merges the cloud copy (from a previous device, if any) with what's
  // already on this device, then pushes the merged result back up so
  // both sides match. Runs once, right after linking succeeds.
  const reconcileLifeList = async () => {
    const localRaw = await AsyncStorage.getItem(LIFE_LIST_KEY);
    const local = localRaw ? JSON.parse(localRaw) : [];
    const localIds = new Set(local.map(b => b.id));

    const cloud = await fetchCloudLifeList();
    const missingIds = cloud
      .map(c => c.bird_id)
      .filter(id => !localIds.has(id));

    let merged = local;
    if (missingIds.length > 0) {
      const { birds } = await getBirds();
      const byId = new Map(birds.map(b => [b.id, b]));
      const dateById = new Map(cloud.map(c => [c.bird_id, c.date_seen]));
      const restored = missingIds
        .map(id => byId.get(id))
        .filter(Boolean)
        .map(b => ({ ...b, date_seen: dateById.get(b.id) }));
      merged = [...restored, ...local];
      await AsyncStorage.setItem(LIFE_LIST_KEY, JSON.stringify(merged));
    }

    await pushFullLifeListToCloud(merged);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
        <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
      </TouchableOpacity>

      <Text style={styles.icon}>☁️</Text>
      <Text style={styles.title}>Back Up Life List</Text>

      {step === 'checking' && (
        <ActivityIndicator size="large" color={theme.colors.primary} style={{ marginTop: 40 }} />
      )}

      {step === 'unlinked' && (
        <>
          <Text style={styles.subtitle}>
            Link an email to your Life List so you can recover it if you switch phones.
            No password — just a one-time code sent to your inbox.
          </Text>
          <TextInput
            style={styles.input}
            placeholder="you@example.com"
            placeholderTextColor={theme.colors.textDim}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <TouchableOpacity
            style={[styles.button, busy && styles.buttonDisabled]}
            onPress={handleRequestCode}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color={theme.colors.text} />
            ) : (
              <Text style={styles.buttonText}>Send Code</Text>
            )}
          </TouchableOpacity>
        </>
      )}

      {step === 'codeSent' && (
        <>
          <Text style={styles.subtitle}>
            Enter the 6-digit code sent to {email}.
          </Text>
          <TextInput
            style={styles.input}
            placeholder="000000"
            placeholderTextColor={theme.colors.textDim}
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            maxLength={6}
          />
          <TouchableOpacity
            style={[styles.button, busy && styles.buttonDisabled]}
            onPress={handleVerifyCode}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color={theme.colors.text} />
            ) : (
              <Text style={styles.buttonText}>Verify & Link</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity style={styles.linkButton} onPress={() => setStep('unlinked')}>
            <Text style={styles.linkButtonText}>Use a different email</Text>
          </TouchableOpacity>
        </>
      )}

      {step === 'linked' && (
        <>
          <View style={styles.linkedBadge}>
            <Ionicons name="checkmark-circle" size={20} color={theme.colors.success} />
            <Text style={styles.linkedText}>Backed up to {linkedEmail}</Text>
          </View>
          <Text style={styles.subtitle}>
            Your Life List syncs to this email automatically. Sign in with the same
            email on a new device to recover it.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.background },
  content: { padding: theme.spacing.lg, paddingTop: 60, alignItems: 'center' },
  backButton: { position: 'absolute', top: 50, left: theme.spacing.md, zIndex: 1 },
  icon: { fontSize: 56, marginBottom: theme.spacing.sm },
  title: { fontSize: 22, fontWeight: 'bold', color: theme.colors.text, marginBottom: theme.spacing.sm },
  subtitle: {
    fontSize: 14, color: theme.colors.textSecondary, textAlign: 'center',
    lineHeight: 20, marginBottom: theme.spacing.lg,
  },
  input: {
    width: '100%',
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.cardBorder,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: 12,
    color: theme.colors.text,
    fontSize: 16,
    marginBottom: theme.spacing.md,
    textAlign: 'center',
  },
  button: {
    width: '100%',
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.lg,
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: theme.colors.text, fontSize: 16, fontWeight: '600' },
  linkButton: { marginTop: theme.spacing.md },
  linkButtonText: { color: theme.colors.primaryLight, fontSize: 14 },
  linkedBadge: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: theme.colors.primaryDim,
    borderWidth: 1, borderColor: theme.colors.primary,
    borderRadius: theme.radius.full,
    paddingHorizontal: theme.spacing.md, paddingVertical: 8,
    marginBottom: theme.spacing.md,
  },
  linkedText: { color: theme.colors.text, fontSize: 14, marginLeft: theme.spacing.xs, fontWeight: '600' },
});