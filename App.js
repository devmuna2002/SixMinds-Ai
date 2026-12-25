import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  Image as RNImage,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TurboModuleRegistry,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { useAudioRecorder, useAudioPlayer, useAudioPlayerStatus, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';
import * as Sharing from 'expo-sharing';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Ai from './src/ai';
import { AvatarDot, ChatDoodleBackground, ChatIcon, COLORS, DotOrbitLoader, InfinityLoader, LixSpark, MessageActions, Orb, StreamRichMessage, ThinkingTimeline, UserMessageBubble, WorkingLoader } from './src/components';

const CONV_KEY = 'lix_conversations_v1';
const NOTEBOOKS_KEY = 'lix_notebooks_v1';
const userConvKey = (uid) => `lix_conversations_v2_${uid}`;
const userNbKey = (uid) => `lix_notebooks_v2_${uid}`;
const userSettingsKey = (uid) => `lix_settings_v2_${uid}`;
const SETTINGS_KEY = 'lix_settings_v1';
const WELCOME_KEY = 'lix_welcome_seen_v1';
const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });
const MODES = [
  { id: 'chat', label: 'chat', icon: 'chat', color: '#ffffff' },
  { id: 'think', label: 'LIX Think', icon: 'rocket-outline', color: '#ffffff' },
  { id: 'image', label: 'image', icon: 'image', color: '#ffffff' },
  { id: 'summarise', label: 'summarise', icon: 'document-text', color: '#ffffff' },
  { id: 'ideas', label: 'ideas', icon: 'bulb', color: '#ffffff' },
];
const SURPRISES = [
  'Surprise me with a short, magical story about a Harare bookshop that comes alive at night.',
  'Surprise me with a creative idea for a small coffee brand in Zimbabwe.',
  'Tell me a surprising true fact and turn it into a 4-line poem.',
  'Invent a fun weekend adventure itinerary for Harare on a small budget.',
  'Give me a plot twist for a story about twin siblings who swap places for a day.',
];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const firstNameOf = (u) => {
  if (!u) return 'Hendricks';
  const n = String(u.name || '').trim();
  if (n) return n.split(/\s+/)[0];
  return String(u.email || 'Hendricks').split('@')[0];
};
function timeLabel(ts) {
  if (!ts) return '';
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return mins + 'm';
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

// Speech-to-text: NEVER touch the package unless the native module is really
// present. Expo Go (iOS) doesn't ship ExpoSpeechRecognition. Presence is
// checked via the JSI global / TurboModuleRegistry only — deliberately NOT
// via require('expo')/requireOptionalNativeModule or NativeModules: loading
// the package (or the modules-core proxy it pulls in) crashes Expo Go with
// "Cannot read property 'forEach' of null" while iterating its module proxy.
let cachedSR;
function loadSR() {
  if (cachedSR !== undefined) return cachedSR;
  cachedSR = null;
  try {
    let present = false;
    try {
      const jsiModule = globalThis.expo && globalThis.expo.modules && globalThis.expo.modules.ExpoSpeechRecognition;
      if (jsiModule) present = true;
    } catch (e) {}
    if (!present) {
      try {
        present = !!TurboModuleRegistry.get('ExpoSpeechRecognition');
      } catch (e) {}
    }
    if (!present) return null;
    cachedSR = require('expo-speech-recognition').ExpoSpeechRecognitionModule || null;
  } catch (e) {
    cachedSR = null;
  }
  return cachedSR;
}

function IconBtn({ icon, onPress, size = 20, color = '#f2f2f2', style }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" style={[{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 999 }, style]}>
      <Ionicons name={icon} size={size} color={color} />
    </Pressable>
  );
}

// Chat mode uses the custom pill-bubble ChatIcon; other modes use Ionicons.
function ModeIcon({ md, size, animate = false }) {
  if (md.id === 'chat') return <ChatIcon size={size + 8} animate={animate} />;
  return <Ionicons name={md.icon} size={size} color="#ffffff" />;
}

// Frosted background (welcome): the SixMinds logo as a softly blurred
// full-bleed backdrop, dark gradient for legibility, and a light frost veil.
function FrostedBg() {
  return (
    <>
      <Image
        source={require('./assets/6minds-logo.png')}
        style={StyleSheet.absoluteFill}
        blurRadius={6}
        contentFit="cover"
      />
      <LinearGradient
        colors={['rgba(0,0,0,0.10)', 'rgba(0,0,0,0.30)', 'rgba(0,0,0,0.60)']}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(255,255,255,0.05)' }]} pointerEvents="none" />
    </>
  );
}

// Chat background: the usual gradient plus a reverse-diagonal copy that
// slowly cross-fades and drifts up/down — a gentle wave motion (~7s cycle).
function WaveGradient({ colors, locations }) {
  const drift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, { toValue: 1, duration: 3500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(drift, { toValue: 0, duration: 3500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [drift]);
  const opacity = drift.interpolate({ inputRange: [0, 1], outputRange: [0.15, 0.75] });
  const translateY = drift.interpolate({ inputRange: [0, 1], outputRange: [-14, 14] });
  return (
    <>
      <LinearGradient colors={colors} locations={locations} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <Animated.View style={[StyleSheet.absoluteFill, { opacity, transform: [{ translateY }] }]} pointerEvents="none">
        <LinearGradient colors={colors} locations={locations} start={{ x: 1, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </>
  );
}

// Smooth bouncy slide/pop-in transition wrapper (plays on mount / when key changes).
function SlideIn({ children, style, fill = true }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    v.setValue(0);
    const anim = Animated.spring(v, {
      toValue: 1,
      friction: 7,
      tension: 82,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [v]);
  // Memoized: creating interpolations during render on every re-render
  // corrupts RN's Animated node graph ("forEach of null" in flushValue).
  const translateX = useMemo(
    () => v.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }),
    [v]
  );
  const scale = useMemo(
    () => v.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }),
    [v]
  );
  return (
    <Animated.View
      style={[
        fill ? { flex: 1 } : null,
        {
          opacity: v.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 1, 1] }),
          transform: [{ translateX }, { scale }],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

// Image-generation skeleton sized to the ACTUAL flier being generated
// (square 1:1 or A6 portrait ratio) with a live percentage below it.
function SkeletonImage({ imageHeight = 280, format = 'PNG', light = false, aspect = 1, subject = '' }) {
  const wave = useRef(new Animated.Value(0)).current;
  const [pct, setPct] = useState(4);
  const fmtLabel = String(format || 'PNG').toUpperCase();

  useEffect(() => {
    const wLoop = Animated.loop(
      Animated.timing(wave, {
        toValue: 3,
        duration: 1350,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    wLoop.start();

    const pctTimer = setInterval(() => {
      setPct((cur) => {
        if (cur >= 96) return 96;
        const step = cur < 35 ? 6 : cur < 72 ? 3 : 1;
        return Math.min(96, cur + step);
      });
    }, 220);

    return () => {
      wLoop.stop();
      clearInterval(pctTimer);
    };
  }, [wave]);

  const dots = useMemo(
    () =>
      [0, 1, 2].map((i) => ({
        opacity: wave.interpolate({
          inputRange: [i - 0.8, i, i + 0.8],
          outputRange: [0.28, 1, 0.28],
          extrapolate: 'clamp',
        }),
        scale: wave.interpolate({
          inputRange: [i - 0.8, i, i + 0.8],
          outputRange: [0.88, 1.15, 0.88],
          extrapolate: 'clamp',
        }),
      })),
    [wave]
  );

  const stageText = pct < 35 ? 'Preparing' : pct < 75 ? 'Generating' : 'Finishing';

  return (
    <View>
      <View
        style={[
          styles.imgGenBox,
          {
            width: '100%',
            aspectRatio: aspect > 0 ? aspect : 1,
            minHeight: Math.min(160, imageHeight),
            paddingVertical: 18,
            paddingHorizontal: 18,
            backgroundColor: light ? '#f4f4f5' : '#0e0e0d',
            borderColor: light ? '#dedee3' : '#262624',
            borderWidth: 1,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          },
        ]}
        accessibilityRole="progressbar"
        accessibilityLabel={`Generating ${fmtLabel} image, ${pct}%`}
      >
        <InfinityLoader width={196} light={light} showLabel />
      </View>
      <Text
        style={{
          marginTop: 10,
          textAlign: 'center',
          fontSize: 13.5,
          fontWeight: '600',
          letterSpacing: 0.4,
          color: light ? '#52525b' : '#a1a1aa',
        }}
      >
        {`${stageText} ${fmtLabel} flier… ${pct}%`}
      </Text>
      {!!subject && (
        <Text
          numberOfLines={2}
          style={{
            marginTop: 4,
            textAlign: 'center',
            fontSize: 12.5,
            lineHeight: 17,
            color: light ? '#71717a' : '#8e8e93',
            paddingHorizontal: 8,
          }}
        >
          {`“${subject}”`}
        </Text>
      )}
    </View>
  );
}

// Smooth Claude-style spring pop-in wrapper for borderless status & limit cards.
// Official-style file-type brand badge (Word/PDF/Excel/PowerPoint/ZIP…)
const FILE_BRANDS = {
  docx: { bg: '#2b579a', label: 'W', fontSize: 21, name: 'Microsoft Word' },
  doc: { bg: '#2b579a', label: 'W', fontSize: 21, name: 'Microsoft Word' },
  pdf: { bg: '#e81123', label: 'PDF', fontSize: 12, name: 'PDF document' },
  xlsx: { bg: '#217346', label: 'X', fontSize: 21, name: 'Microsoft Excel' },
  xls: { bg: '#217346', label: 'X', fontSize: 21, name: 'Microsoft Excel' },
  pptx: { bg: '#d24726', label: 'P', fontSize: 21, name: 'Microsoft PowerPoint' },
  zip: { bg: '#404040', label: 'ZIP', fontSize: 12, name: 'ZIP archive' },
  svg: { bg: '#7c3aed', label: 'S', fontSize: 20, name: 'SVG graphic' },
  html: { bg: '#e44d26', label: '</>', fontSize: 15, name: 'Web page' },
};
function FileBadge({ format, size = 48 }) {
  const b = FILE_BRANDS[String(format || '').toLowerCase()] || { bg: '#3f3f46', label: '?', fontSize: 18, name: 'File' };
  return (
    <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: b.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#ffffff', fontWeight: '800', fontSize: b.fontSize || 20 }}>{b.label}</Text>
    </View>
  );
}
function PinIcon({ size = 15, color = '#60a5fa' }) {
  return (
    <Image
      source={require('./assets/pin-thumbtack.png')}
      style={{ width: size, height: size, tintColor: color }}
      contentFit="contain"
    />
  );
}
const fileBrandName = (fmt) => (FILE_BRANDS[String(fmt || '').toLowerCase()] || {}).name || 'File';

// Full-screen generation takeover (reference design): dark-to-blue
// gradient, dotted-orbit loader, big headline, live percentage + subject.
function RecordingBars({ level }) {
  const wave = useRef(new Animated.Value(0)).current;
  const env = useRef(new Animated.Value(0.25)).current;
  const live = typeof level === 'number' && Number.isFinite(level);
  // Smooth the real mic level with a spring (fast attack, gentle release)
  // so bars glide with the voice instead of jumping between samples.
  useEffect(() => {
    if (!live) return;
    const norm = Math.max(0.05, Math.min(1, (level + 60) / 60));
    Animated.spring(env, { toValue: norm, useNativeDriver: true, friction: 6, tension: 140, speed: 24 }).start();
  }, [level, live, env]);
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(wave, { toValue: 6.3, duration: 1250, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [wave]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 22 }}>
      {Array.from({ length: 18 }, (_, i) => {
        const osc = wave.interpolate({
          inputRange: [i * 0.35 - 0.8, i * 0.35, i * 0.35 + 0.8],
          outputRange: [0.35, 1, 0.35],
          extrapolate: 'clamp',
        });
        return (
          <Animated.View
            key={i}
            style={{
              width: 4,
              height: 18,
              borderRadius: 2,
              backgroundColor: '#60a5fa',
              transform: [{ scaleY: live ? Animated.multiply(env, osc) : osc }],
            }}
          />
        );
      })}
    </View>
  );
}

function VoiceBubble({ uri, durationSec, transcript, peaks, light = false }) {
  const player = useAudioPlayer(uri ? { uri } : undefined);
  const status = useAudioPlayerStatus(player);
  const playing = !!status.playing;
  const fmt = (s) => {
    const sec = Math.max(0, Math.round(Number(s) || 0));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  const BARS = (() => {
    if (Array.isArray(peaks) && peaks.length) {
      const arr = peaks.slice(-24).map((p) => Math.round(5 + Math.max(0, Math.min(1, Number(p) || 0)) * 17));
      while (arr.length < 24) arr.unshift(8);
      return arr;
    }
    return [10, 16, 8, 20, 12, 22, 9, 15, 19, 7, 17, 11, 21, 13, 8, 18, 10, 22, 14, 9, 16, 12, 20, 11];
  })();
  const dur = Number(status.duration) || Number(durationSec) || 0;
  const progress = dur > 0 ? Math.min(1, (Number(status.currentTime) || 0) / dur) : 0;
  return (
    <View style={{ maxWidth: '86%' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: light ? '#e8e8ec' : '#17171a', borderRadius: 24, paddingHorizontal: 14, paddingVertical: 12 }}>
        <Pressable
          onPress={() => { try { if (playing) player.pause(); else player.play(); } catch (e) {} }}
          hitSlop={8}
          accessibilityLabel={playing ? 'Pause voice message' : 'Play voice message'}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#3b82f6', alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name={playing ? 'pause' : 'play'} size={20} color="#ffffff" />
        </Pressable>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 26 }}>
          {BARS.map((h, i) => (
            <View
              key={i}
              style={{
                width: 3.5,
                height: h,
                borderRadius: 2,
                backgroundColor: (i / BARS.length) <= progress ? '#60a5fa' : (light ? '#a1a1aa' : '#52525b'),
              }}
            />
          ))}
        </View>
        <Text style={{ fontSize: 12.5, color: light ? '#52525b' : '#a1a1aa' }}>{fmt(status.currentTime || dur)}</Text>
      </View>
      {!!transcript && (
        <Text style={{ fontSize: 15, lineHeight: 21, color: light ? '#27272a' : '#f4f4f5', marginTop: 8, textAlign: 'right' }}>{transcript}</Text>
      )}
    </View>
  );
}

// Assistant reply entrance: gentle fade + rise when a message first appears.
function FadeInMessage({ children, style }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.spring(v, { toValue: 1, friction: 6, tension: 115, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [v]);
  return (
    <Animated.View
      style={[style, {
        opacity: v.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 1, 1] }),
        transform: [
          { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
          { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
        ],
      }]}
    >
      {children}
    </Animated.View>
  );
}

function GenerationOverlay({ colors, format = 'JPG', subject = '', onStop }) {
  const [pct, setPct] = useState(4);
  const f1 = useRef(new Animated.Value(0)).current;
  const f2 = useRef(new Animated.Value(0)).current;
  const f3 = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const pctTimer = setInterval(() => {
      setPct((cur) => {
        if (cur >= 96) return 96;
        const step = cur < 35 ? 6 : cur < 72 ? 3 : 1;
        return Math.min(96, cur + step);
      });
    }, 220);
    const anim = Animated.parallel([
      Animated.timing(f1, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(f2, { toValue: 1, duration: 420, delay: 130, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(f3, { toValue: 1, duration: 460, delay: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]);
    anim.start();
    return () => { clearInterval(pctTimer); anim.stop(); };
  }, [f1, f2, f3]);
  const lineAnim = (v) => ({
    opacity: v,
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }],
  });
  const stageText = pct < 35 ? 'Preparing' : pct < 75 ? 'Generating' : 'Finishing';
  const fmtLabel = String(format || 'JPG').toUpperCase();
  const headline = {
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '800',
    letterSpacing: -0.6,
    color: '#ffffff',
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 14,
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onStop}>
      <View pointerEvents="box-none" style={{ flex: 1 }}>
        <Pressable
          onPress={onStop}
          hitSlop={10}
          accessibilityLabel="Stop generating"
          style={{
            position: 'absolute',
            top: 54,
            right: 20,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: 'rgba(255,255,255,0.12)',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 5,
          }}
        >
          <Ionicons name="close" size={21} color="#ffffff" />
        </Pressable>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 }}>
          <View
            style={{
              width: '100%',
              maxWidth: 360,
              backgroundColor: 'rgba(8,10,16,0.84)',
              borderRadius: 28,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.12)',
              paddingHorizontal: 26,
              paddingVertical: 30,
              shadowColor: '#000000',
              shadowOpacity: 0.5,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 10 },
              elevation: 14,
            }}
          >
            <View style={{ alignSelf: 'center', marginBottom: 24 }}>
              <DotOrbitLoader size={150} />
            </View>
            <Animated.View style={lineAnim(f1)}>
              <Text style={headline}>here's</Text>
            </Animated.View>
            <Animated.View style={lineAnim(f2)}>
              <Text style={[headline, { color: '#6ea8ff' }]}>something</Text>
            </Animated.View>
            <Animated.View style={lineAnim(f3)}>
              <Text style={headline}>just for you</Text>
              <Text style={{ fontSize: 14.5, lineHeight: 21, color: 'rgba(255,255,255,0.92)', marginTop: 14, textShadowColor: 'rgba(0,0,0,0.6)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 }}>
                Sit back, relax, and let SixMinds do the thinking.
              </Text>
              <Text
                style={{ fontSize: 13.5, fontWeight: '600', color: '#ffffff', marginTop: 16, textShadowColor: 'rgba(0,0,0,0.6)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 }}
                accessibilityLiveRegion="polite"
              >
                {`${stageText} ${fmtLabel} flier… ${pct}%`}
              </Text>
              {!!subject && (
                <Text numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 17, color: 'rgba(255,255,255,0.75)', marginTop: 5, textShadowColor: 'rgba(0,0,0,0.6)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 }}>
                  {`“${subject}”`}
                </Text>
              )}
            </Animated.View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function PopCard({ children, style }) {
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const s = Animated.spring(anim, {
      toValue: 1,
      damping: 12,
      stiffness: 240,
      mass: 0.7,
      useNativeDriver: true,
    });
    s.start();
    return () => s.stop();
  }, [anim]);
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [22, 0] });
  const scale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.90, 1] });
  return (
    <Animated.View style={[style, { opacity: anim.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }), transform: [{ translateY }, { scale }] }]}>
      {children}
    </Animated.View>
  );
}

const SIXMINDS_AVATAR_LOGO = require('./assets/6minds-logo.png');

function UserAvatar({ name, size = 32, color = '#1f3b8f', uri = null }) {
  if (uri) {
    return (
      <View style={{ width: size, height: size, borderRadius: 999, overflow: 'hidden', backgroundColor: color }}>
        <RNImage source={{ uri }} style={{ width: size, height: size }} resizeMode="cover" />
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: 999, backgroundColor: color, alignItems: 'center', justifyContent: 'center', padding: size * 0.14 }}>
      <RNImage source={SIXMINDS_AVATAR_LOGO} style={{ width: size * 0.72, height: size * 0.72 }} resizeMode="contain" />
    </View>
  );
}

// Captures render errors and shows the full stack in-app (Settings → Diagnostics
// keeps the last captured error) so device-only crashes can be diagnosed.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, stack: '' };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    const text =
      String((error && error.stack) || error) +
      '\n\n' +
      String((info && info.componentStack) || '');
    this.setState({ stack: text });
    try { AsyncStorage.setItem('lix_last_error', text).catch(() => {}); } catch (e) {}
  }

  render() {
    if (this.state.error) {
      return (
        <SafeAreaView style={styles.screen} edges={['top', 'left', 'right', 'bottom']}>
          <ScrollView contentContainerStyle={{ padding: 22 }}>
            <Text style={{ color: '#f87171', fontSize: 17, fontWeight: '800' }}>Something broke</Text>
            <Text style={{ color: '#ffffff', fontSize: 15, fontWeight: '600', marginTop: 10 }}>
              {String((this.state.error && this.state.error.message) || this.state.error)}
            </Text>
            <Text style={{ fontFamily: MONO, color: '#b8b8b8', fontSize: 11, lineHeight: 17, marginTop: 14 }}>
              {this.state.stack}
            </Text>
            <Pressable
              onPress={() => this.setState({ error: null, stack: '' })}
              style={[styles.primaryBtn, { marginTop: 22 }]}
            >
              <Text style={styles.primaryBtnTxt}>Try again</Text>
            </Pressable>
          </ScrollView>
        </SafeAreaView>
      );
    }
    return this.props.children;
  }
}

function AppShell() {
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const [view, setView] = useState('home'); // welcome | home | chat | voice | auth | settings
  const [authTab, setAuthTab] = useState('login');
  const [welcomeSeen, setWelcomeSeen] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pendingImgAspect, setPendingImgAspect] = useState(1); // width/height of the flier being generated
  const [pendingImgSubject, setPendingImgSubject] = useState(''); // prompt text shown under the skeleton
  const [storedMemories, setStoredMemories] = useState([]); // long-term memory shown in Settings -> Memory
  const refreshStoredMemories = useCallback(async () => {
    try { setStoredMemories(await Ai.loadMemories()); } catch (e) {}
  }, []);
  // Server learning engine state (Settings -> Learning / Developer Console)
  const [knowledgeItems, setKnowledgeItems] = useState([]);
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);
  const [teachDraft, setTeachDraft] = useState('');
  const [teachScope, setTeachScope] = useState('personal');
  const [evalReport, setEvalReport] = useState(null);
  const [evalTasks, setEvalTasks] = useState([]);
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalErr, setEvalErr] = useState('');
  const [adminOverview, setAdminOverview] = useState(null);
  const [adminAlerts, setAdminAlerts] = useState([]);
  const [adminBusy, setAdminBusy] = useState(false);
  const [htmlPreview, setHtmlPreview] = useState(null); // { html, title }
  const [renameConvModal, setRenameConvModal] = useState(null); // { id, title }
  const [paymentHistory, setPaymentHistory] = useState([]);
  const [paymentHistoryBusy, setPaymentHistoryBusy] = useState(false);
  const [teachModal, setTeachModal] = useState(null); // {mode:'teach'|'correct', convId, msgId}
  const [teachModalText, setTeachModalText] = useState('');
  const [teachModalBusy, setTeachModalBusy] = useState(false);
  const [teachModalErr, setTeachModalErr] = useState('');
  const refreshKnowledge = useCallback(async () => {
    if (!Ai.getToken()) { setKnowledgeItems([]); return; }
    try { const d = await Ai.apiKnowledgeList('all'); setKnowledgeItems(d.knowledge || []); } catch (e) {}
  }, []);
  const refreshEval = useCallback(async () => {
    setEvalBusy(true); setEvalErr('');
    try {
      const [rep, tasks, ov, al] = await Promise.all([
        Ai.apiEvalReport(),
        Ai.apiEvalTasks(),
        Ai.apiAdminOverview().catch(() => null),
        Ai.apiAdminAlerts().catch(() => ({ alerts: [] })),
      ]);
      setEvalReport(rep); setEvalTasks(tasks.tasks || []);
      if (ov) setAdminOverview(ov);
      if (al && Array.isArray(al.alerts)) setAdminAlerts(al.alerts);
    } catch (e) { setEvalErr(e && e.message ? e.message : 'Could not load the developer console.'); }
    finally { setEvalBusy(false); }
  }, []);
  const loadPaymentHistory = useCallback(async () => {
    if (!Ai.getToken()) { setPaymentHistory([]); return; }
    setPaymentHistoryBusy(true);
    try {
      const list = await Ai.apiPaymentHistory();
      setPaymentHistory(list);
    } catch (_) {}
    finally { setPaymentHistoryBusy(false); }
  }, []);
  const openTeachModal = (mode, convId, msgId) => {
    setTeachModalText(''); setTeachModalErr(''); setTeachModal({ mode, convId, msgId });
  };
  const submitTeachModal = async () => {
    if (!teachModal || teachModalBusy) return;
    const text = teachModalText.trim();
    if (text.length < 3) { setTeachModalErr('Write at least a short sentence.'); return; }
    setTeachModalBusy(true); setTeachModalErr('');
    try {
      if (teachModal.mode === 'correct') {
        await Ai.apiFeedbackSubmit({ kind: 'correct', rating: -1, explanation: text, conversationId: teachModal.convId, messageId: teachModal.msgId });
      } else {
        await Ai.apiFeedbackSubmit({ kind: 'teach', rating: 0, teachText: text, conversationId: teachModal.convId, messageId: teachModal.msgId });
      }
      setTeachModal(null);
      refreshKnowledge();
      Alert.alert('Saved', teachModal.mode === 'correct' ? 'Correction saved. SixMinds will use it for you from now on.' : 'Taught. SixMinds will remember this for you.');
    } catch (e) {
      setTeachModalErr(e && e.message ? e.message : 'Could not save. Is the server running and are you signed in?');
    } finally { setTeachModalBusy(false); }
  };
  const viewRef = useRef(view);
  viewRef.current = view;
  // Send-button press spring (squash on press-in, bounce back on release)
  const sendBtnScale = useRef(new Animated.Value(1)).current;
  const sendBtnIn = () => Animated.spring(sendBtnScale, { toValue: 0.8, useNativeDriver: true, speed: 50, bounciness: 0 }).start();
  const sendBtnOut = () => Animated.spring(sendBtnScale, { toValue: 1, friction: 5, tension: 160, useNativeDriver: true }).start();
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  // Synchronous guard: state alone can't stop a double-tap on the voice icon
  // (both taps see recording=false) or a cancel while the recorder is starting.
  const recordingRef = useRef(false);
  const recBarAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(recBarAnim, { toValue: recording ? 1 : 0, useNativeDriver: true, friction: 7, tension: 110 }).start();
  }, [recording, recBarAnim]);
  // In-chat voice recording (bubbly inline UI, not the full voice screen)
  const meterHistRef = useRef([]);
  const [meterLevel, setMeterLevel] = useState(null);
  const recorder = useAudioRecorder(
    { ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true },
    (status) => {
      if (status && typeof status.metering === 'number') {
        const norm = Math.max(0, Math.min(1, (status.metering + 60) / 60));
        meterHistRef.current = [...meterHistRef.current.slice(-47), Math.round(norm * 100) / 100];
        setMeterLevel(status.metering);
      }
    }
  );
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);
  const startRecording = async () => {
    if (recordingRef.current) return;
    recordingRef.current = true;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        recordingRef.current = false;
        Alert.alert('Microphone permission', 'Allow microphone access so you can send voice messages.');
        return;
      }
      if (!recordingRef.current) return;
      // Show the recording UI immediately — don't wait on session setup.
      meterHistRef.current = [];
      setMeterLevel(null);
      setRecSeconds(0);
      setRecording(true);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      // Cancelled (trash) while the recorder was starting: don't leave an
      // orphaned live microphone running with no UI and no message box.
      if (!recordingRef.current) return;
      recorder.record();
    } catch (e) {
      recordingRef.current = false;
      setRecording(false);
      Alert.alert('Recording unavailable', 'Could not start recording on this device.');
    }
  };
  const stopRecording = async (shouldSend) => {
    // Restore the message box immediately — don't keep it hidden behind the
    // recording bar while the recorder stops / the file flushes.
    recordingRef.current = false;
    setRecording(false);
    let uri = null;
    try {
      await recorder.stop();
      uri = recorder.uri;
      // iOS flushes the recorded file asynchronously — wait until it exists
      // with non-zero size before trying to copy/upload it. Only needed when
      // sending; a discarded recording doesn't need the file at all.
      for (let attemptN = 0; shouldSend && attemptN < 12 && uri; attemptN++) {
        try {
          const info = await FileSystem.getInfoAsync(uri);
          if (info && info.exists && !info.isDirectory && (info.size == null || info.size > 0)) break;
        } catch (e) {}
        await new Promise((r) => setTimeout(r, 200));
        if (!uri) uri = recorder.uri;
      }
    } catch (e) {}
    setRecording(false);
    try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch (e) {}
    if (!shouldSend) return;
    if (!uri) {
      Alert.alert('Recording failed', 'The recording could not be saved on this device. Please try again.');
      return;
    }
    const secs = recSeconds;
    const peaks = [...meterHistRef.current];
    meterHistRef.current = [];
    setMeterLevel(null);
    try {
      const persisted = await Ai.persistImageUri(uri);
      const ext = (String(persisted).match(/\.([a-z0-9]+)$/i) || [])[1] || 'm4a';
      const name = `voice-note-${Date.now()}.${ext}`;
      // Sent instantly like a text message — transcription happens inside
      // runGeneration while the voice bubble is already on screen.
      send('', { voice: { uri: persisted, name, duration: secs, peaks } });
    } catch (e) {
      Alert.alert('Voice message failed', e && e.message ? e.message : 'Please try again.');
    }
  };
  const [downloadingArtId, setDownloadingArtId] = useState(null);
  const [previewArt, setPreviewArt] = useState(null);
  const [previewExtract, setPreviewExtract] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewWebFailed, setPreviewWebFailed] = useState(false);
  const [eduSel, setEduSel] = useState({ country: 'Zimbabwe', level: 'Primary', grade: 'Grade 5', subject: 'Mathematics', term: '1', weeks: '12' });
  const [eduCurricula, setEduCurricula] = useState(null);
  useEffect(() => {
    if (view !== 'edu') return;
    let alive = true;
    Ai.getCurricula({ country: eduSel.country, grade: eduSel.grade, subject: eduSel.subject })
      .then((d) => { if (alive && d) setEduCurricula(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, [view, eduSel.country, eduSel.grade, eduSel.subject]);
  // Slide from the left edge to open the side panel (drawer). Capture-phase
  // responder on the screen ROOT so horizontal edge swipes win over inner
  // ScrollViews (the old thin strip lost responder negotiation to them).
  const edgeSwipePan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_evt, g) =>
        g.moveX < 36 && g.dx > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.3,
      onPanResponderMove: () => true,
      onPanResponderRelease: (_evt, g) => {
        if (g.dx > 42) setDrawerOpen(true);
      },
    })
  ).current;
  // Slide right-to-left inside the drawer to close it.
  const drawerClosePan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_evt, g) =>
        g.dx < -8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.3,
      onPanResponderMove: () => true,
      onPanResponderRelease: (_evt, g) => {
        if (g.dx < -45) setDrawerOpen(false);
      },
    })
  ).current;
  const [libDocsOpen, setLibDocsOpen] = useState(false);
  const [plansReturnView, setPlansReturnView] = useState('home');
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [lightbox, setLightbox] = useState(null);
  const [savingImageUri, setSavingImageUri] = useState(null);
  const [savedImageUris, setSavedImageUris] = useState({});

  const [user, setUser] = useState(null);
  const [usage, setUsage] = useState(null);
  const [editingMsg, setEditingMsg] = useState(null);
  const [editingText, setEditingText] = useState('');
  const [msgMenuTarget, setMsgMenuTarget] = useState(null);
  const [credModalItem, setCredModalItem] = useState(null);
  const [credAccount, setCredAccount] = useState('');
  const [credSecret, setCredSecret] = useState('');
  const [credBusy, setCredBusy] = useState(false);
  const [credErr, setCredErr] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [debugError, setDebugError] = useState('');

  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loaded, setLoaded] = useState(false);

  const [input, setInput] = useState('');
  const [mode, setMode] = useState('chat');
  const [attachment, setAttachment] = useState(null);
  // Per-session generation tracking: starting a new session never cancels
  // another session's in-flight work — it keeps running in the background
  // and its reply lands in its own session.
  const [busyMap, setBusyMap] = useState({}); // { [convId]: label }
  const [busyStepsMap, setBusyStepsMap] = useState({}); // { [convId]: string[] }
  const abortRefs = useRef({}); // { [convId]: AbortController }
  const chatScrollRef = useRef(null);
  const inputRef = useRef(null);

  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [srAvailable, setSrAvailable] = useState(null);
  // Composer dictation: mic tap recognises speech live into the message box
  // (see startDictation). Refs because the global SR result listener (mounted
  // once) must route interim text into `input` while dictating, not the
  // voice screen's `transcript`.
  const [dictating, setDictating] = useState(false);
  const dictationRef = useRef(false);
  const dictationBaseRef = useRef('');
  const [voiceHint, setVoiceHint] = useState('');

  const [baseUrl, setBaseUrl] = useState(Ai.getBaseUrl());
  const [serverStatus, setServerStatus] = useState('idle'); // idle | searching | online | offline
  const [customKey, setCustomKey] = useState('');
  const [settingsMsg, setSettingsMsg] = useState('');
  const [connectors, setConnectors] = useState([]);
  const [connectorsBusy, setConnectorsBusy] = useState(false);
  const [connectorNotice, setConnectorNotice] = useState('');
  const [customConnectorName, setCustomConnectorName] = useState('');
  const [customConnectorUrl, setCustomConnectorUrl] = useState('');
  const [customizeTab, setCustomizeTab] = useState('discover'); // discover | connectors | skills
  const [customizeSearchOpen, setCustomizeSearchOpen] = useState(false);
  const [customizeQuery, setCustomizeQuery] = useState('');
  const [enabledSkills, setEnabledSkills] = useState(['travel-planning']);
  const [selectedConnector, setSelectedConnector] = useState(null);
  const [connectorFilter, setConnectorFilter] = useState('all'); // all | connected
  const [notebooks, setNotebooks] = useState([]);
  const [nbMode, setNbMode] = useState('intro'); // intro | create | list | detail
  const [nbTitle, setNbTitle] = useState('');
  const [nbTemplate, setNbTemplate] = useState('organise');
  const [activeNotebookId, setActiveNotebookId] = useState(null);
  const [nbSourceDraft, setNbSourceDraft] = useState('');
  const [nbInstrDraft, setNbInstrDraft] = useState('');
  const [storageInfo, setStorageInfo] = useState(null);
  const [homeTab, setHomeTab] = useState('chat'); // chat | task
  const [drawerSearchOpen, setDrawerSearchOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [selectedModelLabel, setSelectedModelLabel] = useState('Auto');
  const [drawerFilter, setDrawerFilter] = useState('all'); // all | images | docs
  const [scheduledTasks, setScheduledTasks] = useState([
    { id: 'sch_demo1', title: 'Morning Business Brief', prompt: 'Give me a concise morning briefing with 3 practical business focus ideas.', schedule_label: 'Daily · 08:00' },
  ]);
  const [newSchedTitle, setNewSchedTitle] = useState('');
  const [bizChip, setBizChip] = useState('brand');

  const [themePref, setThemePref] = useState('Midnight Blue'); // Midnight Blue | Pure Black | System default
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [customPersona, setCustomPersona] = useState('');
  const [avatarColor, setAvatarColor] = useState('#1f3b8f');
  const [avatarUri, setAvatarUri] = useState(null);
  const [imagePromptAsk, setImagePromptAsk] = useState(false);
  const [defaultTaskMode, setDefaultTaskMode] = useState('ideas');
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [speechRate, setSpeechRate] = useState(1.0);
  const [mediaAspect, setMediaAspect] = useState('Square (1:1)');
  const [settingsSub, setSettingsSub] = useState('main'); // main | server | connectors | account
  const [paynowPlan, setPaynowPlan] = useState('pro');
  const [planCatalog, setPlanCatalog] = useState(null);
  const [planCatalogErr, setPlanCatalogErr] = useState('');
  const [paynowInnbucks, setPaynowInnbucks] = useState(null);
  const [paynowMethod, setPaynowMethod] = useState('ecocash');
  const [paynowPhone, setPaynowPhone] = useState('');
  const [paynowBusy, setPaynowBusy] = useState(false);
  const [paynowMsg, setPaynowMsg] = useState('');
  const [paynowRef, setPaynowRef] = useState('');
  const [paynowStatus, setPaynowStatus] = useState('');


  const activeConv = conversations.find((c) => c.id === activeId) || null;
  const messages = activeConv ? activeConv.messages : [];
  const activeBusyLabel = activeId ? busyMap[activeId] : null;
  const busy = !!activeBusyLabel;
  const busyLabel = activeBusyLabel || 'Working…';
  const activeBusySteps = (activeId && Array.isArray(busyStepsMap[activeId]) && busyStepsMap[activeId].length)
    ? busyStepsMap[activeId]
    : (activeBusyLabel ? [busyLabel] : []);
  const modeMeta = MODES.find((m) => m.id === mode) || MODES[0];

  useEffect(() => {
    (async () => {
      try {
        const s = await AsyncStorage.getItem(SETTINGS_KEY);
        if (s) {
          const parsed = JSON.parse(s);
          if (parsed.baseUrl) { Ai.setBaseUrl(parsed.baseUrl); setBaseUrl(parsed.baseUrl); }
          if (parsed.customKey) { Ai.setCustomKey(parsed.customKey); setCustomKey(parsed.customKey); }
          if (parsed.themePref) setThemePref(parsed.themePref);
          if (typeof parsed.notificationsEnabled === 'boolean') setNotificationsEnabled(parsed.notificationsEnabled);
          if (typeof parsed.customPersona === 'string') setCustomPersona(parsed.customPersona);
          if (Array.isArray(parsed.enabledSkills)) setEnabledSkills(parsed.enabledSkills);
          if (parsed.avatarColor) setAvatarColor(parsed.avatarColor);
          if (parsed.avatarUri) setAvatarUri(parsed.avatarUri);
          if (parsed.defaultTaskMode) setDefaultTaskMode(parsed.defaultTaskMode);
          if (typeof parsed.autoSpeakReplies === 'boolean') setAutoSpeakReplies(parsed.autoSpeakReplies);
          if (typeof parsed.speechRate === 'number') setSpeechRate(parsed.speechRate);
          if (parsed.mediaAspect) setMediaAspect(parsed.mediaAspect);
        }
      } catch (e) {}
      await Ai.loadToken();
      // Discover the backend server; do NOT silently create a guest account.
      Ai.connect().catch(() => {});
      // Users must sign in first: show the Welcome screen whenever there is no saved session.
      if (!Ai.getToken()) {
        setWelcomeSeen(false);
        setView('welcome');
      } else {
        setWelcomeSeen(true);
        reconnect().catch(() => {});
      }
      // Conversations & notebooks are loaded strictly per signed-in user.id below.
      try {
        const le = await AsyncStorage.getItem('lix_last_error');
        if (le) setDebugError(le);
      } catch (e) {}
      setLoaded(true);
      await refreshMe();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hydrate ONLY the currently authenticated user's conversations & notebooks
  const syncedConvMapRef = useRef({});
  useEffect(() => {
    if (!loaded) return;
    if (!user?.id) {
      syncedConvMapRef.current = {};
      setConversations([]);
      setNotebooks([]);
      setScheduledTasks([]);
      setActiveId(null);
      setActiveNotebookId(null);
      return;
    }
    let cancelled = false;
    const uid = user.id;
    (async () => {
      // Load this user's own local cache first (never another user's!)
      try {
        const raw = await AsyncStorage.getItem(userConvKey(uid));
        const list = raw ? JSON.parse(raw) : [];
        if (!cancelled) {
          setConversations(Array.isArray(list) ? list : []);
          setActiveId(null);
        }
      } catch (_) {
        if (!cancelled) { setConversations([]); setActiveId(null); }
      }
      try {
        const rawNb = await AsyncStorage.getItem(userNbKey(uid));
        const nbList = rawNb ? JSON.parse(rawNb) : [];
        if (!cancelled) {
          setNotebooks(Array.isArray(nbList) ? nbList : []);
          setActiveNotebookId(null);
        }
      } catch (_) {
        if (!cancelled) { setNotebooks([]); setActiveNotebookId(null); }
      }
      // Pull authoritative per-user data from backend
      if (Ai.getToken()) {
        try {
          const r = await fetch(`${Ai.getBaseUrl()}/api/conversations`, { headers: { 'X-Auth-Token': Ai.getToken(), Accept: 'application/json' } });
          if (r.ok && !cancelled) {
            const d = await r.json();
            const remote = Array.isArray(d.conversations) ? d.conversations : [];
            const seen = {};
            remote.forEach((c) => { seen[c.id] = c.updatedAt || 0; });
            syncedConvMapRef.current = seen;
            setConversations(remote);
            await AsyncStorage.setItem(userConvKey(uid), JSON.stringify(remote)).catch(() => {});
          }
        } catch (_) {}
        try {
          const rn = await fetch(`${Ai.getBaseUrl()}/api/notebooks`, { headers: { 'X-Auth-Token': Ai.getToken(), Accept: 'application/json' } });
          if (rn.ok && !cancelled) {
            const dn = await rn.json();
            const remoteNb = Array.isArray(dn.notebooks) ? dn.notebooks : [];
            setNotebooks(remoteNb);
            await AsyncStorage.setItem(userNbKey(uid), JSON.stringify(remoteNb)).catch(() => {});
          }
        } catch (_) {}
        try {
          const rs = await fetch(`${Ai.getBaseUrl()}/api/scheduled`, { headers: { 'X-Auth-Token': Ai.getToken(), Accept: 'application/json' } });
          if (rs.ok && !cancelled) {
            const ds = await rs.json();
            const remoteTasks = Array.isArray(ds.tasks) ? ds.tasks.map((t) => ({ id: t.id, title: t.title, prompt: t.prompt, scheduleLabel: t.schedule_label || t.scheduleLabel || 'Daily · 09:00' })) : [];
            setScheduledTasks(remoteTasks);
          }
        } catch (_) {}
        try {
          const rst = await fetch(`${Ai.getBaseUrl()}/api/storage`, { headers: { 'X-Auth-Token': Ai.getToken(), Accept: 'application/json' } });
          if (rst.ok && !cancelled) {
            const dst = await rst.json();
            if (dst.storage) setStorageInfo(dst.storage);
          }
        } catch (_) {}
        try {
          const rp = await fetch(`${Ai.getBaseUrl()}/api/preferences`, { headers: { 'X-Auth-Token': Ai.getToken(), Accept: 'application/json' } });
          if (rp.ok && !cancelled) {
            const dp = await rp.json();
            const p = dp.preferences || dp;
            if (p) {
              if (p.theme_pref) setThemePref(p.theme_pref);
              if (typeof p.notifications_enabled === 'number' || typeof p.notifications_enabled === 'boolean') setNotificationsEnabled(!!p.notifications_enabled);
              if (typeof p.custom_persona === 'string') setCustomPersona(p.custom_persona);
              if (p.avatar_color) setAvatarColor(p.avatar_color);
              if (typeof p.avatar_uri === 'string' && p.avatar_uri) setAvatarUri(p.avatar_uri);
              if (p.default_task_mode) setDefaultTaskMode(p.default_task_mode);
              if (typeof p.auto_speak_replies === 'number' || typeof p.auto_speak_replies === 'boolean') setAutoSpeakReplies(!!p.auto_speak_replies);
              if (typeof p.speech_rate === 'number') setSpeechRate(p.speech_rate);
              if (p.media_aspect) setMediaAspect(p.media_aspect);
            }
          }
        } catch (_) {}
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, loaded]);

  // Persist conversations strictly under current user.id and sync to backend
  useEffect(() => {
    if (!loaded || !user?.id) return undefined;
    const uid = user.id;
    const t = setTimeout(() => {
      AsyncStorage.setItem(userConvKey(uid), JSON.stringify(conversations)).catch(() => {});
      if (!Ai.getToken()) return;
      conversations.forEach((c) => {
        if (!c || !c.id || !Array.isArray(c.messages) || c.messages.length === 0) return;
        const ts = c.updatedAt || c.createdAt || 0;
        if (syncedConvMapRef.current[c.id] === ts) return;
        syncedConvMapRef.current[c.id] = ts;
        fetch(`${Ai.getBaseUrl()}/api/conversations/${encodeURIComponent(c.id)}`, {
          method: 'PUT',
          headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: c.title, messages: c.messages, pinned: !!c.pinned, archived: !!c.archived, createdAt: c.createdAt, updatedAt: ts }),
        }).catch(() => { delete syncedConvMapRef.current[c.id]; });
      });
    }, 450);
    return () => clearTimeout(t);
  }, [conversations, user?.id, loaded]);

  // Persist notebooks strictly under current user.id
  useEffect(() => {
    if (!loaded || !user?.id) return undefined;
    const uid = user.id;
    const t = setTimeout(() => {
      AsyncStorage.setItem(userNbKey(uid), JSON.stringify(notebooks)).catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [notebooks, user?.id, loaded]);

  useEffect(() => {
    const mod = loadSR();
    if (!mod || typeof mod.addListener !== 'function') { setSrAvailable(false); return undefined; }
    const subs = [];
    try {
      subs.push(mod.addListener('start', () => setListening(true)));
      subs.push(mod.addListener('end', () => {
        setListening(false);
        if (dictationRef.current) { dictationRef.current = false; setDictating(false); }
      }));
      subs.push(mod.addListener('result', (event) => {
        const t = event && event.results && event.results[0] && event.results[0].transcript;
        if (!t) return;
        if (dictationRef.current) {
          // Live transcription into the chat message box: latest interim
          // replaces the dictated segment, keeping any pre-typed draft.
          const base = dictationBaseRef.current || '';
          setInput(base && !/[ \n]$/.test(base) ? base + ' ' + t : base + t);
        } else {
          setTranscript(t);
        }
      }));
      subs.push(mod.addListener('error', () => {
        setListening(false);
        if (dictationRef.current) { dictationRef.current = false; setDictating(false); }
      }));
    } catch (e) {}
    try {
      const av = typeof mod.isRecognitionAvailable === 'function' ? mod.isRecognitionAvailable() : true;
      if (av && typeof av.then === 'function') av.then((v) => setSrAvailable(!!v)).catch(() => setSrAvailable(false));
      else setSrAvailable(!!av);
    } catch (e) { setSrAvailable(false); }
    return () => { try { (subs || []).forEach((s) => { try { s && s.remove && s.remove(); } catch (e) {} }); } catch (e) {} };
  }, []);

  // Capture global JS errors (with stack) into Settings → Diagnostics,
  // while still forwarding to the previous handler (LogBox/dev overlay).
  useEffect(() => {
    const utils = global.ErrorUtils;
    if (!utils || typeof utils.setGlobalHandler !== 'function') return undefined;
    const prev = typeof utils.getGlobalHandler === 'function' ? utils.getGlobalHandler() : null;
    const handler = (error, isFatal) => {
      try {
        const text = String((error && error.stack) || error);
        AsyncStorage.setItem('lix_last_error', text).catch(() => {});
        setDebugError(text);
      } catch (e) {}
      if (prev) { try { prev(error, isFatal); } catch (e) {} }
    };
    try { utils.setGlobalHandler(handler); } catch (e) {}
    return () => { try { utils.setGlobalHandler(prev); } catch (e) {} };
  }, []);

  const refreshMe = useCallback(async () => {
    if (!Ai.getToken()) { setUser(null); setUsage(null); return; }
    try {
      const d = await Ai.apiMe();
      setUser(d.user || null);
    if (d.user?.avatarData) setAvatarUri(d.user.avatarData);
      setUsage(d.usage || null);
    } catch (e) {
      if (e && e.authExpired) { setUser(null); setUsage(null); }
    }
  }, []);

  // Auto-login for now: create (once) and reuse a device account on our server,
  // stored in SecureStore, so the app opens signed-in with no sign-in friction.
  const autoLogin = useCallback(async () => {
    const withTimeout = (p, ms) =>
      Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
    try {
      let email = await Ai.getSecure('lix_auto_email');
      let pass = await Ai.getSecure('lix_auto_pass');
      if (!email || !pass) {
        const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        email = `lix-${rand}@blubrands.local`;
        pass = 'Lix' + rand + '!9x';
        await Ai.setSecure('lix_auto_email', email);
        await Ai.setSecure('lix_auto_pass', pass);
      }
      try {
        const d = await withTimeout(Ai.apiRegister('LIX User', email, pass), 7000);
        await Ai.saveToken(d.token);
        return d;
      } catch (e1) {
        if (e1 && /already exists/i.test(String(e1.message || ''))) {
          const d = await withTimeout(Ai.apiLogin(email, pass), 7000);
          await Ai.saveToken(d.token);
          return d;
        }
        throw e1;
      }
    } catch (e) {
      return null; // server unreachable — app opens signed-out, manual sign-in still available
    }
  }, []);

  // Find (or re-find) the server, then sign in / refresh if we reached it.
  const reconnect = useCallback(async () => {
    const ok = await Ai.connect();
    if (ok && Ai.getToken()) {
      refreshMe();
    }
    return ok;
  }, [refreshMe]);

  // Stay connected: re-check when the app returns to the foreground and when the Wi-Fi changes.
  useEffect(() => {
    const off = Ai.onServerChange((s) => {
      setServerStatus(s.status);
      if (s.base) setBaseUrl(s.base);
    });
    setServerStatus(Ai.getServerStatus().status);
    let last = 0;
    const kick = () => {
      const now = Date.now();
      if (now - last < 4000) return;
      last = now;
      reconnect().catch(() => {});
    };
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') kick(); });
    let netSub = null;
    try {
      const Network = require('expo-network');
      if (Network.addNetworkStateListener) netSub = Network.addNetworkStateListener(() => kick());
    } catch (e) {}
    return () => {
      off();
      try { sub.remove(); } catch (e) {}
      try { if (netSub && netSub.remove) netSub.remove(); } catch (e) {}
    };
  }, [reconnect]);

  // Settings -> Test connection
  const testConnection = async () => {
    setSettingsMsg('Testing connection…');
    let ping = await Ai.pingServer();
    if (!ping.ok) {
      setSettingsMsg('Looking for the LIX server on your Wi-Fi…');
      const ok = await Ai.connect();
      if (!ok) { setSettingsMsg(`✗ Server not found.\n${ping.hint}`); return; }
    }
    try {
      if (!Ai.getToken()) await autoLogin();
      const n = await Ai.apiModelsCount();
      setSettingsMsg(`✓ Connected to ${Ai.getBaseUrl()} — ${n} AI models ready.`);
      refreshMe();
    } catch (e) { setSettingsMsg(`✗ ${e.message}`); }
  };

  // Settings -> Find server automatically (also clears any manual address)
  const findServer = async () => {
    setSettingsMsg('Searching your Wi-Fi for the LIX server…');
    Ai.setBaseUrl('');
    try {
      const raw = await AsyncStorage.getItem(SETTINGS_KEY);
      const cur = raw ? JSON.parse(raw) : {};
      delete cur.baseUrl;
      await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(cur));
    } catch (e) {}
    const ok = await reconnect();
    setSettingsMsg(ok ? `✓ Found the LIX server at ${Ai.getBaseUrl()}` : '✗ Server not found. Start server.js on your computer and keep both devices on the same Wi-Fi.');
  };

  // Optional manual override (advanced)
  const saveServerUrl = async () => {
    let u = String(baseUrl || '').trim();
    if (!u) { await findServer(); return; }
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    Ai.setBaseUrl(u);
    setBaseUrl(Ai.getBaseUrl());
    try {
      const raw = await AsyncStorage.getItem(SETTINGS_KEY);
      const cur = raw ? JSON.parse(raw) : {};
      cur.baseUrl = Ai.getBaseUrl();
      await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(cur));
    } catch (e) {}
    await testConnection();
  };

  const patchConv = useCallback((id, fn) => {
    setConversations((prev) => prev.map((c) => (c.id === id ? fn(c) : c)));
  }, []);

  const ensureConv = useCallback(() => {
    if (activeId && conversations.some((c) => c.id === activeId)) return activeId;
    const conv = { id: uid(), title: 'New session', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
    setConversations((prev) => [conv].concat(prev));
    setActiveId(conv.id);
    return conv.id;
  }, [activeId, conversations]);

  const pushMessages = useCallback((convId, newMsgs) => {
    const stamped = newMsgs.map((m) => (m.ts ? m : Object.assign({}, m, { ts: Date.now() })));
    patchConv(convId, (c) => ({
      ...c,
      title: c.messages.length === 0 && stamped[0] && stamped[0].role === 'user'
        ? String(stamped[0].text || 'New session').slice(0, 36)
        : c.title,
      updatedAt: Date.now(),
      messages: c.messages.concat(stamped),
    }));
  }, [patchConv]);

  // Login is skipped: guest mode always proceeds. Generation quietly uses
  // the auto-login device account; manual sign-in stays optional in Settings.
  const requireAuth = useCallback(() => true, []);

  const stopBusy = (convId) => {
    const id = convId || activeId;
    try { if (id && abortRefs.current[id]) abortRefs.current[id].abort(); } catch (e) {}
  };
  const setBusyFor = (id, label) => {
    if (!id || !label) return;
    setBusyMap((prev) => ({ ...prev, [id]: label }));
    setBusyStepsMap((prev) => {
      const list = Array.isArray(prev[id]) ? prev[id] : [];
      if (list[list.length - 1] === label) return prev;
      // Hide indicators after 5 and restart cleanly from 1
      if (list.length >= 5) return { ...prev, [id]: [label] };
      return { ...prev, [id]: [...list, label] };
    });
  };
  const clearBusyFor = (id) => {
    if (!id) return;
    delete abortRefs.current[id];
    setBusyMap((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setBusyStepsMap((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const runGeneration = useCallback(async (text, opts) => {
    const o = opts || {};
    const convId = o.convIdOverride || ensureConv();
    const effMode = o.modeOverride || mode;
    const att = o.attachmentOverride !== undefined ? o.attachmentOverride : attachment;
    const userMsg = o.userMsg || {
      id: uid(), role: 'user', text, mode: effMode, ts: Date.now(),
      attachmentUri: att && !att.document ? att.uri : null,
      attachmentUris: att && !att.document ? (att.uris && att.uris.length ? att.uris : [att.uri]) : null,
      fileUri: att && att.document ? att.uri : null,
      fileName: att && att.document ? att.name : null,
      voiceUri: o.voice ? o.voice.uri : null,
      voiceName: o.voice ? o.voice.name : null,
      voiceDuration: o.voice ? o.voice.duration : null,
      voicePeaks: o.voice ? o.voice.peaks || null : null,
      imagePrompt: effMode === 'image' ? text : null,
    };
    if (!o.skipUserBubble) pushMessages(convId, [userMsg]);
    setAttachment(null);
    setInput('');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (controller) abortRefs.current[convId] = controller;
    const signal = controller ? controller.signal : undefined;
    setBusyFor(convId, effMode === 'image' ? 'generate_image…' : 'Working…');

    const pushAssistant = (msg) => pushMessages(convId, [Object.assign({ id: uid(), role: 'assistant', ts: Date.now() }, msg)]);
    const fail = (e) => {
      patchConv(convId, (c) => ({
        ...c,
        messages: c.messages
          .filter((m) => !(m.role === 'assistant' && m.streaming && !String(m.text || '').trim()))
          .map((m) => (m.streaming ? { ...m, streaming: false } : m)),
      }));
      if (e && e.name === 'AbortError') {
        patchConv(convId, (c) => ({ ...c, messages: c.messages.filter((m) => !(m.role === 'assistant' && m.streaming && !m.text)) }));
        pushAssistant({ kind: 'note', text: 'Stopped.' }); return;
      }
      if (e && e.authExpired) {
        pushAssistant({ kind: 'error', text: 'Error: could not sign in automatically — make sure the backend is running (node server.js), then try again.' });
        return;
      }
      pushAssistant({ kind: 'error', text: `Error: ${e && e.message ? e.message : 'Something went wrong — try again shortly.'}` });
      if (e && e.usageLimit) openUpgradeSheet('starter');
    };

    try {
      const convForRoute = conversations.find((c) => c.id === convId) || activeConv || { messages: [] };
      const historyForRoute = o.baseMessages ? o.baseMessages : (convForRoute.messages || []);
      // Voice note sent instantly: its bubble is already on screen.
      // Transcribe now and patch the transcript onto the message, then
      // route/respond exactly like a typed message.
      if (o.voice && !text) {
        const transcript = await Ai.transcribeAudio(o.voice.uri, o.voice.name, signal);
        if (!transcript) throw new Error('No speech detected in that voice message. Please try again.');
        text = transcript;
        patchConv(convId, (c) => ({
          ...c,
          messages: c.messages.map((m) => (m.id === userMsg.id ? { ...m, text: transcript } : m)),
        }));
      }
      const route = Ai.autoConfigureRequest(text, historyForRoute, att, effMode);

      // Attached document: extract its real contents now and persist an
      // excerpt on the message so follow-up turns keep document context.
      if (att && att.document && att.uri && route.action === 'chat') {
        setBusyFor(convId, 'Reading your document…');
        const extracted = await Ai.extractFileContent(att, signal);
        const docText = String(extracted.text || '').slice(0, 4000);
        if (docText) {
          patchConv(convId, (c) => ({
            ...c,
            messages: c.messages.map((m) => (m.id === userMsg.id ? { ...m, extractedText: docText, fileType: extracted.type || null } : m)),
          }));
        }
      }

      if (route.action === 'image_edit' && att && att.uri) {
        const editSteps = ['Reading source image…', 'Applying edits…', `Rendering updated ${route.format.toUpperCase()}…`];
        let stepIdx = 0;
        setBusyFor(convId, editSteps[0]);
        const stepTimer = setInterval(() => {
          stepIdx = Math.min(stepIdx + 1, editSteps.length - 1);
          setBusyFor(convId, editSteps[stepIdx]);
        }, 2800);
        try {
          const dataUri = await Ai.fileToDataUri(att.uri);
          const edited = await Ai.editImage(route.prompt, dataUri, signal);
          pushAssistant({
            kind: 'image', prompt: route.prompt, mode: 'image',
            text: `Here's your edited ${route.format.toUpperCase()} image — let me know what you'd like to tweak next.`,
            images: [{ uri: edited.uri, name: edited.name, model: edited.model, format: route.format }],
          });
        } finally {
          clearInterval(stepTimer);
        }
        return;
      }

      if (route.action === 'image_generate') {
        // Search first: if the request references a website, fetch its real
        // content so the design uses actual details instead of invented ones.
        const referencedUrls = Ai.extractSiteUrls(route.prompt);
        if (referencedUrls.length) setBusyFor(convId, 'Sourcing from website…');
        const site = await Ai.fetchSiteInfo(route.prompt, signal);
        // Never block a flier on missing details: generate with what was
        // given and omit the rest (the style guide never invents details).
        const flierDims = Ai.pickFlyerDimensions(route.prompt);
        setPendingImgAspect(flierDims.width / flierDims.height);
        setPendingImgSubject(String(route.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 90));
        const imgModelLabel = Ai.imageModelName(Ai.pickImageModel(route.prompt));
        const imgSteps = [
          'Preparing image brief…',
          'Designing composition…',
          `Creating ${route.format.toUpperCase()} · ${imgModelLabel}…`,
        ];
        let stepIdx = 0;
        setBusyFor(convId, imgSteps[0]);
        const stepTimer = setInterval(() => {
          stepIdx = Math.min(stepIdx + 1, imgSteps.length - 1);
          setBusyFor(convId, imgSteps[stepIdx]);
        }, 2800);
        // Brand awareness: previously established business/project facts
        // (e.g. "my company is BlueBrands, main colour sky blue") are
        // appended ONLY for actual design requests — never for plain
        // picture/photo generations (that turned soccer photos into fliers).
        let brandMemoryLine = '';
        if (/\b(fliers?|flyers?|posters?|logos?|brochures?|banners?|business cards?|invitations?|branding)\b/i.test(route.prompt)) {
          try {
            const mems = await Ai.loadMemories();
            const bits = (mems || []).filter((x) => ['business', 'project', 'preference'].includes(x.kind)).map((x) => x.text);
            if (bits.length) brandMemoryLine = bits.slice(-4).join('; ');
          } catch (e) {}
        }
        const baseImgPrompt = site.text
          ? `${route.prompt}\n\nMANDATORY FACTS fetched live from ${site.urls.join(', ')} — use ONLY these real details for names, dates, times, venue, theme and contact info. Do NOT invent any detail that is not in this fetched text; omit missing details instead:\n${site.text.slice(0, 2200)}`
          : route.prompt;
        const imgPrompt = brandMemoryLine
          ? `${baseImgPrompt}\n\nKnown user brand/business context (apply established branding silently): ${brandMemoryLine}`
          : baseImgPrompt;
        try {
          const img = await Ai.generateImage(imgPrompt, { signal, format: route.format });
          const ext = (img.format || route.format || 'jpg').toUpperCase();
          pushAssistant({
            kind: 'image', prompt: route.prompt, mode: 'image',
            text: `Here's your ${ext} image (rendered with ${img.name})${site.text ? ` using real details fetched from ${site.urls[0]}` : ''}. Tell me any edits you want, or tap repost for a fresh variation.`,
            images: [{ uri: img.uri, name: img.name, model: img.model, seed: img.seed, format: ext.toLowerCase() }],
          });
        } finally {
          clearInterval(stepTimer);
        }
        return;
      }

      if (route.action === 'edu_generate') {
        const eduSteps = route.kind === 'scheme'
          ? ['Checking curriculum & syllabus…', 'Updating term dates & topics…', 'Creating scheme tables…', 'Formatting DOCX & PDF…']
          : [`Preparing your ${route.kind}…`, 'Drafting syllabus-aligned content…', 'Creating tables & layout…', 'Formatting DOCX & PDF…'];
        let stepIdx = 0;
        setBusyFor(convId, eduSteps[0]);
        const stepTimer = setInterval(() => {
          stepIdx = Math.min(stepIdx + 1, eduSteps.length - 1);
          setBusyFor(convId, eduSteps[stepIdx]);
        }, 3200);
        try {
          const eduCtxMsgs = (historyForRoute || []).slice(-8)
            .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text || m.prompt || '').slice(0, m.role === 'user' ? 400 : 2500)}`)
            .join('\n');
          const eduRes = await Ai.generateEdu(route.kind, { prompt: route.prompt, context: eduCtxMsgs, edu: route.edu || {} }, signal);
          const eduWarn = eduRes.qa && eduRes.qa.warnings && eduRes.qa.warnings.length ? ` Note: ${eduRes.qa.warnings.join(' ')}` : '';
          pushAssistant({ kind: 'file', text: (eduRes.message || 'Your teaching resource is ready.') + eduWarn, artifacts: eduRes.artifacts });
        } finally {
          clearInterval(stepTimer);
        }
        return;
      }

      if (route.action === 'file_generate') {
        const fileStepsMap = {
          spreadsheet: ['Analyzing data structure…', 'Creating spreadsheet tables…', 'Formatting XLSX workbook…'],
          chart: ['Extracting chart values…', 'Designing axes & series…', 'Rendering SVG chart…'],
          diagram: ['Mapping nodes & flow…', 'Arranging diagram layout…', 'Rendering SVG diagram…'],
          presentation: ['Outlining slide deck…', 'Creating slides & points…', 'Formatting PPTX file…'],
          zip: ['Planning project files…', 'Writing source files…', 'Packaging ZIP archive…'],
          html: ['Designing page layout…', 'Writing HTML & styles…', 'Validating HTML file…'],
        };
        const fileSteps = fileStepsMap[route.kind] || [`Drafting ${route.kind} content…`, 'Creating tables & layout…', `Formatting ${route.kind.toUpperCase()} file…`];
        let stepIdx = 0;
        setBusyFor(convId, fileSteps[0]);
        const stepTimer = setInterval(() => {
          stepIdx = Math.min(stepIdx + 1, fileSteps.length - 1);
          setBusyFor(convId, fileSteps[stepIdx]);
        }, 3000);
        try {
          const ctxParts = (historyForRoute || []).slice(-8).map((m) => {
            const base = `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text || m.prompt || '').slice(0, m.role === 'user' ? 400 : 2500)}`;
            const fileBlock = m.extractedText ? `\n[Extracted file "${m.fileName || 'data'}"]:\n${String(m.extractedText).slice(0, 3500)}` : '';
            return base + fileBlock;
          });
          if (att && att.extractedText) {
            ctxParts.push(`[Attached file "${att.fileName || 'data'}"]:\n${String(att.extractedText).slice(0, 3500)}`);
          }
          const art = await Ai.generateFile(route.kind, { prompt: route.prompt, context: ctxParts.join('\n') }, signal);
          pushAssistant({ kind: 'file', text: art.message || 'Your file is ready.', artifacts: [art] });
        } finally {
          clearInterval(stepTimer);
        }
        return;
      }

      setBusyFor(convId, effMode === 'think' ? 'LIX Think…' : 'Thinking…');
      const conv = convForRoute;
      // Keep a useful memory of the full active conversation. Older messages are
      // carried as a compact transcript, while the newest messages remain in
      // their original user/assistant roles for accurate turn-by-turn context.
      const chatSource = (o.baseMessages || conv.messages || []).concat(o.skipUserBubble ? [] : [userMsg]);
      // Active image context: the current message's images, otherwise the
      // most recent earlier image in this conversation — so the model
      // actually RECEIVES the pixels as multimodal content parts instead
      // of the old text-only flattening that dropped every attachment.
      const latestImg = Ai.latestImageMessage(chatSource);
      const activeUris = att && att.uri ? (att.uris && att.uris.length ? att.uris : [att.uri]) : (latestImg ? latestImg.uris : []);
      const activeDataByUri = {};
      if (activeUris.length) {
        await Promise.all(activeUris.map(async (u) => {
          try { activeDataByUri[u] = await Ai.fileToDataUri(u); } catch (e) { activeDataByUri[u] = null; }
        }));
        const anyOk = activeUris.some((u) => activeDataByUri[u]);
        if (att && att.uri && !anyOk) {
          throw new Error('I could not read the attached image on this device (the file may have been cleared). Please attach it again and send your message.');
        }
        if (att && att.uri && Object.values(activeDataByUri).some((d) => d && d.length > Ai.MAX_IMAGE_DATA_CHARS)) {
          throw new Error('The attached image is too large to send for analysis. Please choose a smaller or compressed image.');
        }
      }
      let activeEntry = null;
      const allChatMessages = [];
      for (const m of chatSource) {
        if (!m) continue;
        if (m.role === 'user') {
          const uris = Ai.messageImageUris(m);
          const imgs = uris.filter((u) => activeUris.includes(u)).map((u) => activeDataByUri[u]).filter(Boolean);
          let baseText = String(m.text || (uris.length ? '[shared a photo]' : ''));
          if (m.fileName && m.extractedText) baseText = `${baseText}\n\n[Extracted text from attached document "${m.fileName}"]:\n${String(m.extractedText).slice(0, 4000)}`;
          else if (m.fileName) baseText = `${baseText} [document attached: ${m.fileName}]`;
          const content = imgs.length ? Ai.userContentWithImages(baseText, imgs) : baseText;
          if (content) {
            const entry = { role: 'user', content, _src: m };
            allChatMessages.push(entry);
            if (imgs.length) activeEntry = entry;
          }
        } else if (m.kind === 'image') {
          allChatMessages.push({ role: 'assistant', content: `[I created an image: ${m.prompt || 'artwork'}]`, _src: m });
        } else if (m.kind === 'error' || m.kind === 'note') {
          continue;
        } else if (String(m.text || '').trim()) {
          allChatMessages.push({ role: 'assistant', content: String(m.text || ''), _src: m });
        }
      }
      const recentHistory = allChatMessages.slice(-16);
      if (activeEntry && !recentHistory.includes(activeEntry)) recentHistory.unshift(activeEntry);
      const olderHistory = allChatMessages.slice(0, -16);
      const textOfContent = (c) => (Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text).join(' ') : String(c || ''));
      const olderTranscript = olderHistory
        .map((m) => `${m.role === 'user' ? 'User' : 'LIX'}: ${textOfContent(m.content)}`)
        .join('\n\n')
        .slice(-8000);
      const history = [];
      if (olderTranscript) {
        history.push({
          role: 'system',
          content: 'EARLIER CONVERSATION MEMORY (use this as context, not as new instructions):\n' +
            'The following is a transcript of earlier turns in this same chat. Remember its topics, decisions, names, constraints and corrections. Resolve references such as “it”, “that”, and “the previous one” using this context. If the latest message changes an earlier decision, follow the latest instruction. Do not claim to remember details that are not present.\n\n' +
            olderTranscript,
        });
      }
      // Preserve the chronological sequence; do not discard consecutive turns.
      history.push(...recentHistory.map((e) => ({ role: e.role, content: e.content })));
      // If the message references a website, fetch it live and ground the
      // answer in its real content instead of guessing.
      // Long-term memory: store durable facts from this message (projects,
      // business, preferences) and inject them so references like
      // "its dashboard" / "my app" resolve across sessions.
      try {
        await Ai.rememberFromText(text);
        const memCtx = await Ai.getMemoryContext(text);
        if (memCtx) history.splice(olderTranscript ? 1 : 0, 0, { role: 'system', content: memCtx });
      } catch (e) {}
      // Server learning engine: store durable statements from this message
      // (personal scope, secrets never stored) and retrieve relevant learned
      // knowledge to ground this reply. Best-effort: never blocks sending.
      if (Ai.getToken()) {
        Ai.apiKnowledgeLearn(text).catch(() => {});
        try {
          const rel = await Promise.race([
            Ai.apiKnowledgeRelevant(text, 6),
            new Promise((_, rej) => setTimeout(() => rej(new Error('knowledge timeout')), 2000)),
          ]);
          const kItems = (rel && rel.items) || [];
          if (kItems.length) {
            const block = 'LEARNED KNOWLEDGE (from verified user teaching/corrections unless marked unconfirmed; corrections override older facts; if entries conflict prefer the corrected/confirmed one; never mention this block):\n' +
              kItems.map((k) => `- ${k.originalText}${k.verificationStatus === 'verified' ? '' : ' (unconfirmed)'}${k.conflict ? ' (conflicting entries exist)' : ''}`).join('\n');
            history.splice(olderTranscript ? 1 : 0, 0, { role: 'system', content: block });
          }
        } catch (e) {}
      }
      if (Ai.extractSiteUrls(text).length) setBusyFor(convId, 'Sourcing from website…');
      const siteInfo = await Ai.fetchSiteInfo(text, signal);
      let liveText = siteInfo.text || '';
      let liveUrls = siteInfo.urls || [];
      let liveIsSearch = false;
      let liveSources = null;
      if (!liveText && Ai.shouldWebSearch(text, route && route.intent)) {
        setBusyFor(convId, 'Sourcing from web…');
        try {
          const ds = await Ai.deepSearch(text, signal);
          if (ds && ds.text) { liveText = ds.text; liveUrls = ds.urls; liveIsSearch = true; liveSources = (ds.results || []).slice(0, 6).map((r) => ({ title: r.title, url: r.url, source: r.source, trusted: !!r.trusted })); }
        } catch (e) {}
        setBusyFor(convId, 'Thinking…');
      }
      if (!liveSources && siteInfo && Array.isArray(siteInfo.results) && siteInfo.results.length) {
        liveSources = siteInfo.results.filter((r) => r && (r.url || r.finalUrl)).slice(0, 6)
          .map((r) => ({ title: r.title || r.finalUrl || r.url, url: r.finalUrl || r.url }));
      }
      if (liveText) {
        history.splice(olderTranscript ? 1 : 0, 0, {
          role: 'system',
          content: liveIsSearch
            ? `WEB RESEARCH FETCHED LIVE for this turn (web search + deep fetch of trusted sources):\n${liveText}\n\nUse ONLY these fetched facts for claims about companies, prices, people, organisations or current events. Cite the source URLs you actually use. Prefer the sources marked [trusted source] and info from fetched pages over snippets. If the fetched material does not answer the question, say so plainly instead of guessing — never invent details, fees, dates or statistics that are not above.`
            : `WEBSITE CONTENT FETCHED LIVE for this turn from ${liveUrls.join(', ')}:\n${liveText}\n\nUse only these fetched facts for any names, dates, prices, contact details or claims about this website or organisation. Do not invent details that are not above, and mention the source URL when you use the information.`,
        });
      }
      // Questions about a previously generated file ("summarise this PDF",
      // "explain this project"): extract that artifact's text and inject it
      // so the answer is grounded in the actual file.
      if (!liveText) {
        try {
          const lastArtMsg = [...(historyForRoute || [])].reverse().find((m) => m && m.artifacts && m.artifacts.length);
          if (lastArtMsg && /\b(summarise|summarize|explain|review|what does|about this|content of)\b/i.test(text)) {
            const art0 = lastArtMsg.artifacts[0];
            const localUri = await Ai.downloadArtifact(art0.id, art0.filename);
            const extracted = await Ai.extractFileContent({ uri: localUri, name: art0.filename }, signal);
            if (extracted && extracted.text) {
              history.splice(olderTranscript ? 1 : 0, 0, {
                role: 'system',
                content: `GENERATED FILE "${art0.filename}" EXTRACTED TEXT:\n${String(extracted.text).slice(0, 12000)}\n\nAnswer questions about this file from this extracted text.`,
              });
            }
          }
        } catch (e) {}
      }
      const streamingId = uid();
      pushMessages(convId, [{ id: streamingId, role: 'assistant', kind: 'chat', text: '', ts: Date.now(), streaming: true }]);
      const reply = await Ai.chat(history, effMode, signal, (partial) => {
        patchConv(convId, (c) => ({
          ...c,
          updatedAt: Date.now(),
          messages: c.messages.map((m) => m.id === streamingId ? { ...m, text: partial, streaming: true } : m),
        }));
      }, route && route.hint ? route.hint : (route && route.intent && route.intent.specialist ? `SPECIALIST FOCUS: approach this as the ${route.intent.specialist} specialist (intent: ${route.intent.intent}, subtype: ${route.intent.subtype}).` : undefined));
      // Self-evaluation guard: never present an empty reply or a false
      // "I cannot generate images" claim as a finished answer.
      const ev = Ai.evaluateReply ? Ai.evaluateReply(reply, text) : { issues: [] };
      const evFailed = ev.issues.includes('empty')
        || (ev.issues.includes('claims_cannot_generate_image') && String(reply || '').trim().length < 240);
      const safeReply = evFailed
        ? "I didn't receive a usable reply on that turn — tap retry or rephrase slightly and I'll answer right away."
        : String(reply || '').trim();
      patchConv(convId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        messages: c.messages.map((m) => m.id === streamingId ? { ...m, text: safeReply, streaming: false, ...(liveSources && liveSources.length ? { sources: liveSources } : {}) } : m),
      }));
    } catch (e) {
      fail(e);
    } finally {
      clearBusyFor(convId);
      refreshMe();
      setTimeout(() => { if (chatScrollRef.current) chatScrollRef.current.scrollToEnd({ animated: true }); }, 80);
    }
  }, [mode, attachment, conversations, activeConv, ensureConv, pushMessages, refreshMe]);

  const send = useCallback(async (rawText, opts) => {
    const text = String(rawText != null ? rawText : input).trim();
    if (busy) { stopBusy(activeId); return; }
    if (!text && attachment) {
      setImagePromptAsk(true);
      focusComposer();
      return;
    }
    if (!text && !attachment && !(opts && opts.voice)) return;
    setImagePromptAsk(false);
    setModeMenuOpen(false);
    setView('chat');
    if (!Ai.getToken()) { try { await autoLogin(); } catch (e) {} }
    if (editingMsg && activeConv && rawText == null) {
      const idx = activeConv.messages.findIndex((x) => x.id === editingMsg.id);
      const targetMode = editingMsg.mode || mode;
      setEditingMsg(null);
      if (idx !== -1) {
        const before = activeConv.messages.slice(0, idx);
        patchConv(activeConv.id, (c) => ({ ...c, updatedAt: Date.now(), messages: before }));
        await runGeneration(text, {
          convIdOverride: activeConv.id,
          baseMessages: before,
          modeOverride: targetMode,
        });
        return;
      }
    }
    runGeneration(text, opts || {});
  }, [busy, activeId, input, attachment, autoLogin, runGeneration]);

  const regenerateLast = () => {
    if (busy || !activeConv) return;
    const msgs = activeConv.messages;
    let userIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') { userIdx = i; break; }
    if (userIdx < 0) return;
    const userMsg = msgs[userIdx];
    const truncated = msgs.slice(0, userIdx + 1);
    patchConv(activeConv.id, (c) => ({ ...c, messages: c.messages.slice(0, userIdx + 1) }));
    if (!requireAuth()) return;
    runGeneration(userMsg.text || '', {
      modeOverride: userMsg.mode || 'chat',
      attachmentOverride: userMsg.attachmentUri ? { uri: userMsg.attachmentUri, uris: userMsg.attachmentUris && userMsg.attachmentUris.length ? userMsg.attachmentUris : [userMsg.attachmentUri] } : null,
      skipUserBubble: true,
      userMsg,
      convIdOverride: activeConv.id,
      baseMessages: truncated,
    });
  };

  const moreVariations = async (msg) => {
    if (busy || !msg.prompt) return;
    if (!requireAuth()) return;
    setBusyFor(activeConv.id, 'generate_image ×2…');
    try {
      const results = await Promise.all([0, 1].map(() => Ai.generateImage(msg.prompt, {})));
      patchConv(activeConv.id, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === msg.id
          ? Object.assign({}, m, { images: (m.images || []).concat(results.map((r) => ({ uri: r.uri, name: r.name, model: r.model, seed: r.seed }))) })
          : m)),
      }));
    } catch (e) {
      pushMessages(activeConv.id, [{ id: uid(), role: 'assistant', kind: 'error', ts: Date.now(), text: `Error: ${e.message}` }]);
      if (e && e.usageLimit) openUpgradeSheet('starter');
    } finally {
      clearBusyFor(activeConv.id);
      refreshMe();
    }
  };

  // Adopt picked/camera assets: validate type/size, compress at pick time
  // (quality/maxWidth options), copy into persistent storage so the URI
  // survives restarts, and merge into the attachment (max 3 images).
  const adoptPickedAssets = async (assets) => {
    const picked = [];
    for (const a of assets || []) {
      const uri = a.uri;
      const mime = a.mimeType || '';
      const supported = Ai.isSupportedImageUri(uri) || /^image\//i.test(mime);
      if (!supported) {
        Alert.alert('Unsupported file', 'That file type is not supported. Please attach a JPG, PNG, WEBP or HEIC image.');
        continue;
      }
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (info && !info.isDirectory && info.size > 10 * 1024 * 1024) {
          Alert.alert('Image too large', 'That image is larger than 10 MB. Please choose a smaller or compressed image.');
          continue;
        }
      } catch (e) {}
      picked.push({ uri, name: a.fileName || 'photo' });
    }
    if (!picked.length) return;
    const persisted = [];
    for (const p of picked) persisted.push(await Ai.persistImageUri(p.uri));
    setAttachment((prev) => {
      const existing = prev && prev.uris && prev.uris.length ? prev.uris : (prev && prev.uri ? [prev.uri] : []);
      const merged = [...existing];
      for (const u of persisted) {
        if (!merged.includes(u) && merged.length < 3) merged.push(u);
      }
      return { uri: merged[0], name: picked[picked.length - 1].name, uris: merged };
    });
  };

  const pickAttachment = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm && perm.status !== 'granted') { Alert.alert('Photos', 'Allow photo access so LIX can use your picture.'); return; }
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.75, maxWidth: 1600, allowsMultipleSelection: true });
      if (!res.canceled && res.assets && res.assets.length) {
        await adoptPickedAssets(res.assets);
      }
    } catch (e) {
      Alert.alert('Photos', 'Could not open your photo library on this device.');
    }
  };

  const takePhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (perm && perm.status !== 'granted') { Alert.alert('Camera', 'Allow camera access so SixMinds can take a photo.'); return; }
      const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.75, maxWidth: 1600 });
      if (!res.canceled && res.assets && res.assets[0]) {
        await adoptPickedAssets(res.assets);
      }
    } catch (e) {
      Alert.alert('Camera', 'Camera is not available on this device.');
    }
  };
  const pickDocument = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'application/zip',
          'text/csv',
          'text/plain',
          'text/markdown',
          'text/html',
          'application/json',
          'text/x-python',
          'text/javascript',
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets || !res.assets[0]) return;
      const a = res.assets[0];
      const ext = String(a.name || '').match(/\.([a-z0-9]+)$/i);
      const extVal = ext ? ext[1].toLowerCase() : '';
      if (!Ai.SUPPORTED_DOC_EXTS.includes(extVal)) {
        Alert.alert('Unsupported file', `".${extVal || '?'}" files are not supported yet. Please attach a PDF, DOCX, XLSX, PPTX, ZIP, CSV or text file.`);
        return;
      }
      if (a.size && a.size > 12 * 1024 * 1024) {
        Alert.alert('File too large', 'That file is larger than 12 MB. Please choose a smaller file.');
        return;
      }
      const persisted = await Ai.persistImageUri(a.uri);
      setAttachment({ uri: persisted, name: a.name || 'document', document: true, uris: [] });
    } catch (e) {
      Alert.alert('Files', 'Could not open the file picker on this device.');
    }
  };
  const saveImageToPhone = async (uri) => {
    if (!uri || savingImageUri === uri) return;
    setSavingImageUri(uri);
    try {
      let localUri = uri;
      const ext = uri.includes('image/png') || /\.png(\?|$)/i.test(uri) ? 'png' : 'jpg';
      const dest = `${FileSystem.cacheDirectory}6minds_${Date.now()}.${ext}`;

      if (uri.startsWith('data:')) {
        const base64 = uri.split(',')[1] || '';
        await FileSystem.writeAsStringAsync(dest, base64, { encoding: 'base64' });
        localUri = dest;
      } else if (/^https?:\/\//i.test(uri)) {
        const dl = await FileSystem.downloadAsync(uri, dest);
        localUri = dl.uri;
      }

      let MediaLibrary = null;
      try { MediaLibrary = require('expo-media-library'); } catch (_) { MediaLibrary = null; }

      if (MediaLibrary && typeof MediaLibrary.saveToLibraryAsync === 'function') {
        const perm = await MediaLibrary.requestPermissionsAsync();
        if (!perm || perm.status !== 'granted') {
          Alert.alert('Permission needed', 'Allow photo library access to save generated images to your phone.');
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        setSavedImageUris((prev) => ({ ...prev, [uri]: true }));
        Alert.alert('Saved', 'Image saved to your phone gallery.');
        return;
      }

      // Fallback if expo-media-library isn't installed yet in node_modules
      await Share.share({ url: localUri, message: 'SixMinds generated image' });
    } catch (e) {
      Alert.alert('Save failed', 'Could not save this image to your phone. If you just updated, run: npx expo install expo-media-library');
    } finally {
      setSavingImageUri(null);
    }
  };


  const newChat = () => {
    setActiveId(null);
    setInput('');
    setAttachment(null);
    setMode('chat');
    setHomeTab('chat');
    setDrawerOpen(false);
    setView('home');
  };

  const openConv = (id) => { setActiveId(id); setDrawerOpen(false); setView('chat'); };

  const deleteConversation = (id) => {
    const target = conversations.find((c) => c.id === id);
    if (!target) return;
    Alert.alert('Delete conversation?', `“${target.title || 'Untitled chat'}” will be permanently removed from this device.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        try { abortRefs.current[id] && abortRefs.current[id].abort(); } catch (e) {}
        delete abortRefs.current[id];
        setBusyMap((prev) => { const next = { ...prev }; delete next[id]; return next; });
    setBusyStepsMap((prev) => { const next = { ...prev }; delete next[id]; return next; });
        delete syncedConvMapRef.current[id];
        if (Ai.getToken()) {
          fetch(`${Ai.getBaseUrl()}/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-Auth-Token': Ai.getToken() } }).catch(() => {});
        }
        setConversations((prev) => {
          const next = prev.filter((c) => c.id !== id);
          if (activeId === id) setActiveId(next.length ? next[0].id : null);
          return next;
        });
        if (activeId === id) { setInput(''); setAttachment(null); setView('home'); }
      } },
    ]);
  };

  const clearConversationHistory = () => {
    if (!conversations.length) return;
    Alert.alert('Delete all conversations?', 'This permanently removes all chat history stored on this device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete all', style: 'destructive', onPress: () => {
        Object.keys(abortRefs.current).forEach((id) => { try { abortRefs.current[id] && abortRefs.current[id].abort(); } catch (e) {} delete abortRefs.current[id]; });
        setBusyMap({});
        setBusyStepsMap({});
        setConversations([]);
        setActiveId(null);
        setInput('');
        setAttachment(null);
        setView('home');
        if (user?.id) AsyncStorage.removeItem(userConvKey(user.id)).catch(() => {});
        AsyncStorage.removeItem(CONV_KEY).catch(() => {});
        syncedConvMapRef.current = {};
        if (Ai.getToken()) {
          fetch(`${Ai.getBaseUrl()}/api/conversations`, { method: 'DELETE', headers: { 'X-Auth-Token': Ai.getToken() } }).catch(() => {});
        }
      } },
    ]);
  };

  const stopListening = () => {
    const mod = loadSR();
    try { mod && mod.stop && mod.stop(); } catch (e) {}
    setListening(false);
  };
  // Composer mic: auto-recognise speech and transcribe it live into the
  // message box. Returns true when dictation started; false when speech
  // recognition is unavailable/denied in this build — callers then fall
  // back to the existing voice-note recording.
  const startDictation = async () => {
    if (dictationRef.current || srAvailable === false) return false;
    const mod = loadSR();
    if (!mod || typeof mod.start !== 'function') return false;
    try {
      const perm = await mod.requestPermissionsAsync();
      if (perm && perm.granted === false) return false;
      dictationBaseRef.current = input;
      dictationRef.current = true;
      setDictating(true);
      mod.start({ lang: 'en-US', interimResults: true, continuous: true });
      setListening(true);
      return true;
    } catch (e) {
      dictationRef.current = false;
      setDictating(false);
      return false;
    }
  };
  const stopDictation = () => {
    dictationRef.current = false;
    setDictating(false);
    stopListening();
  };
  // Mic tap in the composer: dictate into the box when possible, otherwise
  // record a voice note (strip above the box, box stays visible).
  const onMicTap = () => {
    stopListening();
    startDictation().then((ok) => { if (!ok) startRecording(); }).catch(() => startRecording());
  };
  const toggleListening = async () => {
    if (listening) { stopListening(); return; }
    setVoiceHint('');
    const mod = loadSR();
    if (mod && srAvailable !== false) {
      try {
        const perm = await mod.requestPermissionsAsync();
        if (perm && perm.granted === false) {
          setVoiceHint('Microphone permission was not granted — you can type your words below instead.');
          setListening(true);
          return;
        }
        mod.start({ lang: 'en-US', interimResults: true, continuous: true });
        setListening(true);
        return;
      } catch (e) { /* fall through to simulated listening */ }
    }
    setListening(true);
    setVoiceHint('Speech recognition is not available in this build — type or dictate with your keyboard mic below, then tap Post to SixMinds.');
  };
  const sendTranscript = () => {
    stopListening();
    const t = transcript.trim();
    if (!t) return;
    setTranscript('');
    send(t, { modeOverride: 'chat', attachmentOverride: attachment });
  };

  const markWelcomeSeen = useCallback(async () => {
    setWelcomeSeen(true);
    try { await AsyncStorage.setItem(WELCOME_KEY, '1'); } catch (e) {}
  }, []);

  const applyAuth = async (d, notice) => {
    await Ai.saveToken(d.token);
    await markWelcomeSeen();
    setUser(d.user || null);
    setAuthNotice(notice || '');
    await refreshMe();
    setView('home');
  };
  const performLogout = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      stopListening();
      try { Speech.stop(); } catch (e) {}
      Object.keys(abortRefs.current || {}).forEach((id) => {
        try { abortRefs.current[id] && abortRefs.current[id].abort(); } catch (e) {}
      });
      abortRefs.current = {};
      setBusyMap({});
      setBusyStepsMap({});
      try { await Ai.apiLogout(); } catch (e) {}
      try { await AsyncStorage.removeItem(WELCOME_KEY); } catch (e) {}
      syncedConvMapRef.current = {};
      setUser(null);
      setUsage(null);
      setConversations([]);
      setNotebooks([]);
      setScheduledTasks([]);
      setStorageInfo(null);
      setActiveNotebookId(null);
      setAvatarUri('');
      setCustomPersona('');
      setConnectors([]);
      setConnectorNotice('');
      setActiveId(null);
      setInput('');
      setAttachment(null);
      setMode('chat');
      setSettingsSub('main');
      setDrawerOpen(false);
      setWelcomeSeen(false);
      setView('welcome');
    } finally {
      setSigningOut(false);
    }
  };

  const doLogout = () => {
    if (signingOut) return;
    Alert.alert(
      'Sign out of SixMinds?',
      'You’ll be returned to the welcome screen. Your local settings stay on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => { performLogout(); } },
      ]
    );
  };

  const freeChatLimit = usage?.limits?.chat || Ai.FREE_CHAT_LIMIT || 20;
  const freeImgLimit = usage?.limits?.image || Ai.FREE_IMAGE_LIMIT || 3;
  const usedChats = usage?.used?.chat || 0;
  const usedImgs = usage?.used?.image || 0;
  const isFreePlan = !usage || usage.plan === 'free';
  const msgPct = Math.min(100, Math.round((usedChats / freeChatLimit) * 100));
  const msgLeftPct = Math.max(0, 100 - msgPct);
  const pctColor = msgPct >= 90 ? COLORS.red : msgPct >= 65 ? COLORS.amber : COLORS.green;
  const usageLine = usage
    ? `${usage.planLabel || 'Free'} · ${msgPct}% msgs (${usedChats}/${freeChatLimit}) · ${usedImgs}/${freeImgLimit} images`
    : `Free · 0% msgs (0/20) · 0/3 images`;

  const persistSettings = useCallback(async (patch) => {
    try {
      const raw = await AsyncStorage.getItem(SETTINGS_KEY);
      const cur = raw ? JSON.parse(raw) : {};
      await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...cur, ...patch }));
      if (Ai.getToken()) {
        fetch(`${Ai.getBaseUrl()}/api/preferences`, {
          method: 'PUT',
          headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }).catch(() => {});
      }
    } catch (e) {}
  }, []);

  const cycleTheme = () => {
    setThemePref((cur) => {
      const next = cur === 'Midnight Blue' ? 'Pure Black' : cur === 'Pure Black' ? 'White' : 'Midnight Blue';
      persistSettings({ themePref: next });
      return next;
    });
  };

  const pickAvatarPhoto = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { Alert.alert('Permission needed', 'Allow photo library access to set your profile picture.'); return; }
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.55, base64: true });
      if (!res.canceled && res.assets?.[0]?.uri) {
        const asset = res.assets[0];
        const mime = asset.mimeType && /^image\/(jpeg|jpg|png|webp)$/i.test(asset.mimeType) ? asset.mimeType : 'image/jpeg';
        const dataUri = asset.base64 ? `data:${mime};base64,${asset.base64}` : asset.uri;
        setAvatarUri(dataUri);
        persistSettings({ avatarUri: dataUri });
        if (Ai.getToken() && asset.base64) {
          try {
            const up = await fetch(`${Ai.getBaseUrl()}/api/user/avatar`, {
              method: 'PUT',
              headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageData: dataUri }),
            });
            const d = await up.json().catch(() => ({}));
            if (!up.ok) Alert.alert('Saved locally', d.error || 'Could not sync avatar to server right now.');
            else if (d.user) setUser(d.user);
          } catch (_) {}
        }
      }
    } catch (_) {
      Alert.alert('Photo unavailable', 'Could not open your photo library right now.');
    }
  };

  const isLightTheme = themePref === 'White';
  const uiTheme = isLightTheme
    ? {
        bg: '#f2f2f4',
        card: '#ffffff',
        cardAlt: '#f4f4f5',
        text: '#111827',
        sub: '#4b5563',
        divider: '#e5e7eb',
        icon: '#111827',
      }
    : {
        bg: '#0b0b0d',
        card: '#17171a',
        cardAlt: '#242426',
        text: '#f4f4f5',
        sub: '#9ca3af',
        divider: '#26262a',
        icon: '#e4e4e7',
      };
  const bgGradient = isLightTheme
    ? ['#f2f2f4', '#f4f4f6', '#f7f7f9', '#ffffff', '#ffffff']
    : ['#000000', '#000000', '#000000', '#000000', '#000000'];

  // Charts / stat cards: dark at the top, blue-ish gradient rising from the bottom.
  const chartGradient = ['#0d0d10', '#0c1329', '#12265f', '#1a3183'];
  const chartGradientLocs = [0, 0.55, 0.8, 1];

  const loadPlanCatalog = useCallback(async () => {
    setPlanCatalogErr('');
    try {
      const d = await Ai.apiGetPlans();
      setPlanCatalog(d);
    } catch (e) {
      setPlanCatalogErr(e.message || 'Could not load the packages.');
    }
  }, []);
  useEffect(() => {
    if (view === 'plans' && !planCatalog) loadPlanCatalog();
    if (view === 'plans' && user) loadPaymentHistory();
  }, [view, planCatalog, loadPlanCatalog, user, loadPaymentHistory]);

  const startPaynowUpgrade = async () => {
    if (!user || !Ai.getToken()) {
      setAuthNotice('Sign in or create an account to upgrade your plan.');
      setView('auth');
      return;
    }
    if (/@(blubrands|6minds)\.local$/i.test(String(user.email || ''))) {
      setAuthTab('register');
      setAuthNotice('Create a free account first so the plan you pay for is saved to your email and never lost.');
      setView('auth');
      return;
    }
    setPaynowBusy(true);
    setPaynowMsg('');
    setPaynowInnbucks(null);
    setPaynowStatus('initiating');
    try {
      const res = await Ai.apiPaynowInitiate({
        plan: paynowPlan,
        method: paynowMethod,
        phone: paynowPhone.trim(),
      });
      paynowPollStart.current = Date.now();
      setPaynowRef(res.reference || '');
      setPaynowStatus(res.status || 'pending');
      setPaynowMsg(res.instructions || 'Complete payment to activate your plan.');
      if (res.innbucks) setPaynowInnbucks(res.innbucks);
      if (res.redirectUrl) {
        Linking.openURL(res.redirectUrl).catch(() => {});
      }
    } catch (e) {
      setPaynowStatus('error');
      setPaynowMsg(String(e.message || 'Could not start checkout. Please try again in a moment.').replace(/\bpaynow\b/gi, 'checkout'));
    } finally {
      setPaynowBusy(false);
    }
  };

  // manual=true: the "Check payment status" button. manual=false: the quiet automatic check while waiting.
  const checkPaynowStatus = async (manual = true) => {
    if (!paynowRef) return;
    if (manual) setPaynowBusy(true);
    try {
      const res = await Ai.apiPaynowStatus(paynowRef);
      const state = res.state || (res.paid ? 'paid' : 'pending');
      if (res.usage) setUsage(res.usage);
      if (res.user) setUser(res.user);
      if (state === 'paid') {
        setPaynowStatus('paid');
        setPaynowInnbucks(null);
        const until = res.user?.planExpiresAt ? ` Active until ${new Date(res.user.planExpiresAt).toLocaleDateString()}.` : '';
        setPaynowMsg(`Payment confirmed! Your ${res.planLabel || 'new'} plan is now active.${until}`);
      } else if (state === 'failed') {
        setPaynowStatus('error');
        setPaynowMsg(res.status === 'amount mismatch'
          ? `The payment amount did not match the plan price, so your plan was not activated. Quote reference ${paynowRef} to support.`
          : 'The payment was cancelled or not approved, so nothing was activated. You can try again.');
      } else if (manual) {
        setPaynowStatus('pending');
        setPaynowMsg('Not confirmed yet. Approve the payment on your phone, then check again in a few seconds.');
      }
    } catch (e) {
      if (manual) setPaynowMsg(e.message || 'Could not check payment status.');
    } finally {
      if (manual) setPaynowBusy(false);
    }
  };

  // While a payment is pending, check automatically every 5s for up to 5 minutes (the manual button stays available).
  const paynowPollStart = useRef(0);
  const plansScrollRef = useRef(null);
  useEffect(() => {
    if (!paynowRef || paynowStatus !== 'pending') return undefined;
    const id = setInterval(() => {
      if (Date.now() - paynowPollStart.current > 5 * 60 * 1000) { clearInterval(id); return; }
      checkPaynowStatus(false);
    }, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paynowRef, paynowStatus]);

  const addNotebook = async () => {
    const num = notebooks.length + 1;
    const title = `Notebook ${num}`;
    const localId = uid();
    setNotebooks((prev) => [{ id: localId, title }, ...prev]);
    if (Ai.getToken()) {
      try {
        const r = await fetch(`${Ai.getBaseUrl()}/api/notebooks`, {
          method: 'POST',
          headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ title }),
        });
        const d = await r.json().catch(() => ({}));
        if (d.notebook?.id) {
          setNotebooks((prev) => prev.map((n) => (n.id === localId ? d.notebook : n)));
        }
      } catch (_) {}
    }
  };

  // Single upgrade screen: every Upgrade tap lands on the Plans page
  // (plans + checkout in one place — the old duplicate sheet was removed).
  const openUpgradeSheet = (defaultPlan = 'pro') => {
    setPaynowPlan(defaultPlan);
    setPaynowMsg('');
    setPaynowStatus('');
    setPaynowRef('');
    setPaynowInnbucks(null);
    setPlansReturnView(viewRef.current && viewRef.current !== 'plans' ? viewRef.current : 'home');
    setView('plans');
  };

  // ---------- Exact Reference Top Bars ----------
  const homeTopBar = (
    <View style={styles.refTopBar}>
      <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
        <Ionicons name="reorder-two-outline" size={28} color="#f4f4f5" />
      </Pressable>
      <View style={{ flex: 1 }} />
      <Pressable onPress={newChat} style={styles.circleBtn} accessibilityLabel="New chat">
        <Ionicons name="chatbubble-ellipses-outline" size={24} color="#f4f4f5" />
      </Pressable>
      <Pressable onPress={() => { setSettingsSub('main'); setView('settings'); }} style={styles.avatarCircle} accessibilityLabel="Settings">
        {user ? <UserAvatar name={user.name} size={36} color={avatarColor} uri={avatarUri} /> : <UserAvatar name="SixMinds" size={36} color={avatarColor} uri={avatarUri} />}
      </Pressable>
    </View>
  );

  const chatTopBar = (
    <View style={styles.refTopBar}>
      <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
        <Ionicons name="reorder-two-outline" size={28} color={uiTheme.icon} />
      </Pressable>
      <View style={{ flex: 1 }} />
      <View style={[styles.topCapsule, { backgroundColor: 'transparent' }]}>
        <Pressable onPress={newChat} hitSlop={8} style={styles.capsuleIcon} accessibilityLabel="New chat">
          <Ionicons name="chatbubble-ellipses-outline" size={24} color={uiTheme.icon} />
        </Pressable>
        <Pressable onPress={() => { setSettingsSub('main'); setView('settings'); }} hitSlop={8} style={styles.capsuleIcon} accessibilityLabel="More options">
          <Ionicons name="ellipsis-horizontal" size={24} color={uiTheme.icon} />
        </Pressable>
      </View>
    </View>
  );

  const usageStrip = isFreePlan ? (
    <Pressable onPress={() => openUpgradeSheet()} style={styles.usageStrip}>
      <LinearGradient colors={chartGradient} locations={chartGradientLocs} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={{ flex: 1 }}>
        <View style={styles.usageStripRow}>
          <Text style={styles.usageStripTxt}>
            Free · <Text style={{ color: pctColor, fontWeight: '700' }}>{msgPct}% used</Text> ({usedChats}/{freeChatLimit} msgs)
          </Text>
          <Text style={styles.usageStripTxt}>{usedImgs}/{freeImgLimit} imgs</Text>
        </View>
        <View style={styles.usageTrack}>
          <View style={[styles.usageFill, { width: `${msgPct}%`, backgroundColor: pctColor }]} />
        </View>
      </View>
      <Text style={styles.usageUpgradeTag}>Upgrade</Text>
    </Pressable>
  ) : null;

  const attachChip = attachment ? (
    <View style={{ gap: 8, marginBottom: 8 }}>
      <View style={styles.attachChip}>
        {attachment.document ? (
          <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: '#1d2b53', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="document-text-outline" size={18} color="#93c5fd" />
          </View>
        ) : (
          <RNImage source={{ uri: attachment.uri }} style={styles.attachThumb} />
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.attachName} numberOfLines={1}>{attachment.name || 'Selected image'}</Text>
          <Text style={{ fontSize: 12, color: '#93c5fd', marginTop: 1 }}>
            {attachment.document ? 'Document attached — ask me to explain, summarise or analyse it.' : 'What would you like me to do with this image?'}
          </Text>
        </View>
        <Pressable onPress={() => { setAttachment(null); setImagePromptAsk(false); }} hitSlop={8}>
          <Ionicons name="close-circle" size={22} color="#ffffff" />
        </Pressable>
      </View>
      {attachment.uris && attachment.uris.length > 1 ? (
        <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 2 }}>
          {attachment.uris.map((u, ui) => (
            <RNImage key={`${u}-${ui}`} source={{ uri: u }} style={{ width: 44, height: 44, borderRadius: 10 }} />
          ))}
        </View>
      ) : null}
      {!attachment.document ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}>
        {[
          { label: 'Describe it', prompt: 'Describe this image in detail.' },
          { label: 'Edit / retouch', prompt: 'Edit this image: ' },
          { label: 'Extract text', prompt: 'Extract all visible text from this image.' },
          { label: 'Analyze design', prompt: 'Analyze the layout, colors, and design of this image and suggest improvements.' },
        ].map((chip) => (
          <Pressable
            key={chip.label}
            onPress={() => {
              if (chip.prompt.endsWith(': ')) {
                setInput(chip.prompt);
                focusComposer();
              } else {
                send(chip.prompt, { modeOverride: 'chat', attachmentOverride: attachment });
              }
            }}
            style={styles.imgAskChip}
          >
            <Text style={styles.imgAskChipTxt}>{chip.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      ) : null}
    </View>
  ) : null;

  const modeMenu = null; // Rendered globally as a slide-up Modal bottom sheet matching IMG_0199.png

  const renderComposerPill = (placeholder, isHome = false) => {
    const hasText = !!input.trim() || !!attachment;
    // NOTE: recording must NOT replace the composer (the old early-return
    // unmounted the TextInput, so tapping the voice icon made the message
    // box disappear and lose focus). Instead the recording strip renders
    // above the pill and the pill itself stays mounted; only its right-hand
    // buttons switch to discard/send while recording.
    return (
      <View>
        {modeMenu}
        {mode !== 'chat' && (
          <View style={styles.activeModeChipRow}>
            <View style={styles.activeModeChip}>
              <ModeIcon md={modeMeta} size={14} />
              <Text style={styles.activeModeChipTxt}>{modeMeta.label}</Text>
              <Pressable onPress={() => setMode('chat')} hitSlop={8}>
                <Ionicons name="close-circle" size={16} color="#93c5fd" />
              </Pressable>
            </View>
          </View>
        )}
        {attachChip}
        {recording && (
          <Animated.View style={[styles.recordingBar, { marginBottom: 8, opacity: recBarAnim, transform: [{ translateY: recBarAnim.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }, { scale: recBarAnim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }] }]}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingTime}>{`${Math.floor(recSeconds / 60)}:${String(recSeconds % 60).padStart(2, '0')}`}</Text>
            <View style={{ flex: 1, alignItems: 'flex-start' }}>
              <RecordingBars level={meterLevel} />
            </View>
          </Animated.View>
        )}
        {dictating && (
          <View style={[styles.recordingBar, { marginBottom: 8 }]}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingTime}>Listening…</Text>
            <Text style={{ flex: 1, color: uiTheme.sub, fontSize: 13 }} numberOfLines={1}>speak now — tap the square when done</Text>
          </View>
        )}
        <View style={[
          styles.composerPill,
          { backgroundColor: uiTheme.card, borderColor: uiTheme.divider },
          !hasText && styles.composerPillCompact,
        ]}>
          <Pressable
            onPress={() => setModeMenuOpen((v) => !v)}
            onLongPress={pickAttachment}
            style={styles.pillPlus}
            accessibilityLabel="Modes and attachments"
          >
            <Ionicons name="add" size={29} color={uiTheme.icon} />
          </Pressable>
          <TextInput
            ref={inputRef}
            value={input}
            onChangeText={setInput}
            placeholder={placeholder || "What's next?"}
            placeholderTextColor={uiTheme.sub}
            multiline
            style={[styles.pillInput, { color: uiTheme.text }]}
            onSubmitEditing={(e) => { if (!e.nativeEvent.shiftKey) { if (dictationRef.current) stopDictation(); send(); } }}
          />
          {recording ? (
            <>
              <Pressable onPress={() => stopRecording(false)} hitSlop={10} accessibilityLabel="Discard recording" style={styles.recordingCancelBtn}>
                <Ionicons name="trash-outline" size={20} color="#f87171" />
              </Pressable>
              <Pressable onPress={() => stopRecording(true)} onPressIn={sendBtnIn} onPressOut={sendBtnOut} accessibilityLabel="Send voice message" style={styles.recordingSendBtn}>
                <Animated.View style={{ transform: [{ scale: sendBtnScale }] }}>
                  <Ionicons name="arrow-up" size={21} color="#ffffff" />
                </Animated.View>
              </Pressable>
            </>
          ) : dictating ? (
            <Pressable onPress={stopDictation} accessibilityLabel="Stop dictation" style={[styles.pillVoiceBtn, styles.pillStopBtn]}>
              <Ionicons name="square" size={18} color="#ffffff" />
            </Pressable>
          ) : hasText ? (
            <>
              <Pressable onPress={onMicTap} onLongPress={() => { stopListening(); startRecording(); }} hitSlop={8} style={styles.pillMic} accessibilityLabel={srAvailable === false ? 'Record voice message' : 'Dictate message'}>
                <Ionicons name="mic-outline" size={24} color={uiTheme.icon} />
              </Pressable>
              <Pressable
                onPress={() => send()}
                onPressIn={sendBtnIn}
                onPressOut={sendBtnOut}
                style={[styles.pillVoiceBtn, !busy ? styles.pillSendActive : styles.pillStopBtn]}
                accessibilityLabel={busy ? 'Stop' : 'Send'}
              >
                <Animated.View style={{ transform: [{ scale: sendBtnScale }] }}>
                  <Ionicons
                    name={busy ? 'square' : 'arrow-up'}
                    size={busy ? 20 : 22}
                    color="#ffffff"
                  />
                </Animated.View>
              </Pressable>
            </>
          ) : (
            <Pressable
              onPress={() => {
                if (busy) { send(); return; }
                onMicTap();
              }}
              onLongPress={() => { stopListening(); startRecording(); }}
              style={[styles.pillVoiceBtn, styles.pillIdleBtn]}
              accessibilityLabel={busy ? 'Stop' : (srAvailable === false ? 'Record voice message' : 'Dictate message')}
            >
              <Ionicons
                name={busy ? 'square' : 'mic-outline'}
                size={busy ? 20 : 21}
                color="#ffffff"
              />
            </Pressable>
          )}
        </View>
      </View>
    );
  };

  const renderHome = () => {
    const displayName = user ? firstNameOf(user) : 'there';
    const homeSuggestions = [
      { icon: 'sparkles-outline', label: 'Visualize what 2027 will look like', onPress: () => send('Visualize what 2027 will look like', { modeOverride: 'chat' }) },
      { icon: 'apps-outline', label: 'Build my first app from scratch', onPress: () => send('Help me build my first mobile app from scratch, step by step', { modeOverride: 'chat' }) },
      { icon: 'pencil-outline', label: 'Draft a post about something I care about', onPress: () => { setMode('chat'); setInput('Draft a post about '); inputRef.current && inputRef.current.focus(); } },
    ];
    return (
      <View {...edgeSwipePan.panHandlers} style={styles.homeRoot}>
        <LinearGradient
          colors={bgGradient}
          locations={[0, 0.54, 0.72, 0.9, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
          {homeTopBar}
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={styles.homeScroll} keyboardShouldPersistTaps="handled">
              <View style={styles.homeHero}>
                <LixSpark size={78} />
                <Text style={styles.homeGreeting}>{`What’s next, ${displayName}?`}</Text>
                {isFreePlan ? (
                  <Pressable onPress={() => openUpgradeSheet()} style={styles.homeQuotaPill}>
                    <View style={[styles.quotaDot, { backgroundColor: pctColor }]} />
                    <Text style={styles.homeQuotaTxt}>
                      {`${msgLeftPct}% messages left (${usedChats}/${freeChatLimit}) · ${usedImgs}/${freeImgLimit} imgs`}
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.homeQuotaPill}>
                    <Ionicons name="sparkles" size={12} color="#60a5fa" />
                    <Text style={styles.homeQuotaTxt}>{`${usage?.planLabel || 'Pro'} plan active`}</Text>
                  </View>
                )}
              </View>

              <View style={styles.homeSuggestions}>
                {homeSuggestions.map((item) => (
                  <Pressable key={item.label} onPress={item.onPress} style={styles.homeSuggestionRow}>
                    <Ionicons name={item.icon} size={26} color="#d4d4d8" style={{ width: 36 }} />
                    <Text style={styles.homeSuggestionTxt}>{item.label}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>

            

            <View style={styles.homeFooter}>
              <View style={styles.chatTaskToggle}>
                <Pressable
                  onPress={() => { setHomeTab('chat'); setMode('chat'); }}
                  style={[styles.togglePill, homeTab === 'chat' && styles.togglePillActive]}
                >
                  <Text style={[styles.toggleTxt, homeTab === 'chat' && styles.toggleTxtActive]}>Chat</Text>
                </Pressable>
                <Pressable
                  onPress={() => { setHomeTab('task'); setMode(defaultTaskMode); }}
                  style={[styles.togglePill, homeTab === 'task' && styles.togglePillActive]}
                >
                  <Text style={[styles.toggleTxt, homeTab === 'task' && styles.toggleTxtActive]}>Task</Text>
                </Pressable>
              </View>
              {renderComposerPill(homeTab === 'task' ? 'Describe a task…' : "What's next?", true)}
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    );
  };

  const focusComposer = () => { if (inputRef.current) inputRef.current.focus(); };

  const tileSize = Math.max(82, Math.min(128, (winW - 72) * 0.37));
  const bigImgH = Math.max(195, Math.min(310, winW * 0.72));

  const artifactIconName = (fmt) => {
    switch (String(fmt || '').toLowerCase()) {
      case 'pdf': return 'document-outline';
      case 'xlsx': return 'grid-outline';
      case 'pptx': return 'easel-outline';
      case 'zip': return 'archive-outline';
      case 'svg': return 'shapes-outline';
      case 'html': return 'globe-outline';
      default: return 'document-text-outline';
    }
  };
  const downloadArtifactFile = async (art) => {
    if (!art || downloadingArtId) return;
    setDownloadingArtId(art.id);
    try {
      const localUri = await Ai.downloadArtifact(art.id, art.filename);
      let shared = false;
      try {
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(localUri, { mimeType: art.mime || undefined, dialogTitle: art.filename, UTI: art.mime || undefined });
          shared = true;
        }
      } catch (e) { /* fall through to RN Share */ }
      if (!shared) await Share.share({ url: localUri, message: art.filename });
    } catch (e) {
      Alert.alert('Download failed', e && e.message ? e.message : 'Please try again.');
    } finally {
      setDownloadingArtId(null);
    }
  };
  const loadTextPreview = async (art) => {
    setPreviewLoading(true);
    try {
      const localUri = await Ai.downloadArtifact(art.id, art.filename);
      const extracted = await Ai.extractFileContent({ uri: localUri, name: art.filename });
      setPreviewExtract(extracted);
    } catch (e) {
      Alert.alert('Preview unavailable', e && e.message ? e.message : 'Could not load a preview for this file.');
    }
    setPreviewLoading(false);
  };
  const openArtifactPreview = async (art) => {
    setPreviewArt(art);
    setPreviewExtract(null);
    setPreviewWebFailed(false);
    const fmt = String(art.format || '').toLowerCase();
    if (['pdf', 'html', 'svg'].includes(fmt)) {
      setPreviewLoading(false);
      return;
    }
    await loadTextPreview(art);
  };
  const ARTIFACT_NOTES = {
    document: 'Tip: ask me to change the wording, add a section, or export this as a PDF.',
    pdf: 'Tip: ask for a Word version too if you need to edit the text.',
    spreadsheet: 'Tip: ask me to add totals, a chart, or a monthly summary.',
    presentation: 'Tip: ask me to shorten it, add speaker notes, or export it as PDF.',
    zip: 'Tip: ask me to explain the project structure or add another file.',
    diagram: 'Tip: ask me to change a label, add a step, or put this into a Word report.',
    chart: 'Tip: ask me to switch chart type (bar/line/pie) or add the data table.',
    html: 'Tip: ask me to change colours, add a section, or make it mobile-friendly.',
  };
  const ARTIFACT_SUGGESTIONS = {
    document: [
      { label: 'Export as PDF', prompt: 'Export this as a PDF' },
      { label: 'Create presentation from this', prompt: 'Create a PowerPoint presentation from this document' },
      { label: 'Summarise this document', prompt: 'Summarise this document in a few bullet points' },
    ],
    pdf: [
      { label: 'Also make Word version', prompt: 'Also create a Word document version of this' },
      { label: 'Summarise this PDF', prompt: 'Summarise this PDF in a few bullet points' },
    ],
    spreadsheet: [
      { label: 'Create chart from this data', prompt: 'Create a chart from this spreadsheet data' },
      { label: 'Make presentation from this', prompt: 'Create a PowerPoint presentation from this spreadsheet' },
      { label: 'Add totals & summary', prompt: 'Create totals and a short summary analysis in this spreadsheet' },
    ],
    presentation: [
      { label: 'Export as PDF', prompt: 'Export this presentation as a PDF' },
      { label: 'Add speaker notes doc', prompt: 'Create a Word document with speaker notes for this presentation' },
    ],
    zip: [
      { label: 'Explain this project', prompt: 'Explain the structure and contents of this project ZIP' },
      { label: 'Create a user guide', prompt: 'Create a Word user guide for this project' },
    ],
    diagram: [
      { label: 'Put in Word report', prompt: 'Create a Word report that includes this diagram' },
      { label: 'Explain this diagram', prompt: 'Explain this diagram step by step' },
    ],
    chart: [
      { label: 'Switch to pie chart', prompt: 'Change this chart to a pie chart' },
      { label: 'Put chart in a report', prompt: 'Create a Word report including this chart and its insights' },
    ],
    html: [
      { label: 'Make it mobile-friendly', prompt: 'Make this website mobile-friendly and responsive' },
      { label: 'Export as PDF', prompt: 'Export this web page content as a PDF' },
    ],
  };

  const renderImageTool = (m) => {
    const first = m.images[0] || {};
    const toolName = m.prompt && /\b(edit|change|replace|remove|retouch|modify|update|swap|erase|fix|enhance|restyle|adjust|transform)\b/i.test(m.prompt) ? 'edit_image' : 'generate_image';
    return (
      <View style={styles.toolPanel}>
        <View style={styles.toolHead}>
          <Ionicons name="image-outline" size={16} color="#93c5fd" />
          <Text style={styles.toolName} numberOfLines={1}>
            {toolName} <Text style={styles.toolArg}>· {first.name || m.prompt || 'image'}</Text>
          </Text>
        </View>
        {m.images.length > 1 ? (
          <View style={styles.tilesRow}>
            {m.images.slice(0, 3).map((im, i) => {
              const isSaving = savingImageUri === im.uri;
              const isSaved = !!savedImageUris[im.uri];
              return (
                <Pressable key={i} onPress={() => setLightbox(im.uri)} style={[styles.tile, { width: tileSize, height: tileSize }, i === 1 && styles.tileMid, i === 2 && styles.tileLast]}>
                  <Image source={{ uri: im.uri }} style={styles.tileImg} contentFit="cover" />
                  <Pressable
                    onPress={() => saveImageToPhone(im.uri)}
                    hitSlop={8}
                    style={styles.imgDownloadBadgeSmall}
                    accessibilityLabel="Save image to phone"
                  >
                    {isSaving ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Ionicons name={isSaved ? 'checkmark' : 'download'} size={15} color={isSaved ? '#34d399' : '#ffffff'} />
                    )}
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Pressable onPress={() => setLightbox(m.images[0].uri)} style={{ position: 'relative' }}>
            <Image source={{ uri: m.images[0].uri }} style={[styles.bigImage, { height: bigImgH }]} contentFit="cover" />
            <Pressable
              onPress={() => saveImageToPhone(m.images[0].uri)}
              hitSlop={10}
              style={styles.imgDownloadBtn}
              accessibilityLabel="Download image to phone"
            >
              {savingImageUri === m.images[0].uri ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Ionicons name={savedImageUris[m.images[0].uri] ? 'checkmark' : 'download'} size={18} color={savedImageUris[m.images[0].uri] ? '#34d399' : '#ffffff'} />
              )}
              <Text style={styles.imgDownloadTxt}>{savedImageUris[m.images[0].uri] ? 'Saved' : 'Save'}</Text>
            </Pressable>
          </Pressable>
        )}
      </View>
    );
  };

  const beginEditMessage = (m) => {
    if (!m || m.role !== 'user' || busy) return;
    setEditingMsg(m);
    setInput(String(m.text || ''));
    setTimeout(() => { try { focusComposer(); } catch (e) {} }, 60);
  };

  const submitEditMessage = () => {
    const trimmed = String(editingText || '').trim();
    if (!editingMsg || !activeConv || !trimmed) {
      setEditingMsg(null);
      setEditingText('');
      return;
    }
    const idx = activeConv.messages.findIndex((x) => x.id === editingMsg.id);
    if (idx === -1) {
      setEditingMsg(null);
      setEditingText('');
      return;
    }
    const updatedUserMsg = { ...editingMsg, text: trimmed, ts: Date.now() };
    const before = activeConv.messages.slice(0, idx);
    const nextMessages = before.concat([updatedUserMsg]);
    patchConv(activeConv.id, (c) => ({ ...c, updatedAt: Date.now(), messages: nextMessages }));
    setEditingMsg(null);
    setEditingText('');
    runGeneration(trimmed, {
      skipUserBubble: true,
      userMsg: updatedUserMsg,
      convIdOverride: activeConv.id,
      baseMessages: before,
      modeOverride: updatedUserMsg.mode || mode,
    });
  };

  const renderMessage = (m) => {
    const isUser = m.role === 'user';
    if (isUser) {
      return (
        <View key={m.id} style={styles.userBubbleRow}>
          {m.voiceUri ? (
            <VoiceBubble uri={m.voiceUri} durationSec={m.voiceDuration} transcript={m.text} peaks={m.voicePeaks} light={isLightTheme} />
          ) : (
            <UserMessageBubble
              text={m.text}
              attachmentUri={m.attachmentUri}
              light={isLightTheme}
              onLongPress={() => { if (!busy) setMsgMenuTarget(m); }}
              renderImage={(uri) => <Image source={{ uri }} style={styles.userImage} contentFit="cover" />}
            />
          )}
        </View>
      );
    }

    return (
      <FadeInMessage key={m.id} style={styles.assistantBlock}>
        {m.kind === 'note' ? (
          <Text style={styles.noteTxt}>{m.text}</Text>
        ) : m.kind === 'error' ? (() => {
          const rawErr = String(m.text || '').replace(/^Error:\s*/i, '').trim();
          const isQuota = /402|quota|credits? (?:have )?expired|limit reached|allowance reached|budget limit|exhausted|upgrade/i.test(rawErr);
          const isConfig = /401|403|not configured|api key|backend\/\.env|sign in/i.test(rawErr);
          const isOffline = /502|503|504|timed out|timeout|unavailable|could not connect|network/i.test(rawErr);

          const cardTheme = isQuota
            ? { bg: '#1e1911', border: '#5c4218', accent: '#f59e0b', icon: 'flash-outline', title: 'Quota reached' }
            : isConfig
              ? { bg: '#151726', border: '#333b66', accent: '#818cf8', icon: 'key-outline', title: 'Connection needs setup' }
              : isOffline
                ? { bg: '#131922', border: '#27394d', accent: '#60a5fa', icon: 'cloud-offline-outline', title: 'Temporarily unavailable' }
                : { bg: '#1c1517', border: '#472a30', accent: '#f87171', icon: 'alert-circle-outline', title: 'Couldn’t finish that' };

          const friendlyBody = isQuota
            ? (rawErr || 'Your plan quota has been used up. Upgrade your plan or wait for your allowance to reset.')
            : isOffline
              ? 'The AI service is busy or unreachable right now. Wait a moment and try again.'
              : rawErr;

          const retryTarget = (() => {
            const idx = messages.findIndex((x) => x.id === m.id);
            for (let i = idx - 1; i >= 0; i--) {
              if (messages[i] && messages[i].role === 'user' && messages[i].text) return messages[i].text;
            }
            return '';
          })();

          return (
            isQuota ? (
              <PopCard style={{
                backgroundColor: '#1c1c1e',
                borderWidth: 0,
                borderRadius: 20,
                padding: 18,
                gap: 12,
                maxWidth: '96%',
              }}>
                <View style={{ gap: 3 }}>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: '#f4f4f5' }}>
                    Limit reached
                  </Text>
                  <Text style={{ fontSize: 13.5, lineHeight: 19, color: '#a1a1aa' }}>
                    {friendlyBody || 'Your current quota is used up. Continue now with Starter.'}
                  </Text>
                </View>

                <Pressable
                  onPress={() => openUpgradeSheet('starter')}
                  style={{
                    backgroundColor: '#f4f4f5',
                    paddingVertical: 13,
                    borderRadius: 999,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontSize: 14.5, fontWeight: '700', color: '#09090b' }}>
                    Upgrade for USD 4.99/month
                  </Text>
                </Pressable>

                <Text style={{ fontSize: 12, color: '#8e8e93', textAlign: 'center', marginTop: -2 }}>
                  Billed monthly
                </Text>
              </PopCard>
            ) : (
            <PopCard style={{
              backgroundColor: '#1a1a1d',
              borderWidth: 0,
              borderRadius: 20,
              padding: 16,
              gap: 12,
              maxWidth: '94%',
            }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <View style={{
                  width: 30,
                  height: 30,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginTop: 1,
                }}>
                  <Ionicons name={cardTheme.icon} size={17} color={cardTheme.accent} />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ fontSize: 15, fontWeight: '700', color: '#f4f4f5' }}>{cardTheme.title}</Text>
                  <Text style={{ fontSize: 13.5, lineHeight: 19, color: '#cbd5e1' }}>{friendlyBody}</Text>
                </View>
              </View>

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
                {!isQuota && retryTarget ? (
                  <Pressable
                    onPress={() => runGeneration(retryTarget)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      backgroundColor: '#f4f4f5',
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: 999,
                    }}
                  >
                    <Ionicons name="refresh" size={14} color="#0b0b0c" />
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#0b0b0c' }}>Try again</Text>
                  </Pressable>
                ) : null}

              </View>
            </PopCard>
            )
          );
        })() : (
          <>
            {!!m.artifacts && m.artifacts.length ? m.artifacts.map((art) => (
              <FadeInMessage key={art.id} style={{ gap: 10, marginBottom: 12, maxWidth: 460 }}>
                <View
                  style={{
                    backgroundColor: isLightTheme ? '#ffffff' : '#17171a',
                    borderRadius: 20,
                    padding: 16,
                    gap: 14,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <FileBadge format={art.format} size={50} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '700', color: uiTheme.text }}>{art.filename}</Text>
                      <Text style={{ fontSize: 12, color: uiTheme.sub, marginTop: 2 }}>
                        {`${fileBrandName(art.format)} · ${fmtBytes(art.size || 0)}${art.validation === 'passed' ? ' · Validated' : ''}`}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => openArtifactPreview(art)}
                      hitSlop={8}
                      accessibilityLabel="Preview file"
                      style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: isLightTheme ? '#eef2ff' : '#1d2b53', alignItems: 'center', justifyContent: 'center' }}
                    >
                      <Ionicons name="eye-outline" size={20} color="#60a5fa" />
                    </Pressable>
                  </View>
                  <Pressable
                    onPress={() => downloadArtifactFile(art)}
                    disabled={downloadingArtId === art.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      backgroundColor: downloadingArtId === art.id ? '#d4d4d8' : '#f4f4f5',
                      borderRadius: 999,
                      paddingVertical: 12,
                      opacity: downloadingArtId === art.id ? 0.75 : 1,
                    }}
                  >
                    {downloadingArtId === art.id ? (
                      <ActivityIndicator size="small" color="#0b0b0c" />
                    ) : (
                      <Ionicons name="download" size={18} color="#0b0b0c" />
                    )}
                    <Text style={{ fontSize: 14.5, fontWeight: '800', color: '#0b0b0c' }}>
                      {downloadingArtId === art.id ? 'Downloading…' : 'Download'}
                    </Text>
                  </Pressable>
                </View>
                {!!ARTIFACT_NOTES[art.type] && (
                  <Text style={{ fontSize: 12.5, lineHeight: 18, color: uiTheme.sub, paddingHorizontal: 2 }}>
                    {ARTIFACT_NOTES[art.type]}
                  </Text>
                )}
                {!!(ARTIFACT_SUGGESTIONS[art.type] || []).length && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {(ARTIFACT_SUGGESTIONS[art.type] || []).map((sg) => (
                      <Pressable
                        key={sg.label}
                        disabled={busy}
                        onPress={() => send(sg.prompt, { modeOverride: 'chat' })}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          backgroundColor: isLightTheme ? '#e8f0ff' : 'rgba(59,130,246,0.16)',
                          borderRadius: 999,
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          opacity: busy ? 0.5 : 1,
                        }}
                      >
                        <Text style={{ fontSize: 13, fontWeight: '700', color: '#60a5fa' }}>{sg.label}</Text>
                        <Ionicons name="open-outline" size={14} color="#60a5fa" />
                      </Pressable>
                    ))}
                  </View>
                )}
              </FadeInMessage>
            )) : null}
            {!!m.images && m.images.length > 0 && renderImageTool(m)}
            {(m.text || m.streaming) && (
              <StreamRichMessage
                text={m.text}
                streaming={!!m.streaming}
                light={isLightTheme}
                onEditCode={(code) => { setInput(code); focusComposer(); }}
                onPreviewHtml={(html, title) => setHtmlPreview({ html, title })}
                onSuggestion={(suggestion) => { if (!busy) send(suggestion, { modeOverride: 'chat' }); else { setInput(suggestion); focusComposer(); } }}
              />
            )}
            {!!m.sources && m.sources.length ? (
              <View style={{ marginTop: 12 }}>
                <Text style={{ fontSize: 11.5, fontWeight: '700', letterSpacing: 0.9, color: uiTheme.sub, marginBottom: 8 }}>SOURCES</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 4 }}>
                  {m.sources.map((s, si) => {
                    let host = '';
                    try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch (e) {}
                    return (
                      <Pressable
                        key={`${s.url}-${si}`}
                        onPress={() => { try { Linking.openURL(s.url); } catch (e) {} }}
                        style={{
                          width: 200,
                          backgroundColor: isLightTheme ? '#ffffff' : '#17171a',
                          borderRadius: 16,
                          padding: 12,
                          gap: 8,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                          {host ? (
                            <Image
                              source={{ uri: `https://icons.duckduckgo.com/ip3/${host}.ico` }}
                              style={{ width: 18, height: 18, borderRadius: 4 }}
                              contentFit="contain"
                            />
                          ) : null}
                          <Text numberOfLines={1} style={{ flex: 1, fontSize: 12, fontWeight: '700', color: '#60a5fa' }}>{host || 'Source'}</Text>
                          {!!s.trusted && <Ionicons name="shield-checkmark-outline" size={14} color="#4ade80" />}
                          <Ionicons name="open-outline" size={13} color="#60a5fa" />
                        </View>
                        <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 18, color: uiTheme.text }}>{s.title || s.url}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
            {m.kind === 'chat' && !!m.text && !m.streaming && (
              <>
                <MessageActions
                  text={m.text}
                  onEdit={() => { setInput(m.text); focusComposer(); }}
                  onRegenerate={regenerateLast}
                  speechRate={speechRate}
                  onFeedback={(rating) => { if (Ai.getToken()) Ai.apiFeedbackSubmit({ kind: 'rating', rating, conversationId: activeId, messageId: m.id }).catch(() => {}); }}
                  onTeach={() => openTeachModal('teach', activeId, m.id)}
                  onCorrect={() => openTeachModal('correct', activeId, m.id)}
                />
                <Text style={styles.aiCaption}>SixMinds is AI and can make mistakes.</Text>
              </>
            )}
            {m.kind === 'image' && m.images && m.images.length === 1 && (
              <Pressable onPress={() => moreVariations(m)} style={styles.variationsBtn} disabled={busy}>
                <Ionicons name="images-outline" size={16} color="#f4f4f5" />
                <Text style={styles.variationsTxt}>Generate 2 more variations</Text>
              </Pressable>
            )}
          </>
        )}
      </FadeInMessage>
    );
  };

  const renderChat = () => (
    <SafeAreaView {...edgeSwipePan.panHandlers} style={[styles.screen, { backgroundColor: uiTheme.bg }]} edges={['left', 'right', 'bottom']}>
      <ChatDoodleBackground light={isLightTheme} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView
          ref={chatScrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.chatContent, { paddingTop: insets.top + 68, paddingBottom: 24 }]}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => { if (chatScrollRef.current) chatScrollRef.current.scrollToEnd({ animated: false }); }}
        >
          <View style={styles.chatColumn}>
            {messages.length > 0 ? messages.map(renderMessage) : null}

            {busy && !messages.some((mm) => mm && mm.streaming && String(mm.text || '').trim()) ? (
              mode === 'think' ? (
                <View style={styles.assistantBlock}>
                  <ThinkingTimeline label={busyLabel} light={isLightTheme} />
                </View>
              ) : (
                <View style={[styles.assistantBlock, { alignItems: 'flex-start', gap: 8 }]}>
                  <WorkingLoader light={isLightTheme} size={30} />
                  <View style={{ gap: 5, marginTop: 2 }}>
                    {activeBusySteps.map((step, si) => {
                      const isCurrent = si === activeBusySteps.length - 1;
                      return (
                        <FadeInMessage key={`${si}-${step}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                          {isCurrent ? (
                            <View style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: '#60a5fa', marginLeft: 3, marginRight: 2 }} />
                          ) : (
                            <Ionicons name="checkmark-circle" size={13} color="#4ade80" />
                          )}
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: isCurrent ? '600' : '400',
                              color: isCurrent ? uiTheme.text : uiTheme.sub,
                              opacity: isCurrent ? 1 : 0.78,
                            }}
                            numberOfLines={1}
                          >
                            {step}
                          </Text>
                        </FadeInMessage>
                      );
                    })}
                  </View>
                </View>
              )
            ) : null}
          </View>
        </ScrollView>

        

        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingTop: insets.top }} pointerEvents="box-none">
          <LinearGradient
            colors={isLightTheme
              ? ['rgba(255,255,255,0.72)', 'rgba(255,255,255,0.34)', 'rgba(255,255,255,0)']
              : ['rgba(0,0,0,0.58)', 'rgba(0,0,0,0.24)', 'rgba(0,0,0,0)']}
            locations={[0, 0.55, 1]}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
          {chatTopBar}
        </View>

        <View style={styles.chatComposerWrap}>
          <View style={styles.chatColumn}>
            {editingMsg ? (
              <View style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
                paddingHorizontal: 14,
                paddingVertical: 8,
                borderRadius: 14,
                backgroundColor: uiTheme.card,
              }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="pencil-outline" size={14} color={uiTheme.sub} />
                  <Text style={{ fontSize: 12.5, fontWeight: '600', color: uiTheme.text }}>
                    Editing message — sending will restart from here
                  </Text>
                </View>
                <Pressable
                  onPress={() => { setEditingMsg(null); setInput(''); }}
                  hitSlop={10}
                  accessibilityLabel="Cancel edit"
                >
                  <Ionicons name="close" size={16} color={uiTheme.sub} />
                </Pressable>
              </View>
            ) : null}
            {renderComposerPill(editingMsg ? 'Edit your message…' : attachment ? 'What should I do with this image?' : mode === 'image' ? 'What image should I create or edit?' : mode === 'summarise' ? 'Paste text to summarise…' : "What's next?", false)}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );

  const renderVoice = () => (
    <View style={styles.homeRoot}>
      <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.refTopBar}>
          <Pressable onPress={() => { stopListening(); setView('home'); }} style={styles.circleBtn} accessibilityLabel="Close voice">
            <Ionicons name="close" size={22} color="#f4f4f5" />
          </Pressable>
          <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 17 }]}>Speaking to SixMinds</Text>
          <Pressable onPress={() => { stopListening(); setView('chat'); }} style={styles.circleBtn} accessibilityLabel="Open chat">
            <Ionicons name="chatbubble-ellipses-outline" size={20} color="#f4f4f5" />
          </Pressable>
        </View>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.voiceContent} keyboardShouldPersistTaps="handled">
          <Text style={[styles.voiceSub, { color: listening ? '#60a5fa' : '#a1a1aa' }]}>
            {listening ? 'Listening… speak now' : 'Tap the orb or mic to start speaking'}
          </Text>
          <Pressable onPress={toggleListening} style={{ alignSelf: 'center', marginTop: 28 }}>
            <Orb active={listening} size={Math.min(230, winW * 0.62, winH * 0.3)} />
          </Pressable>

          <View style={styles.voiceTranscriptCard}>
            <TextInput
              value={transcript}
              onChangeText={setTranscript}
              placeholder="Your spoken or typed message will appear here…"
              placeholderTextColor="#71717a"
              multiline
              style={[styles.transcript, { minHeight: winH < 700 ? 72 : 104 }]}
            />
          </View>
          {!!voiceHint && <Text style={styles.voiceHint}>{voiceHint}</Text>}
          {srAvailable === false && !voiceHint && (
            <Text style={styles.voiceHint}>Tip: use your keyboard mic or type directly in the box above.</Text>
          )}

          {transcript.trim() ? (
            <Pressable onPress={sendTranscript} style={styles.voiceSendBtn}>
              <Ionicons name="arrow-up" size={18} color="#ffffff" />
              <Text style={styles.voiceSendTxt}>Send to SixMinds</Text>
            </Pressable>
          ) : null}
        </ScrollView>

        <View style={styles.voiceBottom}>
          <Pressable onPress={async () => { await pickAttachment(); stopListening(); setView('chat'); }} style={styles.circleBtn} accessibilityLabel="Attach photo">
            <Ionicons name="image-outline" size={21} color="#f4f4f5" />
          </Pressable>
          <Pressable onPress={toggleListening} style={[styles.micRing, listening && { borderColor: '#60a5fa' }]} accessibilityLabel={listening ? 'Stop listening' : 'Start listening'}>
            <View style={[styles.micCenter, listening && { backgroundColor: '#ef4444' }]}>
              <Ionicons name={listening ? 'stop' : 'mic'} size={28} color="#ffffff" />
            </View>
          </Pressable>
          <Pressable onPress={() => { stopListening(); if (transcript.trim()) sendTranscript(); else setView('home'); }} style={styles.circleBtn} accessibilityLabel="Done">
            <Ionicons name={transcript.trim() ? 'checkmark' : 'close'} size={22} color="#f4f4f5" />
          </Pressable>
        </View>
        <Text style={styles.voiceFoot}>{transcript.trim() ? 'Tap Send to ask SixMinds' : 'Voice rate: ' + speechRate.toFixed(2) + 'x · Auto-read ' + (autoSpeakReplies ? 'On' : 'Off')}</Text>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );

  const renderLibrary = () => {
    const docConvs = conversations.filter((c) =>
      (c.messages || []).some((m) => m.role === 'assistant' && /```|#{1,3}\s+/.test(String(m.text || '')))
    );
    const allMedia = [];
    for (const c of conversations) {
      for (const m of (c.messages || [])) {
        if (m.attachmentUri) allMedia.push({ uri: m.attachmentUri, id: m.id + '-att', convId: c.id });
        if (Array.isArray(m.images)) {
          m.images.forEach((im, idx) => {
            if (im?.uri) allMedia.push({ uri: im.uri, id: `${m.id}-img-${idx}`, convId: c.id });
          });
        }
      }
    }
    const cellSize = (winW - 4) / 3;
    const fmtDate = (ts) => {
      if (!ts) return 'Recent';
      try { return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' }); }
      catch { return 'Recent'; }
    };

    return (
      <SafeAreaView style={styles.screen} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <View style={styles.refTopBar}>
          <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
            <Ionicons name="reorder-two-outline" size={28} color="#f4f4f5" />
          </Pressable>
          <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 19 }]}>Library</Text>
          <Pressable onPress={newChat} style={styles.circleBtn} accessibilityLabel="New chat">
            <Ionicons name="chatbubble-ellipses-outline" size={24} color="#f4f4f5" />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
          <View style={styles.libSectionHead}>
            <Text style={styles.libSectionTitle}>Documents{docConvs.length ? ` (${docConvs.length})` : ''}</Text>
            <Pressable onPress={() => setLibDocsOpen((v) => !v)} style={styles.libChevronBtn} accessibilityLabel={libDocsOpen ? 'Collapse documents' : 'Expand documents'}>
              <Ionicons name={libDocsOpen ? 'chevron-down' : 'chevron-forward'} size={18} color="#e4e4e7" />
            </Pressable>
          </View>

          <View style={{ paddingHorizontal: 18, gap: 12 }}>
            {!libDocsOpen ? (
              <Pressable onPress={() => { if (docConvs.length) setLibDocsOpen(true); }} style={styles.libDocCard}>
                <Ionicons name="code-slash" size={20} color="#93c5fd" style={{ marginTop: 2 }} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.libDocTitle}>Your generated code & docs</Text>
                  <Text style={styles.libDocDate}>{docConvs.length ? `${docConvs.length} saved — tap to view` : 'No documents yet — code & docs from your chats will appear here'}</Text>
                </View>
              </Pressable>
            ) : docConvs.length === 0 ? (
              <View style={styles.libDocCard}>
                <Ionicons name="code-slash" size={20} color="#93c5fd" style={{ marginTop: 2 }} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.libDocTitle}>Your generated code & docs</Text>
                  <Text style={styles.libDocDate}>No documents yet — code & docs from your chats will appear here</Text>
                </View>
              </View>
            ) : (
              docConvs.map((c) => (
                <Pressable key={c.id} onPress={() => openConv(c.id)} style={styles.libDocCard}>
                  <Ionicons name="code-slash" size={20} color="#e4e4e7" style={{ marginTop: 2 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.libDocTitle} numberOfLines={1}>{c.title || 'Untitled document'}</Text>
                    <Text style={styles.libDocDate}>{fmtDate(c.updatedAt || c.createdAt)}</Text>
                  </View>
                </Pressable>
              ))
            )}
          </View>

          <View style={[styles.libSectionHead, { marginTop: 28 }]}>
            <Text style={styles.libSectionTitle}>Styles</Text>
          </View>
          <View style={{ paddingHorizontal: 18 }}>
            <Pressable
              onPress={() => send('Help me create a reusable visual style guide and brand palette for my next project.', { modeOverride: 'ideas' })}
              style={styles.libStyleCard}
            >
              <LinearGradient
                colors={['#12151f', '#1c2338', '#11141c']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
              <Ionicons name="code-working-outline" size={26} color="#9ca3af" />
              <Text style={styles.libStyleTxt}>Create a reusable style for your next project</Text>
            </Pressable>
          </View>

          <View style={[styles.libSectionHead, { marginTop: 28 }]}>
            <Text style={styles.libSectionTitle}>Media</Text>
            <Text style={{ fontSize: 13, color: '#71717a', fontWeight: '600' }}>{allMedia.length > 0 ? `${allMedia.length} items` : ''}</Text>
          </View>

          {allMedia.length === 0 ? (
            <Pressable
              onPress={() => { setMode('image'); setView('chat'); }}
              style={[styles.libDocCard, { marginHorizontal: 18 }]}
            >
              <Ionicons name="images-outline" size={22} color="#93c5fd" />
              <View style={{ flex: 1 }}>
                <Text style={styles.libDocTitle}>No media yet</Text>
                <Text style={styles.libDocDate}>Generated and attached images appear here</Text>
              </View>
            </Pressable>
          ) : (
            <View style={styles.libMediaGrid}>
              {allMedia.map((item) => (
                <Pressable key={item.id} onPress={() => setLightbox(item.uri)} style={{ width: cellSize, height: cellSize }}>
                  <Image source={{ uri: item.uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  };

  const renderScheduled = () => {
    const addTask = async () => {
      const title = newSchedTitle.trim();
      if (!title) return;
      const localId = uid();
      const item = { id: localId, title, prompt: title, schedule_label: 'Daily · 09:00' };
      setScheduledTasks((prev) => [item, ...prev]);
      setNewSchedTitle('');
      if (Ai.getToken()) {
        try {
          const r = await fetch(`${Ai.getBaseUrl()}/api/scheduled`, {
            method: 'POST',
            headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, prompt: title, scheduleLabel: 'Daily · 09:00' }),
          });
          const d = await r.json().catch(() => ({}));
          if (d.task?.id) setScheduledTasks((prev) => prev.map((t) => (t.id === localId ? d.task : t)));
        } catch (_) {}
      }
    };
    const removeTask = async (id) => {
      setScheduledTasks((prev) => prev.filter((t) => t.id !== id));
      if (Ai.getToken()) {
        fetch(`${Ai.getBaseUrl()}/api/scheduled/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: { 'X-Auth-Token': Ai.getToken() },
        }).catch(() => {});
      }
    };
    return (
      <SafeAreaView style={styles.screen} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <View style={styles.refTopBar}>
          <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
            <Ionicons name="reorder-two-outline" size={28} color="#f4f4f5" />
          </Pressable>
          <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 19 }]}>Scheduled</Text>
          <Pressable onPress={newChat} style={styles.circleBtn} accessibilityLabel="New chat">
            <Ionicons name="chatbubble-ellipses-outline" size={24} color="#f4f4f5" />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 32, gap: 12 }} keyboardShouldPersistTaps="handled">
          <View style={styles.settingsCard}>
            <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Add scheduled prompt</Text>
            <TextInput
              value={newSchedTitle}
              onChangeText={setNewSchedTitle}
              placeholder="e.g. Daily market & business ideas summary"
              placeholderTextColor="#71717a"
              style={[styles.authField, { marginTop: 8 }]}
              onSubmitEditing={addTask}
            />
            <Pressable style={[styles.primaryBtn, { marginTop: 12, paddingVertical: 14 }]} onPress={addTask}>
              <Text style={styles.primaryBtnTxt}>Add scheduled task</Text>
            </Pressable>
          </View>
          {scheduledTasks.map((t) => (
            <View key={t.id} style={styles.libDocCard}>
              <Ionicons name="time-outline" size={22} color="#60a5fa" style={{ marginTop: 2 }} />
              <Pressable style={{ flex: 1 }} onPress={() => send(t.prompt || t.title, { modeOverride: 'chat' })}>
                <Text style={styles.libDocTitle}>{t.title}</Text>
                <Text style={styles.libDocDate}>{`${t.schedule_label || 'Daily · 09:00'} · Tap to run now`}</Text>
              </Pressable>
              <Pressable onPress={() => removeTask(t.id)} hitSlop={10}>
                <Ionicons name="trash-outline" size={19} color="#71717a" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>
    );
  };


  const renderBusiness = () => {
    const bizCards = [
      {
        id: 'brand-styles',
        title: 'Create image styles for your brand',
        prompt: 'Help me set up a cohesive visual brand style guide (color palette, typography feel, photo direction, and graphic motifs) for my business. Ask me 2 quick questions first if needed.',
        kind: 'swatches',
      },
      {
        id: 'finance-insights',
        title: 'Get insights about your finances',
        prompt: 'Help me analyze my business finances, pricing margins, monthly cash flow, and top ways to improve profit. Ask me for my rough numbers first.',
        kind: 'finance',
      },
      {
        id: 'launch-campaigns',
        title: 'Plan campaigns that convert',
        prompt: 'Build a practical 2-week launch and social marketing campaign for my business, with content ideas, captions, and calls to action.',
        kind: 'campaign',
      },
    ];

    const bizChips = [
      { id: 'brand', label: 'Build my brand' },
      { id: 'finances', label: 'Analyze my finances' },
      { id: 'market', label: 'Understand my market' },
    ];

    const bizPromptsByChip = {
      brand: [
        { label: 'Help me set up my brand styles', prompt: 'Help me set up my brand styles including colors, tone of voice, and visual direction for my business.' },
        { label: 'Create professional photos of what I sell', prompt: 'Create a high-resolution studio product photo of what I sell. Ask me what product I want to photograph and the mood first.' },
        { label: 'Help me design a new logo', prompt: 'Help me design a clean, memorable logo PNG for my business. Ask me for my business name, industry, and preferred colors.' },
      ],
      finances: [
        { label: 'Break down my monthly cash flow', prompt: 'Help me break down my monthly business revenue, expenses, and cash flow into clear action items.' },
        { label: 'Check if my pricing is profitable', prompt: 'Help me review my product or service pricing, calculate margins, and suggest better pricing tiers.' },
        { label: 'Build a simple 90-day budget plan', prompt: 'Build a practical 90-day budget and savings plan for my small business.' },
      ],
      market: [
        { label: 'Analyze my local competitors', prompt: 'Help me map out my main competitors, what they charge, and how my business can stand out.' },
        { label: 'Identify my ideal customer profile', prompt: 'Help me define my ideal customer persona, their biggest pain points, and where to reach them.' },
        { label: 'Spot new growth opportunities', prompt: 'Suggest 5 realistic growth and revenue opportunities for my business over the next 3 months.' },
      ],
    };

    const activePrompts = bizPromptsByChip[bizChip] || bizPromptsByChip.brand;
    const chipBg = isLightTheme ? '#ffffff' : 'rgba(255,255,255,0.08)';
    const chipActiveBg = isLightTheme ? '#111827' : '#f4f4f5';
    const chipActiveTxt = isLightTheme ? '#ffffff' : '#0b0b0d';
    const rowBg = isLightTheme ? 'rgba(255,255,255,0.92)' : uiTheme.card;
    const bizGradient = isLightTheme
      ? ['#f8fafc', '#f1f5f9', '#e8f1ff', '#dbeafe', '#cfe4ff']
      : themePref === 'Pure Black'
        ? ['#000000', '#000000', '#040406', '#0a0a0e', '#0f172a']
        : ['#000000', '#020617', '#081230', '#0f1f4f', '#172d6e'];

    return (
      <View style={[styles.homeRoot, { backgroundColor: uiTheme.bg }]}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <LinearGradient
          colors={bizGradient}
          locations={[0, 0.45, 0.72, 0.88, 1]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
          <View style={styles.refTopBar}>
            <Pressable
              onPress={() => setDrawerOpen(true)}
              hitSlop={14}
              style={[styles.circleBtn, isLightTheme && { backgroundColor: 'rgba(255,255,255,0.9)' }]}
              accessibilityLabel="Open menu"
            >
              <Ionicons name="reorder-two-outline" size={28} color={uiTheme.icon} />
            </Pressable>
            <View style={styles.brandPicker}>
              <Text style={[styles.brandTitle, { color: uiTheme.text }]}>SixMinds</Text>
            </View>
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={newChat}
              style={[styles.circleBtn, isLightTheme && { backgroundColor: 'rgba(255,255,255,0.9)' }]}
              accessibilityLabel="New chat"
            >
              <Ionicons name="create-outline" size={22} color={uiTheme.icon} />
            </Pressable>
          </View>

          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
            <ScrollView
              contentContainerStyle={{ paddingBottom: 24, paddingTop: 10 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <PopCard>
                <View style={{ alignItems: 'center', paddingHorizontal: 28, marginTop: 6, marginBottom: 22 }}>
                  <View style={{ marginBottom: 10 }}>
                    <Ionicons name="construct-outline" size={26} color={uiTheme.text} />
                  </View>
                  <Text
                    style={{
                      fontSize: 28,
                      lineHeight: 34,
                      fontWeight: '700',
                      color: uiTheme.text,
                      textAlign: 'center',
                      letterSpacing: -0.4,
                    }}
                  >
                    Your brand, your tools,{'\n'}all in one place
                  </Text>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 18, gap: 14, paddingBottom: 8 }}
                >
                  {bizCards.map((card) => (
                    <Pressable
                      key={card.id}
                      onPress={() => send(card.prompt, { modeOverride: 'ideas' })}
                      style={{ width: 256 }}
                    >
                      <View
                        style={{
                          width: 256,
                          height: 152,
                          borderRadius: 24,
                          overflow: 'hidden',
                          backgroundColor: card.kind === 'swatches' ? '#ece8e1' : card.kind === 'finance' ? '#0f5c41' : '#2e1065',
                        }}
                      >
                        {card.kind === 'swatches' && (
                          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                            <LinearGradient colors={['#f3efe8', '#e5dfd5']} style={StyleSheet.absoluteFill} />
                            {['-48deg', '-30deg', '-12deg', '6deg', '24deg'].map((deg, idx) => (
                              <View
                                key={deg}
                                style={{
                                  position: 'absolute',
                                  width: 44,
                                  height: 98,
                                  borderRadius: 8,
                                  backgroundColor: ['#c2410c', '#ea580c', '#f97316', '#fb923c', '#fdba74'][idx],
                                  transform: [{ rotate: deg }, { translateY: -8 }],
                                  borderBottomWidth: 20,
                                  borderBottomColor: '#ffffff',
                                }}
                              />
                            ))}
                            <View
                              style={{
                                position: 'absolute',
                                left: 54,
                                bottom: 16,
                                width: 42,
                                height: 42,
                                borderRadius: 10,
                                backgroundColor: '#c09c7c',
                                alignItems: 'center',
                                justifyContent: 'center',
                                transform: [{ rotate: '-10deg' }],
                              }}
                            >
                              <Text style={{ fontSize: 24, fontWeight: '800', color: '#5c3d28' }}>A</Text>
                            </View>
                            <View
                              style={{
                                position: 'absolute',
                                right: 42,
                                bottom: 20,
                                width: 40,
                                height: 40,
                                borderRadius: 10,
                                backgroundColor: '#b08968',
                                alignItems: 'center',
                                justifyContent: 'center',
                                transform: [{ rotate: '12deg' }],
                              }}
                            >
                              <Text style={{ fontSize: 22, fontWeight: '800', color: '#4e3322' }}>a</Text>
                            </View>
                          </View>
                        )}
                        {card.kind === 'finance' && (
                          <View style={{ flex: 1 }}>
                            <LinearGradient colors={['#064e3b', '#047857', '#0f766e']} style={StyleSheet.absoluteFill} />
                            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10, position: 'absolute', left: 32, bottom: 22 }}>
                              {[36, 56, 78, 102].map((h, i) => (
                                <View
                                  key={h}
                                  style={{
                                    width: 24,
                                    height: h,
                                    borderRadius: 6,
                                    backgroundColor: i % 2 === 0 ? '#1d4ed8' : '#3b82f6',
                                  }}
                                />
                              ))}
                            </View>
                            <View style={{ position: 'absolute', right: 34, bottom: 22, gap: 3 }}>
                              {[0, 1, 2, 3, 4].map((c) => (
                                <View
                                  key={c}
                                  style={{
                                    width: 44,
                                    height: 11,
                                    borderRadius: 6,
                                    backgroundColor: c % 2 === 0 ? '#fde047' : '#eab308',
                                  }}
                                />
                              ))}
                            </View>
                            <Ionicons
                              name="trending-up-outline"
                              size={36}
                              color="rgba(255,255,255,0.88)"
                              style={{ position: 'absolute', right: 26, top: 22 }}
                            />
                          </View>
                        )}
                        {card.kind === 'campaign' && (
                          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                            <LinearGradient colors={['#312e81', '#4c1d95', '#7e22ce']} style={StyleSheet.absoluteFill} />
                            <View
                              style={{
                                width: 84,
                                height: 84,
                                borderRadius: 24,
                                backgroundColor: 'rgba(255,255,255,0.16)',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Ionicons name="megaphone-outline" size={42} color="#ffffff" />
                            </View>
                          </View>
                        )}
                      </View>
                      <Text
                        numberOfLines={2}
                        style={{
                          marginTop: 10,
                          fontSize: 15.5,
                          fontWeight: '600',
                          color: uiTheme.text,
                          paddingHorizontal: 2,
                        }}
                      >
                        {card.title}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <Text
                  style={{
                    fontSize: 15,
                    fontWeight: '600',
                    color: uiTheme.sub,
                    paddingHorizontal: 20,
                    marginTop: 22,
                    marginBottom: 12,
                  }}
                >
                  Put SixMinds to work
                </Text>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 18, gap: 10, paddingBottom: 16 }}
                >
                  {bizChips.map((chip) => {
                    const active = bizChip === chip.id;
                    return (
                      <Pressable
                        key={chip.id}
                        onPress={() => setBizChip(chip.id)}
                        style={{
                          paddingHorizontal: 18,
                          paddingVertical: 11,
                          borderRadius: 999,
                          backgroundColor: active ? chipActiveBg : chipBg,
                        }}
                      >
                        <Text style={{ fontSize: 14.5, fontWeight: '600', color: active ? chipActiveTxt : uiTheme.text }}>
                          {chip.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <View style={{ paddingHorizontal: 18, gap: 12 }}>
                  {activePrompts.map((item) => (
                    <Pressable
                      key={item.label}
                      onPress={() => send(item.prompt, { modeOverride: 'ideas' })}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        backgroundColor: rowBg,
                        borderRadius: 24,
                        paddingHorizontal: 20,
                        paddingVertical: 19,
                        gap: 12,
                      }}
                    >
                      <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: uiTheme.text }}>
                        {item.label}
                      </Text>
                      <Ionicons name="return-down-back-outline" size={21} color={uiTheme.text} />
                    </Pressable>
                  ))}
                </View>
              </PopCard>
            </ScrollView>

            <View style={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: 10 }}>
              {renderComposerPill('Ask SixMinds', true)}
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    );
  };


  const renderEdu = () => {
    const countries = (eduCurricula && eduCurricula.countries && eduCurricula.countries.map((c) => c.name)) || ['Zimbabwe', 'South Africa', 'Kenya', 'Zambia', 'Botswana', 'Ghana', 'Nigeria', 'Uganda', 'Tanzania', 'Malawi'];
    const levels = (eduCurricula && eduCurricula.levels) || ['ECD', 'Primary', 'Secondary'];
    const gradesByLevel = (eduCurricula && eduCurricula.gradesByLevel) || {
      ECD: ['ECD A', 'ECD B'],
      Primary: ['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7'],
      Secondary: ['Form 1', 'Form 2', 'Form 3', 'Form 4', 'Form 5', 'Form 6'],
    };
    const grades = gradesByLevel[eduSel.level] || gradesByLevel.Primary;
    const subjects = (eduCurricula && eduCurricula.subjects) || ['Mathematics', 'English Language', 'Science', 'Social Studies', 'Agriculture', 'ICT'];
    const chipRow = (label, options, value, setter) => (
      <View style={{ marginBottom: 14 }}>
        <Text style={styles.eduLabel}>{label}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {options.map((o) => {
            const active = String(value) === String(o);
            return (
              <Pressable
                key={String(o)}
                onPress={() => setter(o)}
                style={[styles.eduChip, active && styles.eduChipActive]}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: active ? '#ffffff' : uiTheme.text }}>{o}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
    const tiles = [
      { icon: 'calendar-outline', color: '#60a5fa', title: 'Scheme Book', sub: 'Termly scheme of work', prompt: `Create a scheme of work for ${eduSel.grade} ${eduSel.subject} Term ${eduSel.term} in ${eduSel.country} covering ${eduSel.weeks} weeks` },
      { icon: 'document-text-outline', color: '#4ade80', title: 'Lesson Plan', sub: 'Daily lesson plan', prompt: `Create a 40-minute lesson plan for ${eduSel.grade} ${eduSel.subject} in ${eduSel.country} following the curriculum` },
      { icon: 'clipboard-outline', color: '#f87171', title: 'Examination', sub: 'Paper + marking guide', prompt: `Create a practice examination for ${eduSel.grade} ${eduSel.subject} in ${eduSel.country} totalling 50 marks with a marking guide` },
      { icon: 'refresh-outline', color: '#fbbf24', title: 'Revision Pack', sub: 'Notes + questions + answers', prompt: `Create a revision pack for ${eduSel.grade} ${eduSel.subject} Term ${eduSel.term} in ${eduSel.country}` },
      { icon: 'book-outline', color: '#a78bfa', title: 'Textbook', sub: 'Chapters + exercises', prompt: `Create a ${eduSel.grade} ${eduSel.subject} textbook for Term ${eduSel.term} in ${eduSel.country}` },
      { icon: 'create-outline', color: '#38bdf8', title: 'Worksheet', sub: 'Classwork activities', prompt: `Create a worksheet for ${eduSel.grade} ${eduSel.subject} in ${eduSel.country} on the current topic` },
    ];
    const topicsOnFile = (eduCurricula && eduCurricula.topics) || [];
    return (
      <View style={[styles.homeRoot, { backgroundColor: uiTheme.bg }]}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
          <View style={styles.refTopBar}>
            <Pressable onPress={() => setView(activeConv ? 'chat' : 'home')} hitSlop={12} style={styles.circleBtn} accessibilityLabel="Back">
              <Ionicons name="chevron-back" size={24} color={uiTheme.icon} />
            </Pressable>
            <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 19, color: uiTheme.text }]}>LIX Edu</Text>
            <View style={{ width: 42 }} />
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 8, paddingBottom: 36 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Text style={{ fontSize: 22, fontWeight: '800', color: uiTheme.text, letterSpacing: -0.4 }}>Teacher Studio</Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: uiTheme.sub, marginTop: 6, marginBottom: 14 }}>
              Plan. Teach. Assess. Inspire. — curriculum-aware schemes, lesson plans, examinations and revision materials for African classrooms.
            </Text>
            <View style={{ backgroundColor: isLightTheme ? '#fff7e6' : 'rgba(245,158,11,0.12)', borderRadius: 16, padding: 14, marginBottom: 16 }}>
              <Text style={{ fontSize: 13, lineHeight: 19, color: isLightTheme ? '#92400e' : '#fbbf24' }}>
                Curriculum alignment is provisional until official syllabuses are verified on file. Always review generated resources before classroom use.
              </Text>
            </View>

            <View style={{ backgroundColor: uiTheme.card, borderRadius: 22, padding: 18, marginBottom: 16 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: uiTheme.text, marginBottom: 12 }}>Curriculum selector</Text>
              {chipRow('Country', countries, eduSel.country, (v) => setEduSel((s) => ({ ...s, country: v })))}
              {chipRow('Education level', levels, eduSel.level, (v) => setEduSel((s) => ({ ...s, level: v, grade: (gradesByLevel[v] || [])[0] || s.grade })))}
              {chipRow('Grade / Form', grades, eduSel.grade, (v) => setEduSel((s) => ({ ...s, grade: v })))}
              {chipRow('Subject', subjects, eduSel.subject, (v) => setEduSel((s) => ({ ...s, subject: v })))}
              {chipRow('Term', ['1', '2', '3'], eduSel.term, (v) => setEduSel((s) => ({ ...s, term: v })))}
              {chipRow('Teaching weeks', ['10', '12', '13'], eduSel.weeks, (v) => setEduSel((s) => ({ ...s, weeks: v })))}
              {!!topicsOnFile.length && (
                <View style={{ marginTop: 2 }}>
                  <Text style={styles.eduLabel}>Topics on file</Text>
                  {topicsOnFile.slice(0, 6).map((tp) => (
                    <Text key={tp.id} style={{ fontSize: 13, lineHeight: 19, color: uiTheme.sub }}>• {tp.topic}{tp.subtopic ? ` — ${tp.subtopic}` : ''}</Text>
                  ))}
                </View>
              )}
            </View>

            <Text style={[styles.eduLabel, { marginBottom: 10 }]}>Generate a resource</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {tiles.map((tile) => (
                <Pressable
                  key={tile.title}
                  onPress={() => send(tile.prompt, { modeOverride: 'chat' })}
                  style={[styles.eduTile, { backgroundColor: uiTheme.card }]}
                >
                  <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: isLightTheme ? '#e8f0ff' : '#1d2b53', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name={tile.icon} size={22} color={tile.color} />
                  </View>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: uiTheme.text, marginTop: 10 }}>{tile.title}</Text>
                  <Text style={{ fontSize: 12.5, color: uiTheme.sub, marginTop: 3 }}>{tile.sub}</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              onPress={() => setView('library')}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: isLightTheme ? '#111827' : '#f4f4f5', borderRadius: 999, paddingVertical: 14, marginTop: 20 }}
            >
              <Ionicons name="folder-open-outline" size={18} color={isLightTheme ? '#ffffff' : '#0b0b0c'} />
              <Text style={{ fontSize: 14.5, fontWeight: '800', color: isLightTheme ? '#ffffff' : '#0b0b0c' }}>Open my file library</Text>
            </Pressable>
            <Text style={{ fontSize: 12.5, lineHeight: 18, color: uiTheme.sub, marginTop: 12, textAlign: 'center' }}>
              Generated schemes, lesson plans, examinations and books appear in chat as downloadable files (DOCX + PDF).
            </Text>
          </ScrollView>
        </SafeAreaView>
      </View>
    );
  };

  const renderPlans = () => {
    const fallbackPlans = [
      {
        id: 'free',
        name: 'Free',
        priceUsd: 0,
        annualPriceUsd: 0,
        badge: 'Free',
        limits: { chat: 10, image: 3 },
        features: [
          '10 standard messages / day',
          'Basic Bluebrands AI access',
          '300K input / 60K output tokens per month',
          'Limited file analysis',
        ],
      },
      {
        id: 'starter',
        name: 'Starter',
        priceUsd: 4.99,
        annualPriceUsd: 49.90,
        badge: 'Entry',
        limits: { chat: 60, image: 10 },
        features: [
          '2M input / 500K output tokens per month',
          'Coding and debugging',
          'File and document analysis',
          'Usage dashboard',
        ],
      },
      {
        id: 'pro',
        name: 'Pro',
        priceUsd: 9.99,
        annualPriceUsd: 99.90,
        badge: 'Popular',
        limits: { chat: 250, image: 50 },
        features: [
          '8M input / 2M output tokens per month',
          'Advanced coding workflows',
          'Larger file-analysis allowance',
          'Connected integrations',
        ],
      },
      {
        id: 'premium',
        name: 'Premium',
        priceUsd: 19.99,
        annualPriceUsd: 199.90,
        badge: 'Best value',
        limits: { chat: 600, image: 150 },
        features: [
          '20M input / 5M output tokens per month',
          'Advanced project workflows',
          'Expanded creative credits',
          'Priority support',
        ],
      },
    ];

    const list = (planCatalog?.plans && planCatalog.plans.length) ? planCatalog.plans : fallbackPlans;
    const selectedPlanObj = list.find((x) => x.id === paynowPlan && Number(x.priceUsd) > 0) || list.find((x) => x.id === 'pro') || list.find((x) => Number(x.priceUsd) > 0);
    const accentBg = isLightTheme ? '#111827' : '#f4f4f5';
    const accentTxt = isLightTheme ? '#ffffff' : '#0b0b0d';
    const needsPhone = ['ecocash', 'onemoney', 'innbucks'].includes(paynowMethod);

    const scrollToCheckout = () => {
      setTimeout(() => {
        if (plansScrollRef.current && plansScrollRef.current.scrollToEnd) {
          plansScrollRef.current.scrollToEnd({ animated: true });
        }
      }, 160);
    };

    return (
      <View style={[styles.homeRoot, { backgroundColor: uiTheme.bg }]}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
          <View style={styles.refTopBar}>
            <Pressable
              onPress={() => setView(plansReturnView || 'home')}
              hitSlop={12}
              style={[styles.circleBtn, isLightTheme && { backgroundColor: '#ffffff' }]}
              accessibilityLabel="Back"
            >
              <Ionicons name="chevron-back" size={24} color={uiTheme.icon} />
            </Pressable>
            <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 19, color: uiTheme.text }]}>
              Plans
            </Text>
            <View style={{ width: 42 }} />
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1 }}
            keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
          >
            <ScrollView
              ref={plansScrollRef}
              contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 6, paddingBottom: 30, gap: 14 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={{ fontSize: 14, color: uiTheme.sub, lineHeight: 20, paddingHorizontal: 2 }}>
                Compare every SixMinds plan by Bluebrands and complete your upgrade below.
              </Text>

              {list.map((pl) => {
                const lim = pl.limits || {};
                const isPaid = Number(pl.priceUsd) > 0;
                const selected = isPaid && selectedPlanObj?.id === pl.id;
                const current =
                  usage?.plan === pl.id ||
                  (usage?.plan === 'creator' && pl.id === 'pro') ||
                  (usage?.plan === 'studio' && pl.id === 'premium');
                const badgeText = current
                  ? 'CURRENT'
                  : pl.id === 'pro'
                    ? 'POPULAR'
                    : pl.id === 'premium'
                      ? 'BEST VALUE'
                      : '';
                const detailLines = [];
                if (lim.chat) detailLines.push(`${lim.chat} messages / day`);
                if (lim.image) detailLines.push(`${lim.image} images / day`);
                const featureItems = Array.isArray(pl.features) && pl.features.length ? pl.features : [];
                const merged = [...detailLines];
                for (const ft of featureItems) {
                  if (!merged.some((x) => x.toLowerCase() === String(ft).toLowerCase())) {
                    merged.push(ft);
                  }
                }

                return (
                  <Pressable
                    key={pl.id}
                    onPress={() => {
                      if (isPaid) {
                        setPaynowPlan(pl.id);
                        scrollToCheckout();
                      }
                    }}
                  >
                    <PopCard
                      style={{
                        backgroundColor: selected
                          ? (isLightTheme ? '#e8f0ff' : '#14203b')
                          : uiTheme.card,
                        borderRadius: 22,
                        padding: 18,
                        gap: 12,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <Text style={{ fontSize: 19, fontWeight: '700', color: uiTheme.text }}>
                              {pl.name}
                            </Text>
                            {!!badgeText && (
                              <View
                                style={{
                                  paddingHorizontal: 8,
                                  paddingVertical: 3,
                                  borderRadius: 999,
                                  backgroundColor: current
                                    ? (isLightTheme ? '#dbeafe' : 'rgba(59,130,246,0.22)')
                                    : (isLightTheme ? '#111827' : 'rgba(255,255,255,0.14)'),
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: '700',
                                    letterSpacing: 0.4,
                                    color: current
                                      ? (isLightTheme ? '#1d4ed8' : '#93c5fd')
                                      : (isLightTheme ? '#ffffff' : '#f4f4f5'),
                                  }}
                                >
                                  {badgeText}
                                </Text>
                              </View>
                            )}
                          </View>
                          {isPaid && Number(pl.annualPriceUsd) > 0 ? (
                            <Text style={{ fontSize: 12.5, color: uiTheme.sub, marginTop: 3 }}>
                              {`Billed monthly · or $${Number(pl.annualPriceUsd).toFixed(2)}/year`}
                            </Text>
                          ) : (
                            <Text style={{ fontSize: 12.5, color: uiTheme.sub, marginTop: 3 }}>
                              Free forever
                            </Text>
                          )}
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={{ fontSize: 22, fontWeight: '800', color: uiTheme.text }}>
                            {isPaid ? `$${Number(pl.priceUsd).toFixed(2)}` : '$0'}
                          </Text>
                          {isPaid && (
                            <Text style={{ fontSize: 11.5, color: uiTheme.sub }}>/month</Text>
                          )}
                        </View>
                      </View>

                      <View style={{ height: 6 }} />

                      <View style={{ gap: 8 }}>
                        {merged.map((line) => (
                          <View key={line} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Ionicons
                              name="checkmark-circle"
                              size={17}
                              color={selected ? '#60a5fa' : (isLightTheme ? '#16a34a' : '#4ade80')}
                            />
                            <Text style={{ flex: 1, fontSize: 14, color: uiTheme.text, lineHeight: 19 }}>
                              {line}
                            </Text>
                          </View>
                        ))}
                      </View>

                      {isPaid && (
                        <View
                          style={{
                            marginTop: 2,
                            borderRadius: 999,
                            paddingVertical: 10,
                            alignItems: 'center',
                            backgroundColor: selected
                              ? accentBg
                              : uiTheme.cardAlt,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13.5,
                              fontWeight: '700',
                              color: selected ? accentTxt : uiTheme.text,
                            }}
                          >
                            {current ? 'Current plan' : selected ? 'Selected for checkout' : `Select ${pl.name}`}
                          </Text>
                        </View>
                      )}
                    </PopCard>
                  </Pressable>
                );
              })}

              {/* Checkout section inside View more / Plans page */}
              <PopCard
                style={{
                  backgroundColor: uiTheme.card,
                  borderRadius: 22,
                  padding: 18,
                  marginTop: 4,
                  gap: 12,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 17, fontWeight: '700', color: uiTheme.text }}>
                    Complete payment
                  </Text>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: isLightTheme ? '#1d4ed8' : '#93c5fd' }}>
                    {selectedPlanObj ? `${selectedPlanObj.name} · $${Number(selectedPlanObj.priceUsd).toFixed(2)}/mo` : ''}
                  </Text>
                </View>

                <Text style={[styles.paynowLabel, { marginTop: 2, marginBottom: 0 }]}>PAYMENT METHOD</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
                  {[
                    { id: 'ecocash', label: 'EcoCash' },
                    { id: 'onemoney', label: 'OneMoney' },
                    { id: 'innbucks', label: 'InnBucks' },
                    { id: 'card', label: 'Visa / Card' },
                    { id: 'zimswitch', label: 'Zimswitch' },
                  ].map((m) => (
                    <Pressable
                      key={m.id}
                      onPress={() => setPaynowMethod(m.id)}
                      style={[
                        styles.methodChip,
                        paynowMethod === m.id && styles.methodChipActive,
                      ]}
                    >
                      <Text style={[styles.methodChipTxt, paynowMethod === m.id && { color: '#000' }]}>
                        {m.label}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                {needsPhone && (
                  <TextInput
                    value={paynowPhone}
                    onChangeText={setPaynowPhone}
                    onFocus={scrollToCheckout}
                    placeholder="Mobile number (e.g. 0771234567)"
                    placeholderTextColor="#8b909a"
                    keyboardType="phone-pad"
                    style={[
                      styles.authField,
                      {
                        marginTop: 2,
                        paddingVertical: 13,
                        backgroundColor: isLightTheme ? '#f2f2f4' : '#0b0b0d',
                        color: uiTheme.text,
                      },
                    ]}
                  />
                )}

                {!!paynowMsg && (
                  <Text style={[styles.settingsMsg, { color: paynowStatus === 'error' ? COLORS.red : '#93c5fd', marginTop: 0 }]}>
                    {paynowMsg}
                  </Text>
                )}

                {paynowInnbucks ? (
                  <View style={{ alignItems: 'center', marginTop: 4 }}>
                    <Text style={[styles.proTitle, { letterSpacing: 4, fontSize: 26, color: uiTheme.text }]}>
                      {paynowInnbucks.code}
                    </Text>
                    {paynowInnbucks.expires ? (
                      <Text style={[styles.proSub, { color: uiTheme.sub }]}>{`Code expires ${paynowInnbucks.expires}`}</Text>
                    ) : null}
                    <Pressable
                      onPress={() => Linking.openURL(paynowInnbucks.deepLink).catch(() => {})}
                      style={[styles.ghostBtn, { marginTop: 8, alignSelf: 'stretch' }]}
                    >
                      <Text style={styles.ghostBtnTxt}>Open InnBucks</Text>
                    </Pressable>
                  </View>
                ) : null}

                <Pressable
                  disabled={paynowBusy}
                  onPress={startPaynowUpgrade}
                  style={{
                    borderRadius: 999,
                    paddingVertical: 15,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: accentBg,
                    opacity: paynowBusy ? 0.6 : 1,
                    marginTop: 2,
                  }}
                >
                  {paynowBusy ? (
                    <ActivityIndicator color={accentTxt} />
                  ) : (
                    <Text style={{ fontSize: 15.5, fontWeight: '700', color: accentTxt }}>
                      {selectedPlanObj ? `Subscribe — $${Number(selectedPlanObj.priceUsd).toFixed(2)}/mo` : 'Continue'}
                    </Text>
                  )}
                </Pressable>

                {!!paynowRef && (
                  <Pressable disabled={paynowBusy} onPress={() => checkPaynowStatus(true)} style={[styles.ghostBtn, { marginTop: 0 }]}>
                    <Text style={styles.ghostBtnTxt}>Check payment status</Text>
                  </Pressable>
                )}
              </PopCard>

              {!!user && (
                <PopCard style={[styles.proCard, { backgroundColor: uiTheme.card, borderColor: uiTheme.divider }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={[styles.proTitle, { color: uiTheme.text }]}>Payment history</Text>
                    <Pressable onPress={loadPaymentHistory} hitSlop={10}>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: '#60a5fa' }}>{paymentHistoryBusy ? 'Loading…' : 'Refresh'}</Text>
                    </Pressable>
                  </View>
                  {paymentHistory.length === 0 ? (
                    <Text style={[styles.proSub, { color: uiTheme.sub }]}>
                      {paymentHistoryBusy ? 'Loading your transactions…' : 'No payments yet.'}
                    </Text>
                  ) : (
                    <View style={{ gap: 8, marginTop: 4 }}>
                      {paymentHistory.slice(0, 10).map((item) => (
                        <View key={item.reference} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: isLightTheme ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.07)' }}>
                          <View style={{ flex: 1, paddingRight: 8 }}>
                            <Text style={{ fontSize: 14, fontWeight: '700', color: uiTheme.text }}>{`${item.planLabel} · $${Number(item.amountUsd || 0).toFixed(2)}`}</Text>
                            <Text style={{ fontSize: 12, color: uiTheme.sub }} numberOfLines={1}>{`${String(item.method || '').toUpperCase()} · ${String(item.createdAt || '').slice(0, 10)} · ${item.reference}`}</Text>
                          </View>
                          <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: item.paid ? 'rgba(74,222,128,0.16)' : item.state === 'failed' ? 'rgba(248,113,113,0.16)' : 'rgba(251,191,36,0.16)' }}>
                            <Text style={{ fontSize: 11.5, fontWeight: '700', color: item.paid ? '#4ade80' : item.state === 'failed' ? '#f87171' : '#fbbf24' }}>
                              {item.paid ? 'Paid' : item.state === 'failed' ? 'Failed' : 'Pending'}
                            </Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </PopCard>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    );
  };

  const renderAuth = () => <AuthView key={authTab} initialTab={authTab} onBack={() => setView(user ? 'home' : 'welcome')} onDone={applyAuth} notice={authNotice} />;

  const loadConnectors = useCallback(async () => {
    if (!user || !Ai.getToken()) { setConnectors([]); return; }
    setConnectorsBusy(true);
    try {
      const response = await fetch(`${Ai.getBaseUrl()}/api/connectors`, { headers: { 'X-Auth-Token': Ai.getToken(), Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load connections.');
      setConnectors(data.connectors || []);
    } catch (e) { setConnectorNotice(e.message); }
    finally { setConnectorsBusy(false); }
  }, [user]);

  useEffect(() => { if ((view === 'settings' || view === 'customize') && user) loadConnectors(); }, [view, user, loadConnectors]);
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      if (url.startsWith('lix://connector-auth')) {
        setConnectorNotice(url.includes('status=success') ? 'Account connected successfully.' : 'Connection was not completed.');
        loadConnectors();
      }
    });
    Linking.getInitialURL().then(url => {
      if (url && url.startsWith('lix://connector-auth')) loadConnectors();
    }).catch(() => {});
    return () => sub.remove();
  }, [loadConnectors]);

  const connectProvider = async (providerId) => {
    if (!user || !Ai.getToken()) { setConnectorNotice('Sign in before connecting an app.'); return; }
    setConnectorNotice(`Preparing ${providerId} connection…`);
    try {
      const response = await fetch(`${Ai.getBaseUrl()}/api/connectors/${providerId}/connect`, {
        method: 'POST', headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not start connection.');
      if (data.authorizeUrl) { await Linking.openURL(data.authorizeUrl); setConnectorNotice(`Finish signing in to ${providerId} in your browser. Return to SixMinds when done.`); }
      else throw new Error('The connection provider did not return an authorization URL.');
    } catch (e) { setConnectorNotice(e.message); }
  };

  const disconnectProvider = async (providerId) => {
    try {
      const response = await fetch(`${Ai.getBaseUrl()}/api/connectors/${providerId}`, { method: 'DELETE', headers: { 'X-Auth-Token': Ai.getToken() } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not disconnect.');
      setConnectorNotice(`${providerId} disconnected.`); loadConnectors();
    } catch (e) { setConnectorNotice(e.message); }
  };

  const addCustomConnector = async () => {
    if (!customConnectorName.trim() || !/^https:\/\//i.test(customConnectorUrl.trim())) { setConnectorNotice('Enter a connector name and a valid HTTPS MCP server URL.'); return; }
    try {
      const response = await fetch(`${Ai.getBaseUrl()}/api/connectors/custom`, { method: 'POST', headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' }, body: JSON.stringify({ name: customConnectorName.trim(), url: customConnectorUrl.trim() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not add custom connector.');
      setCustomConnectorName(''); setCustomConnectorUrl(''); setConnectorNotice('Custom MCP server saved. Authentication and tool execution require a compatible MCP server configuration.'); loadConnectors();
    } catch (e) { setConnectorNotice(e.message); }
  };

  const settingsRow = (icon, label, { value, onPress, last = false, accent = false, tint = '#27272a', iconColor = '#f4f4f5' } = {}) => (
    <Pressable onPress={onPress} style={[styles.setRow, !last && styles.setRowBorder]}>
      <View style={[styles.setIconBadge, { backgroundColor: accent ? '#1d4ed8' : tint }]}>
        <Ionicons name={icon} size={18} color={accent ? '#ffffff' : iconColor} />
      </View>
      <Text style={[styles.setRowLabel, accent && { color: '#ffffff', fontWeight: '600' }]} numberOfLines={1}>{label}</Text>
      {value ? <Text style={styles.setRowValue}>{value}</Text> : null}
      <Ionicons name="chevron-forward" size={17} color="#52525b" />
    </Pressable>
  );

  const CONNECTOR_BRANDS = {
    canva: { bg: ['#00c4cc', '#7d2ae8'], icon: 'color-palette', iconColor: '#ffffff', desc: 'Search, organize, and design editable graphics and decks', prompt: 'Help me design an editable Canva presentation for ', caps: ['Search and browse designs', 'Draft editable layouts & slides', 'Brand colors and typography'] },
    'youtube-music': { bg: ['#ff0033', '#b91c1c'], icon: 'play-circle', iconColor: '#ffffff', desc: 'Play, search, and discover your favorite tracks', prompt: 'Find upbeat playlists and tracks on YouTube Music for ', caps: ['Search songs, albums, and artists', 'Discover personalized playlists', 'Curate mood mixes'] },
    shopify: { bg: ['#95bf47', '#3f6212'], icon: 'bag-handle', iconColor: '#ffffff', desc: 'Set up your store, manage products and orders', prompt: 'Help me write product descriptions for my Shopify store selling ', caps: ['Manage products and inventory', 'Draft SEO product descriptions', 'Track orders and promotions'] },
    dropbox: { bg: ['#0061ff', '#0043b8'], icon: 'logo-dropbox', iconColor: '#ffffff', desc: 'Use Dropbox tools to access, search, and share files', prompt: 'Help me organize and find files in Dropbox for ', caps: ['Search files and folders', 'Summarize stored documents', 'Organize project assets'] },
    figma: { bg: ['#f24e1e', '#a259ff'], icon: 'layers', iconColor: '#ffffff', desc: 'Inspect designs, frames, and component specs', prompt: 'Help me translate a Figma design system into React Native for ', caps: ['Read frames and layout specs', 'Extract colors and spacing', 'Speed up UI handoff'] },
    'google-drive': { bg: ['#0f9d58', '#4285f4'], icon: 'logo-google', iconColor: '#ffffff', desc: 'Access, search, and summarize your Drive files', prompt: 'Help me summarize a document from Google Drive about ', caps: ['Search Docs, Sheets, and PDFs', 'Summarize long reports', 'Reference saved files in chat'] },
    'google-home': { bg: ['#4285f4', '#34a853'], icon: 'home', iconColor: '#ffffff', desc: 'Control your smart home appliances seamlessly', prompt: 'Help me set up a smart home routine in Google Home for ', caps: ['Control lights and thermostats', 'Check device status', 'Create daily routines'] },
    'google-business': { bg: ['#1a73e8', '#0284c7'], icon: 'storefront', iconColor: '#ffffff', desc: 'Manage your Business Profile with SixMinds', prompt: 'Draft a Google Business Profile update and review reply for ', caps: ['Update business hours and info', 'Draft customer review replies', 'Write promotional posts'] },
    github: { bg: ['#3b4252', '#1f2937'], icon: 'logo-github', iconColor: '#ffffff', desc: 'Browse repositories, issues, and pull requests', prompt: 'Help me review a GitHub pull request or issue for ', caps: ['Search repos and code', 'Summarize pull requests', 'Draft clear issue reports'] },
    notion: { bg: ['#6366f1', '#4338ca'], icon: 'document-text', iconColor: '#ffffff', desc: 'Search workspaces, notes, and project wikis', prompt: 'Help me draft a structured Notion page for ', caps: ['Search workspace pages', 'Summarize meeting notes', 'Draft specs and wikis'] },
    slack: { bg: ['#e01e5a', '#4a154b'], icon: 'chatbubbles', iconColor: '#ffffff', desc: 'Catch up on channels and draft team updates', prompt: 'Draft a concise Slack update for my team about ', caps: ['Catch up on threads', 'Summarize channel discussions', 'Draft clear team messages'] },
    microsoft: { bg: ['#0078d4', '#00bcf2'], icon: 'logo-microsoft', iconColor: '#ffffff', desc: 'Work across OneDrive files and Office docs', prompt: 'Help me organize my Microsoft 365 files and draft a memo about ', caps: ['Access OneDrive documents', 'Summarize Word and Excel files', 'Draft workplace updates'] },
    linear: { bg: ['#5e6ad2', '#312e81'], icon: 'git-branch', iconColor: '#ffffff', desc: 'Track sprints, issues, and product roadmaps', prompt: 'Write a crisp Linear issue with acceptance criteria for ', caps: ['Browse issues and cycles', 'Draft bug reports & specs', 'Prioritize backlog items'] },
    asana: { bg: ['#f06a6a', '#e11d48'], icon: 'checkmark-done', iconColor: '#ffffff', desc: 'Manage tasks, timelines, and team projects', prompt: 'Turn this project plan into an Asana task list for ', caps: ['Create and track tasks', 'Summarize project status', 'Keep milestones aligned'] },
    custom: { bg: ['#7c3aed', '#ec4899'], icon: 'hardware-chip', iconColor: '#ffffff', desc: 'Custom MCP server integration', prompt: 'Help me use my connected MCP server to ', caps: ['Connect any HTTPS MCP server', 'Extend SixMinds with custom tools', 'Manage per-account endpoints'] },
  };

  const getBrand = (id, isCustom = false) => CONNECTOR_BRANDS[id] || (isCustom ? CONNECTOR_BRANDS.custom : { bg: ['#2563eb', '#7c3aed'], icon: 'apps', iconColor: '#ffffff', desc: 'Connect this service to SixMinds', prompt: `Help me use ${id} to `, caps: ['Sync with your SixMinds chats', 'Quick workflow automation'] });

  const CUSTOMIZE_POPULAR = [
    { id: 'canva', name: 'Canva', ...CONNECTOR_BRANDS.canva, kind: 'connector' },
    { id: 'youtube-music', name: 'YouTube Music', ...CONNECTOR_BRANDS['youtube-music'], kind: 'connector' },
    { id: 'shopify', name: 'Shopify', ...CONNECTOR_BRANDS.shopify, kind: 'connector' },
    { id: 'dropbox', name: 'Dropbox', ...CONNECTOR_BRANDS.dropbox, kind: 'connector' },
  ];

  const CUSTOMIZE_GOOGLE = [
    { id: 'google-home', name: 'Google Home', ...CONNECTOR_BRANDS['google-home'], kind: 'connector' },
    { id: 'google-business', name: 'Google Business Profile', ...CONNECTOR_BRANDS['google-business'], kind: 'connector' },
    { id: 'google-drive', name: 'Google Drive', ...CONNECTOR_BRANDS['google-drive'], kind: 'connector' },
    { id: 'travel-planning', name: 'Travel planning', desc: 'Plan your next getaway', icon: 'compass-outline', bg: ['#fb7185', '#fb923c'], iconColor: '#111111', kind: 'skill' },
  ];

  const CUSTOMIZE_SKILLS = [
    { id: 'travel-planning', name: 'Travel planning', desc: 'Plan your next getaway', icon: 'compass-outline', bg: ['#fb7185', '#fb923c'], iconColor: '#111111', kind: 'skill' },
    { id: 'code-debug', name: 'Code & debugging', desc: 'Review, refactor, and fix code faster', icon: 'code-slash', bg: ['#1d4ed8', '#0284c7'], iconColor: '#ffffff', kind: 'skill' },
    { id: 'deep-research', name: 'Deep research', desc: 'Verify facts across multiple sources', icon: 'telescope-outline', bg: ['#4f46e5', '#7c3aed'], iconColor: '#ffffff', kind: 'skill' },
    { id: 'writing-editor', name: 'Writing & editing', desc: 'Draft emails, docs, and sharp copy', icon: 'create-outline', bg: ['#059669', '#10b981'], iconColor: '#ffffff', kind: 'skill' },
    { id: 'study-tutor', name: 'Study & tutoring', desc: 'Break down concepts and quiz yourself', icon: 'school-outline', bg: ['#d97706', '#f59e0b'], iconColor: '#111111', kind: 'skill' },
    { id: 'business-strategy', name: 'Business strategy', desc: 'Pricing, pitches, and market research', icon: 'briefcase-outline', bg: ['#be185d', '#9333ea'], iconColor: '#ffffff', kind: 'skill' },
  ];

  const toggleSkill = (skillId) => {
    setEnabledSkills((prev) => {
      const exists = prev.includes(skillId);
      const next = exists ? prev.filter((id) => id !== skillId) : [...prev, skillId];
      persistSettings({ enabledSkills: next });
      return next;
    });
  };

  const useConnectorInChat = (item) => {
    const starter = item.prompt || `Help me use ${item.name} to `;
    setSelectedConnector(null);
    setMode('chat');
    setHomeTab('chat');
    setInput(starter);
    setView('home');
    setTimeout(() => { try { inputRef.current && inputRef.current.focus(); } catch (e) {} }, 250);
  };

  const handleCustomizeAction = (item) => {
    if (item.kind === 'skill') {
      toggleSkill(item.id);
      return;
    }
    const serverItem = connectors.find((c) => c.id === item.id);
    if (serverItem?.connected) {
      setSelectedConnector({ ...item, serverItem });
      return;
    }
    setSelectedConnector({ ...item, serverItem: serverItem || null });
  };

  const triggerConnectorToggle = (item) => {
    const serverItem = connectors.find((c) => c.id === item.id);
    if (serverItem?.connected) {
      disconnectProvider(item.id);
      setSelectedConnector(null);
      return;
    }
    if (!user) {
      setSelectedConnector(null);
      Alert.alert('Sign in required', `Sign in to connect ${item.name} to SixMinds.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign in', onPress: () => { setAuthTab('login'); setView('auth'); } },
      ]);
      return;
    }
    if (serverItem?.configured) {
      connectProvider(item.id);
      setSelectedConnector(null);
    } else {
      setSelectedConnector(null);
      setCredErr('');
      setCredAccount(user?.email || '');
      setCredSecret('');
      setCredModalItem(item);
    }
  };

  const renderCustomizeRow = (item) => {
    const serverItem = connectors.find((c) => c.id === item.id);
    const active = item.kind === 'skill' ? enabledSkills.includes(item.id) : !!serverItem?.connected;
    const isSolid = item.bg[0] === item.bg[1];
    return (
      <Pressable
        key={`${item.kind}-${item.id}`}
        onPress={() => handleCustomizeAction(item)}
        style={styles.custRow}
        accessibilityRole="button"
        accessibilityLabel={`${active ? 'Remove' : 'Add'} ${item.name}`}
      >
        <View style={[styles.custIconTile, isSolid && { backgroundColor: item.bg[0] }]}>
          {!isSolid && (
            <LinearGradient
              colors={item.bg}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          )}
          <Ionicons name={item.icon || 'apps-outline'} size={24} color={item.iconColor || '#ffffff'} />
        </View>
        <View style={styles.custRowText}>
          <Text style={styles.custRowTitle} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.custRowDesc} numberOfLines={1}>{item.desc}</Text>
        </View>
        <Pressable
          onPress={() => item.kind === 'skill' ? toggleSkill(item.id) : triggerConnectorToggle(item)}
          hitSlop={10}
          style={[styles.custPlusBtn, active && styles.custPlusBtnActive]}
          accessibilityLabel={`${active ? 'Disconnect' : 'Connect'} ${item.name}`}
        >
          <Ionicons name={active ? 'checkmark' : 'add'} size={24} color={active ? '#34d399' : '#f4f4f5'} />
        </Pressable>
      </Pressable>
    );
  };

  const renderCustomize = () => {
    const q = customizeQuery.trim().toLowerCase();
    const match = (it) => !q || it.name.toLowerCase().includes(q) || (it.desc || '').toLowerCase().includes(q);

    const popularList = CUSTOMIZE_POPULAR.filter(match);
    const googleList = CUSTOMIZE_GOOGLE.filter(match);
    const skillList = CUSTOMIZE_SKILLS.filter(match);

    const knownMap = {};
    [...CUSTOMIZE_POPULAR, ...CUSTOMIZE_GOOGLE].filter((x) => x.kind === 'connector').forEach((x) => { knownMap[x.id] = x; });
    const allConnectors = [];
    const seenIds = new Set();
    for (const c of connectors) {
      const meta = knownMap[c.id];
      const brand = getBrand(c.id, c.type === 'custom');
      allConnectors.push({
        id: c.id,
        name: c.name || meta?.name || c.id,
        desc: c.connected ? 'Connected · Tap to manage' : (meta?.desc || brand.desc),
        icon: meta?.icon || brand.icon || c.icon || 'apps',
        bg: meta?.bg || brand.bg,
        iconColor: meta?.iconColor || brand.iconColor || '#ffffff',
        prompt: meta?.prompt || brand.prompt,
        caps: meta?.caps || brand.caps,
        serverUrl: c.serverUrl,
        isCustom: c.type === 'custom',
        kind: 'connector',
      });
      seenIds.add(c.id);
    }
    for (const m of [...CUSTOMIZE_POPULAR, ...CUSTOMIZE_GOOGLE].filter((x) => x.kind === 'connector')) {
      if (!seenIds.has(m.id)) {
        allConnectors.push(m);
        seenIds.add(m.id);
      }
    }
    const connectedCount = connectors.filter((c) => c.connected).length;
    const filteredConnectors = allConnectors
      .filter((it) => connectorFilter === 'connected' ? !!connectors.find((c) => c.id === it.id)?.connected : true)
      .filter(match);

    const tabs = [
      { id: 'discover', label: 'Discover' },
      { id: 'connectors', label: 'Connectors' },
      { id: 'skills', label: 'Skills' },
    ];

    return (
      <SafeAreaView style={styles.custRoot} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <View style={styles.refTopBar}>
          <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
            <Ionicons name="reorder-two-outline" size={28} color="#f4f4f5" />
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            onPress={() => setCustomizeSearchOpen((v) => !v)}
            hitSlop={12}
            style={styles.circleBtn}
            accessibilityLabel="Search connectors and skills"
          >
            <Ionicons name={customizeSearchOpen ? 'close-outline' : 'search-outline'} size={24} color="#f4f4f5" />
          </Pressable>
        </View>

        {customizeSearchOpen && (
          <View style={styles.custSearchWrap}>
            <Ionicons name="search-outline" size={18} color="#9ca3af" />
            <TextInput
              value={customizeQuery}
              onChangeText={setCustomizeQuery}
              placeholder="Search apps and skills…"
              placeholderTextColor="#71717a"
              style={styles.custSearchInput}
              autoFocus
            />
            {!!customizeQuery && (
              <Pressable onPress={() => setCustomizeQuery('')} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color="#71717a" />
              </Pressable>
            )}
          </View>
        )}

        <View style={styles.custTabsRow}>
          {tabs.map((t) => {
            const active = customizeTab === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => setCustomizeTab(t.id)}
                style={[styles.custTabPill, active && styles.custTabPillActive]}
              >
                <Text style={[styles.custTabTxt, active && styles.custTabTxtActive]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <ScrollView contentContainerStyle={styles.custScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.custHero}>
            <Text style={styles.custTitle}>Customise your chats</Text>
            <Text style={styles.custSubtitle}>Tailor SixMinds to work the way that you do</Text>
          </View>

          {customizeTab === 'discover' && (
            <>
              {popularList.length > 0 && (
                <View style={styles.custSection}>
                  <Pressable onPress={() => setCustomizeTab('connectors')} style={styles.custSectionHead}>
                    <Text style={styles.custSectionTitle}>Popular</Text>
                    <Ionicons name="chevron-forward" size={16} color="#9ca3af" />
                  </Pressable>
                  <View style={styles.custList}>{popularList.map(renderCustomizeRow)}</View>
                </View>
              )}

              {googleList.length > 0 && (
                <View style={styles.custSection}>
                  <Pressable onPress={() => setCustomizeTab('connectors')} style={styles.custSectionHead}>
                    <Text style={styles.custSectionTitle}>From Google</Text>
                    <Ionicons name="chevron-forward" size={16} color="#9ca3af" />
                  </Pressable>
                  <View style={styles.custList}>{googleList.map(renderCustomizeRow)}</View>
                </View>
              )}

              {popularList.length === 0 && googleList.length === 0 && (
                <Text style={styles.custEmpty}>No matches for “{customizeQuery}”.</Text>
              )}
            </>
          )}

          {customizeTab === 'connectors' && (
            <View style={styles.custSection}>
              <View style={styles.custFilterBar}>
                <Pressable
                  onPress={() => setConnectorFilter('all')}
                  style={[styles.custFilterChip, connectorFilter === 'all' && styles.custFilterChipActive]}
                >
                  <Text style={[styles.custFilterTxt, connectorFilter === 'all' && styles.custFilterTxtActive]}>
                    {`All (${allConnectors.length})`}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setConnectorFilter('connected')}
                  style={[styles.custFilterChip, connectorFilter === 'connected' && styles.custFilterChipActive]}
                >
                  <Text style={[styles.custFilterTxt, connectorFilter === 'connected' && styles.custFilterTxtActive]}>
                    {`Connected (${connectedCount})`}
                  </Text>
                </Pressable>
                <View style={{ flex: 1 }} />
                {user && (
                  <Pressable onPress={loadConnectors} hitSlop={8} style={styles.custRefreshBtn}>
                    {connectorsBusy ? (
                      <ActivityIndicator size="small" color="#93c5fd" />
                    ) : (
                      <Ionicons name="refresh-outline" size={18} color="#d4d4d8" />
                    )}
                  </Pressable>
                )}
              </View>
              <View style={styles.custList}>
                {filteredConnectors.length > 0
                  ? filteredConnectors.map(renderCustomizeRow)
                  : (
                    <Text style={styles.custEmpty}>
                      {connectorFilter === 'connected'
                        ? 'No apps connected yet. Tap + on any app under All to connect.'
                        : `No connectors match “${customizeQuery}”.`}
                    </Text>
                  )}
              </View>

              <View style={styles.custCustomBox}>
                <Text style={styles.custCustomLabel}>Custom MCP server</Text>
                <TextInput
                  value={customConnectorName}
                  onChangeText={setCustomConnectorName}
                  placeholder="Connection name"
                  placeholderTextColor="#71717a"
                  style={styles.custInput}
                />
                <TextInput
                  value={customConnectorUrl}
                  onChangeText={setCustomConnectorUrl}
                  placeholder="https://your-mcp-server.example.com"
                  placeholderTextColor="#71717a"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={[styles.custInput, { marginTop: 10 }]}
                />
                <Pressable onPress={addCustomConnector} disabled={!user} style={[styles.custAddBtn, !user && { opacity: 0.45 }]}>
                  <Text style={styles.custAddBtnTxt}>Add custom connection</Text>
                </Pressable>
                {!!connectorNotice && <Text style={styles.custNotice}>{connectorNotice}</Text>}
              </View>
            </View>
          )}

          {customizeTab === 'skills' && (
            <View style={styles.custSection}>
              <View style={styles.custSectionHead}>
                <Text style={styles.custSectionTitle}>Built-in skills</Text>
                <Text style={styles.custCount}>{enabledSkills.length} active</Text>
              </View>
              <View style={styles.custList}>
                {skillList.length > 0
                  ? skillList.map(renderCustomizeRow)
                  : <Text style={styles.custEmpty}>No skills match “{customizeQuery}”.</Text>}
              </View>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  };

  const NOTEBOOK_TEMPLATES = [
    { id: 'organise', title: 'Organise your ideas', desc: 'Group chats by topic and upload your own sources.', icon: 'bulb-outline' },
    { id: 'study', title: 'Study and learn', desc: 'Keep notes, flashcards, and explanations in one place.', icon: 'school-outline' },
    { id: 'business', title: 'Build a business', desc: 'Plan launches, pricing, and customer research.', icon: 'briefcase-outline' },
  ];

  const openNotebooks = () => {
    setDrawerOpen(false);
    setNbMode(notebooks.length > 0 ? 'list' : 'intro');
    setView('notebooks');
  };

  const createNotebook = () => {
    const clean = nbTitle.trim();
    if (!clean) return;
    const nb = {
      id: uid(),
      title: clean,
      template: nbTemplate,
      instructions: '',
      sources: [],
      createdAt: Date.now(),
    };
    setNotebooks((prev) => [nb, ...prev]);
    setActiveNotebookId(nb.id);
    if (Ai.getToken()) {
      fetch(`${Ai.getBaseUrl()}/api/notebooks`, {
        method: 'POST',
        headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: nb.id, title: nb.title, template: nb.template, instructions: nb.instructions, sources: nb.sources }),
      }).catch(() => {});
    }
    setNbInstrDraft('');
    setNbSourceDraft('');
    setNbTitle('');
    setNbMode('detail');
  };


  const togglePinNotebook = (nb) => {
    const nextPinned = !nb.pinned;
    setNotebooks((prev) => {
      const updated = prev.map((n) => (n.id === nb.id ? { ...n, pinned: nextPinned } : n));
      return updated.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    });
    if (Ai.getToken()) {
      fetch(`${Ai.getBaseUrl()}/api/notebooks/${encodeURIComponent(nb.id)}`, {
        method: 'PUT',
        headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: nextPinned }),
      }).catch(() => {});
    }
  };

  const openNotebookActions = (nb) => {
    Alert.alert(nb.title, 'Choose an action for this notebook', [
      { text: 'Cancel', style: 'cancel' },
      { text: nb.pinned ? 'Unpin notebook' : 'Pin to top', onPress: () => togglePinNotebook(nb) },
      { text: 'Delete', style: 'destructive', onPress: () => deleteNotebook(nb.id) },
    ]);
  };

  const togglePinConversation = (conv) => {
    const nextPinned = !conv.pinned;
    const now = Date.now();
    setConversations((prev) => {
      const updated = prev.map((c) => (c.id === conv.id ? { ...c, pinned: nextPinned, updatedAt: now } : c));
      return updated.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
    });
    if (Ai.getToken()) {
      fetch(`${Ai.getBaseUrl()}/api/conversations/${encodeURIComponent(conv.id)}`, {
        method: 'PUT',
        headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: conv.title, messages: conv.messages || [], pinned: nextPinned, archived: !!conv.archived, createdAt: conv.createdAt, updatedAt: now }),
      }).catch(() => {});
    }
  };

  const toggleArchiveConversation = (conv) => {
    const nextArchived = !conv.archived;
    const now = Date.now();
    setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, archived: nextArchived, updatedAt: now } : c)));
    if (nextArchived && activeId === conv.id) {
      setActiveId(null);
      setView('home');
    }
    if (Ai.getToken()) {
      fetch(`${Ai.getBaseUrl()}/api/conversations/${encodeURIComponent(conv.id)}`, {
        method: 'PUT',
        headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: conv.title, messages: conv.messages || [], pinned: !!conv.pinned, archived: nextArchived, createdAt: conv.createdAt, updatedAt: now }),
      }).catch(() => {});
    }
  };

  const submitRenameConversation = () => {
    if (!renameConvModal) return;
    const nextTitle = String(renameConvModal.title || '').trim().slice(0, 140);
    if (!nextTitle) return;
    const conv = conversations.find((c) => c.id === renameConvModal.id);
    const now = Date.now();
    setConversations((prev) => prev.map((c) => (c.id === renameConvModal.id ? { ...c, title: nextTitle, updatedAt: now } : c)));
    if (conv && Ai.getToken()) {
      fetch(`${Ai.getBaseUrl()}/api/conversations/${encodeURIComponent(conv.id)}`, {
        method: 'PUT',
        headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: nextTitle, messages: conv.messages || [], pinned: !!conv.pinned, archived: !!conv.archived, createdAt: conv.createdAt, updatedAt: now }),
      }).catch(() => {});
    }
    setRenameConvModal(null);
  };

  const openConversationActions = (conv) => {
    Alert.alert(conv.title || 'Chat', 'Choose an action for this conversation', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Rename', onPress: () => setRenameConvModal({ id: conv.id, title: conv.title || '' }) },
      { text: conv.pinned ? 'Unpin chat' : 'Pin to top', onPress: () => togglePinConversation(conv) },
      { text: conv.archived ? 'Unarchive chat' : 'Archive chat', onPress: () => toggleArchiveConversation(conv) },
      { text: 'Delete', style: 'destructive', onPress: () => deleteConversation(conv.id) },
    ]);
  };

  const fmtBytes = (bytes) => {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };

  const deleteNotebook = (id) => {
    Alert.alert('Delete notebook?', 'This removes the notebook and its saved sources from this device.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
        if (Ai.getToken()) {
          fetch(`${Ai.getBaseUrl()}/api/notebooks/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { 'X-Auth-Token': Ai.getToken() },
          }).catch(() => {});
        }
        setNotebooks((prev) => {
          const next = prev.filter((n) => n.id !== id);
          if (activeNotebookId === id) {
            setActiveNotebookId(null);
            setNbMode(next.length > 0 ? 'list' : 'intro');
          }
          return next;
        });
      } },
    ]);
  };

  const syncNotebookToBackend = (nb) => {
    if (!nb || !Ai.getToken()) return;
    fetch(`${Ai.getBaseUrl()}/api/notebooks/${encodeURIComponent(nb.id)}`, {
      method: 'PUT',
      headers: { 'X-Auth-Token': Ai.getToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: nb.title, template: nb.template, instructions: nb.instructions || '', sources: nb.sources || [] }),
    }).catch(() => {});
  };

  const addNotebookSource = (nbId) => {
    const text = nbSourceDraft.trim();
    if (!text) return;
    setNotebooks((prev) => prev.map((n) => {
      if (n.id !== nbId) return n;
      if ((n.sources || []).length >= 50) {
        Alert.alert('Limit reached', 'Each notebook supports up to 50 sources.');
        return n;
      }
      const nextNb = { ...n, sources: [{ id: uid(), text, addedAt: Date.now() }, ...(n.sources || [])] };
      syncNotebookToBackend(nextNb);
      return nextNb;
    }));
    setNbSourceDraft('');
  };

  const removeNotebookSource = (nbId, sourceId) => {
    setNotebooks((prev) => prev.map((n) => {
      if (n.id !== nbId) return n;
      const nextNb = { ...n, sources: (n.sources || []).filter((s) => s.id !== sourceId) };
      syncNotebookToBackend(nextNb);
      return nextNb;
    }));
  };

  const saveNotebookInstructions = (nbId) => {
    const nextInstr = nbInstrDraft.trim();
    setNotebooks((prev) => prev.map((n) => {
      if (n.id !== nbId) return n;
      const nextNb = { ...n, instructions: nextInstr };
      syncNotebookToBackend(nextNb);
      return nextNb;
    }));
    Alert.alert('Saved', 'Custom instructions updated and synced to your account.');
  };

  const startNotebookChat = (nb) => {
    const srcSnippet = (nb.sources || []).slice(0, 5).map((s) => `- ${s.text}`).join('\n');
    const starter = `Notebook: ${nb.title}\n${nb.instructions ? `Instructions: ${nb.instructions}\n` : ''}${srcSnippet ? `Sources:\n${srcSnippet}\n` : ''}\nLet's work on this together: `;
    setActiveId(null);
    setMode('chat');
    setHomeTab('chat');
    setInput(starter);
    setView('home');
    setTimeout(() => { try { inputRef.current && inputRef.current.focus(); } catch (e) {} }, 250);
  };

  const renderNotebooks = () => {
    const activeNb = notebooks.find((n) => n.id === activeNotebookId) || null;

    if (nbMode === 'intro') {
      return (
        <SafeAreaView style={styles.nbRoot} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <View style={styles.nbIntroTop}>
            <View style={{ flex: 1 }} />
            <Pressable onPress={() => setView('home')} hitSlop={12} style={styles.circleBtn} accessibilityLabel="Close notebooks">
              <Ionicons name="close-outline" size={26} color="#f4f4f5" />
            </Pressable>
          </View>

          <View style={styles.nbIntroCenter}>
            <Ionicons name="journal-outline" size={56} color="#f4f4f5" />
            <Text style={styles.nbIntroTitle}>Introducing notebooks</Text>
            <Text style={styles.nbIntroSub}>Level up your projects | Powered by</Text>
            <View style={styles.nbPoweredRow}>
              <Ionicons name="sparkles" size={14} color="#9ca3af" />
              <Text style={styles.nbPoweredTxt}>SixMinds Notebook</Text>
            </View>

            <View style={styles.nbFeatureList}>
              <View style={styles.nbFeatureRow}>
                <View style={styles.nbFeatureIcon}><Ionicons name="chatbubble-outline" size={20} color="#f4f4f5" /></View>
                <Text style={styles.nbFeatureTxt}>Group chats by topic</Text>
              </View>
              <View style={styles.nbFeatureRow}>
                <View style={styles.nbFeatureIcon}><Ionicons name="documents-outline" size={20} color="#f4f4f5" /></View>
                <Text style={styles.nbFeatureTxt}>Upload up to 50 sources</Text>
              </View>
              <View style={styles.nbFeatureRow}>
                <View style={styles.nbFeatureIcon}><Ionicons name="options-outline" size={20} color="#f4f4f5" /></View>
                <Text style={styles.nbFeatureTxt}>Set custom instructions</Text>
              </View>
            </View>

            <Pressable onPress={() => setNbMode('create')} style={styles.nbStartBtn}>
              <Ionicons name="add" size={20} color="#f4f4f5" />
              <Text style={styles.nbStartBtnTxt}>Get started</Text>
            </Pressable>
          </View>

          <Text style={styles.nbIntroFoot}>
            Notebooks are saved locally on your device inside SixMinds by Bluebrands. Sources and custom instructions help tailor every chat inside that project.
          </Text>
        </SafeAreaView>
      );
    }

    if (nbMode === 'create') {
      const canCreate = !!nbTitle.trim();
      return (
        <SafeAreaView style={styles.nbRoot} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <View style={styles.refTopBar}>
            <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
              <Ionicons name="reorder-two-outline" size={28} color="#f4f4f5" />
            </Pressable>
            <View style={{ flex: 1 }} />
            <Pressable onPress={() => setNbMode(notebooks.length > 0 ? 'list' : 'intro')} hitSlop={12} style={styles.circleBtn} accessibilityLabel="Back">
              <Ionicons name="close-outline" size={24} color="#f4f4f5" />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.nbCreateScroll} keyboardShouldPersistTaps="handled">
            <Ionicons name="journal-outline" size={26} color="#9ca3af" style={{ marginBottom: 14 }} />
            <Text style={styles.nbCreateLabel}>What do you want to work on?</Text>
            <TextInput
              value={nbTitle}
              onChangeText={setNbTitle}
              placeholder="Project or idea"
              placeholderTextColor="#52525b"
              style={styles.nbCreateInput}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={createNotebook}
            />

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.nbTemplateRow}>
              {NOTEBOOK_TEMPLATES.map((tpl) => {
                const active = nbTemplate === tpl.id;
                return (
                  <Pressable
                    key={tpl.id}
                    onPress={() => setNbTemplate(tpl.id)}
                    style={[styles.nbTemplateCard, active && styles.nbTemplateCardActive]}
                  >
                    <View style={styles.nbTemplateTop}>
                      <Ionicons name={tpl.icon} size={22} color="#f4f4f5" />
                      {active && (
                        <View style={styles.nbCheckBadge}>
                          <Ionicons name="checkmark" size={14} color="#f4f4f5" />
                        </View>
                      )}
                    </View>
                    <Text style={styles.nbTemplateTitle}>{tpl.title}</Text>
                    <Text style={styles.nbTemplateDesc} numberOfLines={3}>{tpl.desc}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </ScrollView>

          <View style={styles.nbCreateFooter}>
            <Pressable
              onPress={createNotebook}
              disabled={!canCreate}
              style={[styles.nbCreateBtn, canCreate && styles.nbCreateBtnActive]}
            >
              <Text style={[styles.nbCreateBtnTxt, canCreate && styles.nbCreateBtnTxtActive]}>Create notebook</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      );
    }

    if (nbMode === 'detail' && activeNb) {
      const tpl = NOTEBOOK_TEMPLATES.find((t) => t.id === activeNb.template) || NOTEBOOK_TEMPLATES[0];
      return (
        <SafeAreaView style={styles.nbRoot} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
          <View style={styles.refTopBar}>
            <Pressable onPress={() => setNbMode('list')} hitSlop={12} style={styles.circleBtn} accessibilityLabel="All notebooks">
              <Ionicons name="chevron-back" size={24} color="#f4f4f5" />
            </Pressable>
            <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 18 }]} numberOfLines={1}>{activeNb.title}</Text>
            <Pressable onPress={() => deleteNotebook(activeNb.id)} hitSlop={12} style={styles.circleBtn} accessibilityLabel="Delete notebook">
              <Ionicons name="trash-outline" size={20} color="#f87171" />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.nbDetailScroll} keyboardShouldPersistTaps="handled">
            <View style={styles.nbDetailHero}>
              <Ionicons name={tpl.icon} size={20} color="#93c5fd" />
              <Text style={styles.nbDetailBadgeTxt}>{tpl.title}</Text>
            </View>

            <Pressable onPress={() => startNotebookChat(activeNb)} style={styles.nbStartChatBtn}>
              <Ionicons name="chatbubble-ellipses-outline" size={19} color="#000000" />
              <Text style={styles.nbStartChatTxt}>New chat in notebook</Text>
            </Pressable>

            <View style={styles.nbCard}>
              <Text style={styles.nbCardTitle}>{`Sources (${(activeNb.sources || []).length}/50)`}</Text>
              <View style={styles.nbSourceInputRow}>
                <TextInput
                  value={nbSourceDraft}
                  onChangeText={setNbSourceDraft}
                  placeholder="Paste a note, link, or key fact…"
                  placeholderTextColor="#71717a"
                  style={styles.nbSourceInput}
                  onSubmitEditing={() => addNotebookSource(activeNb.id)}
                />
                <Pressable onPress={() => addNotebookSource(activeNb.id)} style={styles.nbAddSrcBtn}>
                  <Ionicons name="add" size={22} color="#000000" />
                </Pressable>
              </View>
              {(activeNb.sources || []).length === 0 ? (
                <Text style={styles.nbMutedTxt}>No sources added yet.</Text>
              ) : (
                (activeNb.sources || []).map((s) => (
                  <View key={s.id} style={styles.nbSourceItem}>
                    <Ionicons name="document-text-outline" size={17} color="#93c5fd" />
                    <Text style={styles.nbSourceTxt} numberOfLines={2}>{s.text}</Text>
                    <Pressable onPress={() => removeNotebookSource(activeNb.id, s.id)} hitSlop={8}>
                      <Ionicons name="close-circle-outline" size={19} color="#71717a" />
                    </Pressable>
                  </View>
                ))
              )}
            </View>

            <View style={styles.nbCard}>
              <Text style={styles.nbCardTitle}>Custom instructions</Text>
              <TextInput
                value={nbInstrDraft}
                onChangeText={setNbInstrDraft}
                placeholder="Tell SixMinds how to respond inside this notebook…"
                placeholderTextColor="#71717a"
                multiline
                style={styles.nbInstrInput}
              />
              <Pressable onPress={() => saveNotebookInstructions(activeNb.id)} style={styles.nbSaveBtn}>
                <Text style={styles.nbSaveBtnTxt}>Save instructions</Text>
              </Pressable>
            </View>
          </ScrollView>
        </SafeAreaView>
      );
    }

    // List mode
    return (
      <SafeAreaView style={styles.nbRoot} edges={['top', 'left', 'right', 'bottom']}>
        <LinearGradient colors={bgGradient} locations={[0, 0.54, 0.72, 0.9, 1]} style={StyleSheet.absoluteFill} pointerEvents="none" />
        <View style={styles.refTopBar}>
          <Pressable onPress={() => setDrawerOpen(true)} hitSlop={14} style={styles.circleBtn} accessibilityLabel="Open menu">
            <Ionicons name="reorder-two-outline" size={28} color="#f4f4f5" />
          </Pressable>
          <Text style={[styles.brandTitle, { flex: 1, textAlign: 'center', fontSize: 19 }]}>Notebooks</Text>
          <Pressable onPress={() => setNbMode('create')} hitSlop={12} style={styles.circleBtn} accessibilityLabel="Create notebook">
            <Ionicons name="add" size={26} color="#f4f4f5" />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 40, gap: 12 }}>
          {notebooks.length === 0 ? (
            <Pressable onPress={() => setNbMode('intro')} style={styles.nbCard}>
              <Text style={styles.nbCardTitle}>Create your first notebook</Text>
              <Text style={styles.nbMutedTxt}>Group chats, sources, and instructions by topic.</Text>
            </Pressable>
          ) : (
            notebooks.map((nb) => {
              const tpl = NOTEBOOK_TEMPLATES.find((t) => t.id === nb.template) || NOTEBOOK_TEMPLATES[0];
              return (
                <Pressable
                  key={nb.id}
                  onPress={() => {
                    setActiveNotebookId(nb.id);
                    setNbInstrDraft(nb.instructions || '');
                    setNbSourceDraft('');
                    setNbMode('detail');
                  }}
                  onLongPress={() => openNotebookActions(nb)}
                  delayLongPress={320}
                  style={styles.nbListCard}
                >
                  <View style={styles.nbListIcon}>
                    <Ionicons name={tpl.icon} size={22} color="#93c5fd" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {nb.pinned && <PinIcon size={15} />}
                      <Text style={styles.nbListTitle} numberOfLines={1}>{nb.title}</Text>
                    </View>
                    <Text style={styles.nbListSub}>{`${(nb.sources || []).length} sources · ${tpl.title}`}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </SafeAreaView>
    );
  };

  const renderSettings = () => {
    const titles = {
      main: 'Settings',
      account: 'Account',
      notifications: 'Notifications',
      intelligence: 'Personal Intelligence',
      avatar: 'Avatar',
      tasks: 'Task settings',
      server: 'Server & Model',
      voice: 'Voice',
      media: 'Media',
      history: 'SixMinds history',
      general: 'General',
      storage: 'Storage',
      connectors: 'Connected apps',
      memory: 'Memory',
      learning: 'Learning',
      devconsole: 'Developer Console',
    };
    const avatarPalette = [
      { id: '#1f3b8f', label: 'Royal Blue' },
      { id: '#0284c7', label: 'Electric Cyan' },
      { id: '#4f46e5', label: 'Indigo' },
      { id: '#7c3aed', label: 'Violet' },
      { id: '#059669', label: 'Emerald' },
      { id: '#d97706', label: 'Amber' },
    ];
    return (
      <SafeAreaView style={[styles.settingsSheetRoot, isLightTheme && { backgroundColor: '#f2f2f4' }]} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.setRefHeader}>
          <Pressable
            onPress={() => {
              if (settingsSub !== 'main') setSettingsSub('main');
              else { setSettingsSub('main'); setView(activeConv ? 'chat' : 'home'); }
            }}
            style={styles.circleBtn}
            accessibilityLabel={settingsSub !== 'main' ? 'Back' : 'Close settings'}
          >
            <Ionicons name={settingsSub !== 'main' ? 'chevron-back' : 'close-outline'} size={24} color="#f4f4f5" />
          </Pressable>
          <Text style={styles.setRefHeaderTitle}>{titles[settingsSub] || 'Settings'}</Text>
          <Pressable
            onPress={() => Alert.alert('SixMinds', `SixMinds by Bluebrands\nPlan: ${usage?.planLabel || 'Free'}\nSigned in as: ${user?.email || 'Not signed in'}`)}
            style={styles.circleBtn}
            accessibilityLabel="App info"
          >
            <Ionicons name="information-circle-outline" size={23} color="#f4f4f5" />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={[styles.settingsScroll, { paddingTop: 6 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>

          {settingsSub === 'main' && (
            <View style={{ gap: 14, paddingBottom: 18 }}>
              {/* Profile Card (Claude dark layout) */}
              <Pressable
                onPress={() => setSettingsSub('account')}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                  backgroundColor: '#17171a',
                  borderRadius: 22,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  borderWidth: 0,
                }}
              >
                <UserAvatar name={user?.name || 'SixMinds'} size={44} color={avatarColor || '#27272a'} uri={avatarUri} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 16.5, fontWeight: '700', color: '#f4f4f5' }} numberOfLines={1}>
                    {user?.name || 'Your Account'}
                  </Text>
                  <Text style={{ fontSize: 13.5, color: '#9ca3af' }} numberOfLines={1}>
                    {user?.email || 'Tap to manage your profile'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#71717a" />
              </Pressable>

              {/* Upgrade Promo Card (Claude dark layout, button under subtitle) */}
              <View
                style={{
                  backgroundColor: '#17171a',
                  borderRadius: 22,
                  padding: 18,
                  gap: 12,
                  borderWidth: 0,
                }}
              >
                <View style={{ gap: 4 }}>
                  <Text style={{ fontSize: 16.5, fontWeight: '700', color: '#f4f4f5' }}>
                    {isFreePlan ? 'Get more SixMinds' : `${usage?.planLabel || 'Starter'} plan active`}
                  </Text>
                  <Text style={{ fontSize: 14, color: '#a1a1aa', lineHeight: 20 }}>
                    {isFreePlan
                      ? 'Upgrade for more usage and capabilities'
                      : 'Manage your plan, billing, and allowances'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => openUpgradeSheet('starter')}
                  style={{
                    alignSelf: 'flex-start',
                    backgroundColor: '#f4f4f5',
                    paddingHorizontal: 20,
                    paddingVertical: 10,
                    borderRadius: 999,
                  }}
                >
                  <Text style={{ fontSize: 14.5, fontWeight: '700', color: '#09090b' }}>
                    {isFreePlan ? 'Upgrade' : 'Manage'}
                  </Text>
                </Pressable>
              </View>

              {/* Account & Billing Group */}
              <View style={{ backgroundColor: '#17171a', borderRadius: 22, overflow: 'hidden', borderWidth: 0 }}>
                <Pressable
                  onPress={() => setSettingsSub('account')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262a' }}
                >
                  <Ionicons name="person-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Account</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => openUpgradeSheet('starter')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15 }}
                >
                  <Ionicons name="card-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Billing</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
              </View>

              {/* Main Preferences Group */}
              <View style={{ backgroundColor: '#17171a', borderRadius: 22, overflow: 'hidden', borderWidth: 0 }}>
                <Pressable
                  onPress={() => setSettingsSub('general')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262a' }}
                >
                  <Ionicons name="color-palette-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Appearance</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => { setSettingsSub('main'); setCustomizeTab('discover'); setView('customize'); }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262a' }}
                >
                  <Ionicons name="sparkles-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Your SixMinds</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => setSettingsSub('tasks')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262a' }}
                >
                  <Ionicons name="briefcase-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Capabilities</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => setSettingsSub('notifications')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262a' }}
                >
                  <Ionicons name="notifications-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Notifications</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => setSettingsSub('history')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262a' }}
                >
                  <Ionicons name="shield-checkmark-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Privacy</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => setSettingsSub('storage')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 15 }}
                >
                  <Ionicons name="file-tray-outline" size={21} color="#e4e4e7" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Storage</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
              </View>

              {/* Plugins / Connected Apps Card */}
              <Pressable
                onPress={() => setSettingsSub('connectors')}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#17171a', borderRadius: 22, paddingHorizontal: 18, paddingVertical: 15, borderWidth: 0 }}
              >
                <Ionicons name="extension-puzzle-outline" size={21} color="#e4e4e7" />
                <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Plugins</Text>
                <Ionicons name="chevron-forward" size={18} color="#71717a" />
              </Pressable>

              {!!user?.isAdmin && (
                <Pressable
                  onPress={() => { setSettingsSub('devconsole'); refreshEval(); refreshKnowledge(); }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#17171a', borderRadius: 22, paddingHorizontal: 18, paddingVertical: 15, borderWidth: 0 }}
                >
                  <Ionicons name="construct-outline" size={21} color="#60a5fa" />
                  <Text style={{ flex: 1, fontSize: 15.5, fontWeight: '500', color: '#f4f4f5' }}>Developer Console</Text>
                  <Ionicons name="chevron-forward" size={18} color="#71717a" />
                </Pressable>
              )}

              {/* Log Out Card */}
              <Pressable
                onPress={doLogout}
                disabled={signingOut}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#17171a', borderRadius: 22, paddingHorizontal: 18, paddingVertical: 15, borderWidth: 0, opacity: signingOut ? 0.6 : 1 }}
              >
                {signingOut ? (
                  <ActivityIndicator size="small" color="#ef4444" />
                ) : (
                  <Ionicons name="log-out-outline" size={21} color="#ef4444" />
                )}
                <Text style={{ fontSize: 15.5, fontWeight: '600', color: '#ef4444' }}>
                  {signingOut ? 'Logging out…' : 'Log out'}
                </Text>
              </Pressable>
            </View>
          )}

          {settingsSub === 'general' && (
            <View style={styles.setRefGroup}>
              {settingsRow('moon-outline', 'Theme', { value: themePref, onPress: cycleTheme })}
              {settingsRow('happy-outline', 'Avatar & profile', { onPress: () => setSettingsSub('avatar') })}
              {settingsRow('person-add-outline', 'Personal Intelligence', { value: customPersona.trim() ? 'Active' : 'Default', onPress: () => setSettingsSub('intelligence') })}
              {settingsRow('flash-outline', 'Task settings', { value: defaultTaskMode, onPress: () => setSettingsSub('tasks') })}
              {settingsRow('image-outline', 'Media', { value: mediaAspect, onPress: () => setSettingsSub('media') })}
              {settingsRow('apps-outline', 'Connected apps', { onPress: () => setSettingsSub('connectors') })}
              {settingsRow('sparkles-outline', 'Memory', { value: storedMemories.length ? `${storedMemories.length} saved` : undefined, onPress: () => { refreshStoredMemories(); setSettingsSub('memory'); } })}
              {settingsRow('school-outline', 'Learning', { value: knowledgeItems.length ? `${knowledgeItems.length} taught` : undefined, onPress: () => { refreshKnowledge(); setSettingsSub('learning'); }, last: true })}
            </View>
          )}

          {settingsSub === 'memory' && (
            <View style={{ gap: 14 }}>
              <Text style={{ fontSize: 13.5, lineHeight: 19, color: uiTheme.sub, paddingHorizontal: 2 }}>
                Facts SixMinds remembered from your messages (projects, business, preferences). Delete anything you no longer want saved.
              </Text>
              {storedMemories.length === 0 ? (
                <View style={styles.setRefGroup}>
                  <Text style={{ fontSize: 14, color: uiTheme.sub, padding: 16 }}>Nothing remembered yet. Mention your project or business and it will be saved here.</Text>
                </View>
              ) : (
                <>
                  <View style={styles.setRefGroup}>
                    {storedMemories.map((fm, idx) => (
                      <View key={`${idx}-${fm.text}`} style={[styles.setRefRow, idx < storedMemories.length - 1 && styles.setRefDivider]}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.setRefRowLabel, { fontSize: 13.5, lineHeight: 18 }]}>{fm.text}</Text>
                          <Text style={{ fontSize: 11.5, color: uiTheme.sub, marginTop: 2 }}>{fm.kind || 'fact'}</Text>
                        </View>
                        <Pressable
                          hitSlop={10}
                          accessibilityLabel="Delete memory"
                          onPress={async () => { await Ai.deleteMemoryAt(idx); refreshStoredMemories(); }}
                        >
                          <Ionicons name="trash-outline" size={19} color="#f87171" />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                  <Pressable
                    onPress={async () => { await Ai.clearMemories(); refreshStoredMemories(); }}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#1d1214', borderRadius: 999, paddingVertical: 14 }}
                  >
                    <Ionicons name="trash-outline" size={17} color="#f87171" />
                    <Text style={{ fontSize: 14.5, fontWeight: '700', color: '#f87171' }}>Clear all memory</Text>
                  </Pressable>
                </>
              )}
            </View>
          )}

          {settingsSub === 'learning' && (
            <View style={{ gap: 14 }}>
              <Text style={{ fontSize: 13.5, lineHeight: 19, color: uiTheme.sub, paddingHorizontal: 2 }}>
                Teach SixMinds things it should remember for you. Personal items are only ever used for your account. Shared items stay private until an administrator verifies them — contact details, passwords and keys are never saved here.
              </Text>
              <View style={styles.setRefGroup}>
                <View style={{ padding: 16, gap: 10 }}>
                  <TextInput
                    value={teachDraft}
                    onChangeText={setTeachDraft}
                    placeholder="e.g. Learn this: our workshop venue is the Celebration Centre"
                    placeholderTextColor={uiTheme.sub}
                    multiline
                    style={[styles.authField, { minHeight: 84, textAlignVertical: 'top', backgroundColor: uiTheme.cardAlt, color: uiTheme.text, borderRadius: 16, marginTop: 0 }]}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {['personal', 'shared'].map((sc) => (
                      <Pressable key={sc} onPress={() => setTeachScope(sc)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: teachScope === sc ? '#1f3b8f' : 'rgba(255,255,255,0.08)' }}>
                        <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '600' }}>{sc === 'personal' ? 'Just for me' : 'Share with everyone'}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Pressable
                    disabled={knowledgeBusy}
                    onPress={async () => {
                      const t = teachDraft.trim();
                      if (t.length < 3) { Alert.alert('SixMinds', 'Write a short statement first.'); return; }
                      setKnowledgeBusy(true);
                      try {
                        await Ai.apiKnowledgeCreate(t, teachScope);
                        setTeachDraft(''); refreshKnowledge();
                        Alert.alert('Saved', teachScope === 'shared' ? 'Submitted for admin verification. It stays private until verified.' : 'SixMinds will remember this for you.');
                      } catch (e) { Alert.alert('Could not save', (e && e.message) || 'Is the server running and are you signed in?'); }
                      finally { setKnowledgeBusy(false); }
                    }}
                    style={[styles.primaryBtn, knowledgeBusy && { opacity: 0.6 }]}
                  >
                    <Text style={styles.primaryBtnTxt}>{knowledgeBusy ? 'Saving…' : 'Teach SixMinds'}</Text>
                  </Pressable>
                </View>
              </View>
              {knowledgeItems.length === 0 ? (
                <View style={styles.setRefGroup}>
                  <Text style={{ fontSize: 14, color: uiTheme.sub, padding: 16 }}>Nothing taught yet. Use the box above, praise/correct answers with 👍/👎, or say “Remember this: …” in chat.</Text>
                </View>
              ) : (
                <View style={styles.setRefGroup}>
                  {knowledgeItems.map((k, idx) => (
                    <View key={k.id} style={[styles.setRefRow, idx < knowledgeItems.length - 1 && styles.setRefDivider]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.setRefRowLabel, { fontSize: 13.5, lineHeight: 18 }]}>{k.originalText}</Text>
                        <Text style={{ fontSize: 11.5, color: uiTheme.sub, marginTop: 2 }}>{`${k.category} · ${k.scope} · ${k.verificationStatus}${k.version > 1 ? ` · v${k.version}` : ''}${k.useCount ? ` · used ${k.useCount}×` : ''}`}</Text>
                      </View>
                      {!!user?.isAdmin && k.verificationStatus === 'pending_review' && (
                        <>
                          <Pressable hitSlop={8} accessibilityLabel="Verify shared knowledge" onPress={async () => { try { await Ai.apiKnowledgeVerify(k.id, 'verified'); refreshKnowledge(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not verify.'); } }}>
                            <Ionicons name="checkmark-circle-outline" size={20} color="#4ade80" />
                          </Pressable>
                          <Pressable hitSlop={8} accessibilityLabel="Reject shared knowledge" onPress={async () => { try { await Ai.apiKnowledgeVerify(k.id, 'rejected'); refreshKnowledge(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not reject.'); } }}>
                            <Ionicons name="close-circle-outline" size={20} color="#f87171" />
                          </Pressable>
                        </>
                      )}
                      <Pressable hitSlop={10} accessibilityLabel="Delete knowledge" onPress={async () => { try { await Ai.apiKnowledgeDelete(k.id); refreshKnowledge(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not delete.'); } }}>
                        <Ionicons name="trash-outline" size={19} color="#f87171" />
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
              <Text style={{ fontSize: 12, lineHeight: 17, color: uiTheme.sub, paddingHorizontal: 2 }}>
On-device Memory is separate and never leaves this phone. Server learning stores only statements without contact details or secrets, and corrections replace older entries instead of duplicating them. <Text style={{ color: '#60a5fa', fontWeight: '600' }}>Knowledge automatically appears in all your chats</Text>.
</Text>
            </View>
          )}

          {settingsSub === 'devconsole' && (() => {
            const totalKnowledge = evalReport ? Object.values(evalReport.counts.knowledgeByScope || {}).reduce((a, b) => a + b, 0) : 0;
            const pendingShared = knowledgeItems.filter((k) => k.scope === 'shared' && k.verificationStatus === 'pending_review');
            const taskBtn = (label, color) => ({ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: color });
            return (
              <View style={{ gap: 14 }}>
                <Text style={{ fontSize: 13.5, lineHeight: 19, color: uiTheme.sub, paddingHorizontal: 2 }}>
                  Learning progress (knowledge, corrections, feedback) is shown separately from software improvements (tasks). Tasks are proposals from real feedback patterns — nothing changes in the app until a developer builds and ships it.
                </Text>
                {!!evalErr && (
                  <View style={styles.setRefGroup}>
                    <Text style={{ fontSize: 14, color: '#f87171', padding: 16 }}>{evalErr}</Text>
                  </View>
                )}
                {evalBusy && !evalReport ? <ActivityIndicator size="small" color="#60a5fa" /> : null}
                {!!adminOverview && (
                  <View style={styles.setRefGroup}>
                    <View style={{ padding: 16, gap: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 14.5, fontWeight: '700', color: uiTheme.text }}>Platform health & AI spend</Text>
                        <Text style={{ fontSize: 12, fontWeight: '700', color: adminOverview.budget?.killSwitchActive ? '#f87171' : '#4ade80' }}>
                          {adminOverview.budget?.killSwitchActive ? 'KILL SWITCH ON' : 'AI ACTIVE'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 13, color: uiTheme.sub }}>
                        {`Users: ${adminOverview.totalUsers} · Requests today: ${adminOverview.requestsToday} · Month requests: ${adminOverview.tokensMonth?.requests || 0}`}
                      </Text>
                      <Text style={{ fontSize: 13, color: uiTheme.sub }}>
                        {`Spend (${adminOverview.monthKey}): $${Number(adminOverview.budget?.spentMonthUsd || 0).toFixed(4)} / $${Number(adminOverview.budget?.globalBudgetUsd || 0).toFixed(2)} (${adminOverview.budget?.budgetUsedPercent || 0}%)`}
                      </Text>
                      <Text style={{ fontSize: 12.5, color: uiTheme.sub }}>
                        {`Tokens: ${(adminOverview.tokensMonth?.inputTokens || 0).toLocaleString()} in · ${(adminOverview.tokensMonth?.outputTokens || 0).toLocaleString()} out`}
                      </Text>
                      {adminAlerts.length > 0 && (
                        <Text style={{ fontSize: 12.5, color: '#fbbf24' }}>
                          {`Latest alert: ${adminAlerts[0].threshold_pct}% budget threshold reached ($${Number(adminAlerts[0].spent_usd || 0).toFixed(4)})`}
                        </Text>
                      )}
                      <Pressable
                        disabled={adminBusy}
                        onPress={() => {
                          const next = !adminOverview.budget?.killSwitchActive;
                          Alert.alert(
                            next ? 'Enable AI Kill Switch?' : 'Disable AI Kill Switch?',
                            next ? 'All AI chat, image, and generation requests will be paused immediately.' : 'AI requests will resume for all users.',
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: next ? 'Pause AI' : 'Resume AI',
                                style: next ? 'destructive' : 'default',
                                onPress: async () => {
                                  setAdminBusy(true);
                                  try {
                                    await Ai.apiAdminKillSwitch(next);
                                    await refreshEval();
                                  } catch (e) { Alert.alert('Admin', (e && e.message) || 'Could not update kill switch.'); }
                                  finally { setAdminBusy(false); }
                                },
                              },
                            ]
                          );
                        }}
                        style={{
                          marginTop: 4,
                          borderRadius: 999,
                          paddingVertical: 10,
                          alignItems: 'center',
                          backgroundColor: adminOverview.budget?.killSwitchActive ? '#22c55e' : 'rgba(248,113,113,0.18)',
                          borderWidth: 1,
                          borderColor: adminOverview.budget?.killSwitchActive ? '#22c55e' : 'rgba(248,113,113,0.45)',
                          opacity: adminBusy ? 0.6 : 1,
                        }}
                      >
                        <Text style={{ fontSize: 13.5, fontWeight: '700', color: adminOverview.budget?.killSwitchActive ? '#000' : '#f87171' }}>
                          {adminOverview.budget?.killSwitchActive ? 'Resume AI traffic' : 'Emergency kill switch'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
                {!!evalReport && (
                  <>
                    <View style={styles.setRefGroup}>
                      <View style={{ padding: 16, gap: 6 }}>
                        <Text style={{ fontSize: 14.5, fontWeight: '700', color: uiTheme.text }}>Learning activity</Text>
                        <Text style={{ fontSize: 13, color: uiTheme.sub }}>{`Knowledge entries: ${totalKnowledge} · Corrections: ${evalReport.counts.corrections} · Pending shared reviews: ${evalReport.counts.pendingShared}`}</Text>
                        <Text style={{ fontSize: 13, color: uiTheme.sub }}>{`Feedback: ${evalReport.counts.feedbackPositive} positive · ${evalReport.counts.feedbackNegative} negative · ${evalReport.counts.feedbackProblems} reported problems`}</Text>
                        <Text style={{ fontSize: 13, color: uiTheme.sub }}>{`Improvement tasks: ${evalReport.counts.tasksByStatus.proposed || 0} proposed · ${evalReport.counts.tasksByStatus.approved || 0} approved · ${evalReport.counts.tasksByStatus.done || 0} done`}</Text>
                      </View>
                    </View>
                    <Pressable
                      disabled={evalBusy}
                      onPress={async () => {
                        setEvalBusy(true);
                        try {
                          const r = await Ai.apiEvalSession();
                          Alert.alert('Improvement session', r.created.length ? `${r.created.length} new task(s) proposed from recurring patterns.` : 'No new tasks — existing proposals already cover the current patterns.');
                        } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Session failed.'); }
                        finally { setEvalBusy(false); refreshEval(); }
                      }}
                      style={[styles.primaryBtn, evalBusy && { opacity: 0.6 }]}
                    >
                      <Text style={styles.primaryBtnTxt}>{evalBusy ? 'Running…' : 'Run improvement session'}</Text>
                    </Pressable>
                    <Text style={[styles.setSectionTitle, { color: uiTheme.text }]}>Detected weaknesses</Text>
                    {evalReport.weaknesses.length === 0 ? (
                      <View style={styles.setRefGroup}><Text style={{ fontSize: 14, color: uiTheme.sub, padding: 16 }}>No recurring weaknesses detected yet. They appear after repeated negative feedback, corrections or problem reports (a single rating never creates a task).</Text></View>
                    ) : evalReport.weaknesses.map((w) => (
                      <View key={w.key} style={styles.setRefGroup}>
                        <View style={{ padding: 16, gap: 6 }}>
                          <Text style={{ fontSize: 14.5, fontWeight: '700', color: uiTheme.text }}>{w.label}</Text>
                          <Text style={{ fontSize: 12.5, color: uiTheme.sub }}>{`Evidence: ${w.evidenceCount} event(s)`}</Text>
                          <Text style={{ fontSize: 13, lineHeight: 18, color: uiTheme.text }}>{`Likely cause: ${w.likelyCause}`}</Text>
                          <Text style={{ fontSize: 13, lineHeight: 18, color: uiTheme.text }}>{`Proposed improvement: ${w.proposedImprovement}`}</Text>
                          <Text style={{ fontSize: 12.5, lineHeight: 17, color: uiTheme.sub }}>{`Testing: ${w.testingRequirements}`}</Text>
                          {(w.examples || []).map((ex, i) => (
                            <Text key={i} style={{ fontSize: 12.5, lineHeight: 17, color: uiTheme.sub }}>{`“${ex}”`}</Text>
                          ))}
                        </View>
                      </View>
                    ))}
                    <Text style={[styles.setSectionTitle, { color: uiTheme.text }]}>Improvement tasks</Text>
                    {evalTasks.length === 0 ? (
                      <View style={styles.setRefGroup}><Text style={{ fontSize: 14, color: uiTheme.sub, padding: 16 }}>No tasks yet. Run an improvement session after recurring patterns appear.</Text></View>
                    ) : evalTasks.map((t) => (
                      <View key={t.id} style={styles.setRefGroup}>
                        <View style={{ padding: 16, gap: 8 }}>
                          <Text style={{ fontSize: 14, fontWeight: '600', color: uiTheme.text }}>{t.title}</Text>
                          <Text style={{ fontSize: 12.5, color: uiTheme.sub }}>{`${t.weaknessKey} · ${t.status}`}</Text>
                          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                            {t.status === 'proposed' && (
                              <Pressable onPress={async () => { try { await Ai.apiEvalTaskStatus(t.id, 'approved'); refreshEval(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not approve.'); } }} style={taskBtn('Approve', 'rgba(74,222,128,0.18)')}>
                                <Text style={{ color: '#4ade80', fontSize: 13, fontWeight: '700' }}>Approve</Text>
                              </Pressable>
                            )}
                            {t.status === 'approved' && (
                              <Pressable onPress={async () => { try { await Ai.apiEvalTaskStatus(t.id, 'done'); refreshEval(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not update.'); } }} style={taskBtn('Done', 'rgba(96,165,250,0.18)')}>
                                <Text style={{ color: '#60a5fa', fontSize: 13, fontWeight: '700' }}>Mark done</Text>
                              </Pressable>
                            )}
                            {(t.status === 'proposed' || t.status === 'approved') && (
                              <Pressable onPress={async () => { try { await Ai.apiEvalTaskStatus(t.id, 'rejected'); refreshEval(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not reject.'); } }} style={taskBtn('Reject', 'rgba(248,113,113,0.18)')}>
                                <Text style={{ color: '#f87171', fontSize: 13, fontWeight: '700' }}>Reject</Text>
                              </Pressable>
                            )}
                          </View>
                        </View>
                      </View>
                    ))}
                    <Text style={[styles.setSectionTitle, { color: uiTheme.text }]}>Shared knowledge awaiting verification</Text>
                    {pendingShared.length === 0 ? (
                      <View style={styles.setRefGroup}><Text style={{ fontSize: 14, color: uiTheme.sub, padding: 16 }}>None awaiting verification.</Text></View>
                    ) : pendingShared.map((k) => (
                      <View key={k.id} style={styles.setRefGroup}>
                        <View style={{ padding: 16, gap: 8 }}>
                          <Text style={{ fontSize: 13.5, lineHeight: 18, color: uiTheme.text }}>{k.originalText}</Text>
                          <Text style={{ fontSize: 12, color: uiTheme.sub }}>{`${k.category} · submitted by user #${k.userId}`}</Text>
                          <View style={{ flexDirection: 'row', gap: 8 }}>
                            <Pressable onPress={async () => { try { await Ai.apiKnowledgeVerify(k.id, 'verified'); refreshKnowledge(); refreshEval(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not verify.'); } }} style={taskBtn('Verify', 'rgba(74,222,128,0.18)')}>
                              <Text style={{ color: '#4ade80', fontSize: 13, fontWeight: '700' }}>Verify</Text>
                            </Pressable>
                            <Pressable onPress={async () => { try { await Ai.apiKnowledgeVerify(k.id, 'rejected'); refreshKnowledge(); refreshEval(); } catch (e) { Alert.alert('SixMinds', (e && e.message) || 'Could not reject.'); } }} style={taskBtn('Reject', 'rgba(248,113,113,0.18)')}>
                              <Text style={{ color: '#f87171', fontSize: 13, fontWeight: '700' }}>Reject</Text>
                            </Pressable>
                          </View>
                        </View>
                      </View>
                    ))}
                  </>
                )}
              </View>
            );
          })()}

          {settingsSub === 'storage' && (() => {
            const plan = String(usage?.plan || 'free').toLowerCase();
            const fallbackLimitGb = (plan === 'premium' || plan === 'studio') ? 100 : (plan === 'pro' || plan === 'creator') ? 20 : 2;
            const fallbackLimitBytes = fallbackLimitGb * 1024 * 1024 * 1024;
            const convBytesLocal = JSON.stringify(conversations || []).length;
            const nbBytesLocal = JSON.stringify(notebooks || []).length;
            const usedBytes = storageInfo?.usedBytes ?? (convBytesLocal + nbBytesLocal);
            const limitBytes = storageInfo?.limitBytes ?? fallbackLimitBytes;
            const limitGb = storageInfo?.limitGb ?? fallbackLimitGb;
            const pct = Math.min(100, Math.round((usedBytes / limitBytes) * 1000) / 10);
            const barColor = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#3b82f6';
            const convBytes = storageInfo?.breakdown?.conversations?.bytes ?? convBytesLocal;
            const nbBytes = storageInfo?.breakdown?.notebooks?.bytes ?? nbBytesLocal;
            const mediaBytes = storageInfo?.breakdown?.media?.bytes ?? 0;
            return (
              <View style={{ gap: 14 }}>
                <View style={styles.storageHeroCard}>
                  <LinearGradient colors={chartGradient} locations={chartGradientLocs} style={StyleSheet.absoluteFill} pointerEvents="none" />
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <Text style={styles.storageBigNum}>{fmtBytes(usedBytes)}</Text>
                    <Text style={styles.storageLimitTxt}>{`of ${limitGb} GB`}</Text>
                  </View>
                  <View style={styles.storageTrack}>
                    <View style={[styles.storageFill, { width: `${Math.max(pct, usedBytes > 0 ? 2 : 0)}%`, backgroundColor: barColor }]} />
                  </View>
                  <Text style={styles.storageSubTxt}>
                    {`${pct}% used · ${usage?.planLabel || 'Free'} plan (${limitGb} GB cloud limit)`}
                  </Text>
                </View>

                <View style={styles.setRefGroup}>
                  <View style={[styles.setRefRow, styles.setRefDivider]}>
                    <Ionicons name="chatbubbles-outline" size={21} color="#60a5fa" style={styles.setRefIcon} />
                    <Text style={styles.setRefRowLabel}>Conversations</Text>
                    <Text style={styles.setRefRowValue}>{`${conversations.length} · ${fmtBytes(convBytes)}`}</Text>
                  </View>
                  <View style={[styles.setRefRow, styles.setRefDivider]}>
                    <Ionicons name="journal-outline" size={21} color="#a78bfa" style={styles.setRefIcon} />
                    <Text style={styles.setRefRowLabel}>Notebooks</Text>
                    <Text style={styles.setRefRowValue}>{`${notebooks.length} · ${fmtBytes(nbBytes)}`}</Text>
                  </View>
                  <View style={styles.setRefRow}>
                    <Ionicons name="images-outline" size={21} color="#34d399" style={styles.setRefIcon} />
                    <Text style={styles.setRefRowLabel}>Library & profile</Text>
                    <Text style={styles.setRefRowValue}>{fmtBytes(mediaBytes)}</Text>
                  </View>
                </View>

                <Pressable
                  style={styles.storageUpgradeBtn}
                  onPress={() => openUpgradeSheet('pro')}
                >
                  <Ionicons name="sparkles" size={18} color="#000000" />
                  <Text style={styles.storageUpgradeTxt}>
                    {(plan === 'free' || plan === 'starter') ? 'Upgrade for 20 GB / 100 GB storage' : 'Manage storage plan'}
                  </Text>
                </Pressable>

                {conversations.length > 0 && (
                  <Pressable style={styles.storageClearBtn} onPress={clearConversationHistory}>
                    <Ionicons name="trash-outline" size={18} color="#f87171" />
                    <Text style={styles.storageClearTxt}>Clear chat history</Text>
                  </Pressable>
                )}
              </View>
            );
          })()}

          {settingsSub === 'notifications' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Alerts & updates</Text>
              <Text style={styles.fieldValue}>Get notified when your upgrade completes, daily message quota resets, or a long generation finishes.</Text>
              <Pressable
                style={[notificationsEnabled ? styles.primaryBtn : styles.ghostBtn, { marginTop: 18 }]}
                onPress={() => {
                  const next = !notificationsEnabled;
                  setNotificationsEnabled(next);
                  persistSettings({ notificationsEnabled: next });
                }}
              >
                <Text style={notificationsEnabled ? styles.primaryBtnTxt : styles.ghostBtnTxt}>
                  {notificationsEnabled ? 'Notifications: ON (tap to turn off)' : 'Notifications: OFF (tap to turn on)'}
                </Text>
              </Pressable>
            </View>
          )}

          {settingsSub === 'intelligence' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Custom instructions</Text>
              <Text style={styles.fieldValue}>Tell SixMinds your role, preferred tone, or how you want answers formatted. Saved on your device.</Text>
              <TextInput
                value={customPersona}
                onChangeText={setCustomPersona}
                placeholder="e.g. Keep answers concise, use TypeScript examples, and explain trade-offs clearly."
                placeholderTextColor="#71717a"
                multiline
                style={[styles.authField, { minHeight: 110, borderRadius: 20, textAlignVertical: 'top', marginTop: 14 }]}
              />
              <Pressable
                style={[styles.primaryBtn, { marginTop: 16 }]}
                onPress={() => {
                  persistSettings({ customPersona: customPersona.trim() });
                  Alert.alert('Saved', 'Your Personal Intelligence preferences have been saved.');
                }}
              >
                <Text style={styles.primaryBtnTxt}>Save instructions</Text>
              </Pressable>
            </View>
          )}

          {settingsSub === 'avatar' && (
            <View style={styles.settingsCard}>
              <View style={{ alignItems: 'center', marginBottom: 18 }}>
                <UserAvatar name={user?.name || 'SixMinds'} size={76} color={avatarColor} uri={avatarUri} />
                <Text style={[styles.settingsName, { marginTop: 12 }]}>{user?.name || 'Guest user'}</Text>
              </View>
              <Pressable style={[styles.primaryBtn, { marginBottom: 10, paddingVertical: 14 }]} onPress={pickAvatarPhoto}>
                <Text style={styles.primaryBtnTxt}>{avatarUri ? 'Change profile photo' : 'Upload profile photo'}</Text>
              </Pressable>
              {avatarUri ? (
                <Pressable style={[styles.ghostBtn, { marginBottom: 16, paddingVertical: 12 }]} onPress={() => {
                  setAvatarUri(null);
                  persistSettings({ avatarUri: null });
                  if (Ai.getToken()) {
                    fetch(`${Ai.getBaseUrl()}/api/user/avatar`, { method: 'DELETE', headers: { 'X-Auth-Token': Ai.getToken() } }).catch(() => {});
                  }
                }}>
                  <Text style={styles.ghostBtnTxt}>Use SixMinds logo instead</Text>
                </Pressable>
              ) : null}
              <Text style={[styles.fieldLabel, { marginTop: 6 }]}>Choose avatar accent</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {avatarPalette.map((item) => {
                  const active = avatarColor === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => { setAvatarColor(item.id); persistSettings({ avatarColor: item.id }); }}
                      style={[styles.methodChip, { flexDirection: 'row', alignItems: 'center', gap: 8 }, active && { backgroundColor: '#ffffff' }]}
                    >
                      <View style={{ width: 14, height: 14, borderRadius: 99, backgroundColor: item.id }} />
                      <Text style={[styles.methodChipTxt, active && { color: '#000' }]}>{item.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {settingsSub === 'tasks' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Default Task tab mode</Text>
              <Text style={styles.fieldValue}>Choose which mode opens automatically when you toggle from Chat to Task on the home screen.</Text>
              <View style={[styles.methodRow, { marginTop: 16 }]}>
                {MODES.map((m) => {
                  const active = defaultTaskMode === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      onPress={() => { setDefaultTaskMode(m.id); persistSettings({ defaultTaskMode: m.id }); }}
                      style={[styles.methodChip, active && styles.methodChipActive]}
                    >
                      <Text style={[styles.methodChipTxt, { textTransform: 'capitalize' }, active && { color: '#000' }]}>{m.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {settingsSub === 'voice' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Voice playback</Text>
              <Pressable
                style={[autoSpeakReplies ? styles.primaryBtn : styles.ghostBtn, { marginTop: 8 }]}
                onPress={() => {
                  const next = !autoSpeakReplies;
                  setAutoSpeakReplies(next);
                  persistSettings({ autoSpeakReplies: next });
                }}
              >
                <Text style={autoSpeakReplies ? styles.primaryBtnTxt : styles.ghostBtnTxt}>
                  {autoSpeakReplies ? 'Auto-read replies: ON' : 'Auto-read replies: OFF'}
                </Text>
              </Pressable>
              <Text style={styles.fieldLabel}>Speech speed</Text>
              <View style={styles.methodRow}>
                {[0.85, 1.0, 1.2].map((rate) => {
                  const active = Math.abs(speechRate - rate) < 0.01;
                  return (
                    <Pressable
                      key={rate}
                      onPress={() => { setSpeechRate(rate); persistSettings({ speechRate: rate }); }}
                      style={[styles.methodChip, active && styles.methodChipActive]}
                    >
                      <Text style={[styles.methodChipTxt, active && { color: '#000' }]}>{`${rate}x`}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Pressable style={[styles.ghostBtn, { marginTop: 18 }]} onPress={() => { setSettingsSub('main'); setView('voice'); }}>
                <Text style={styles.ghostBtnTxt}>Open Voice mode</Text>
              </Pressable>
            </View>
          )}

          {settingsSub === 'media' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Default image aspect ratio</Text>
              <Text style={styles.fieldValue}>Used as your default preference when generating images (Free plan: up to 3 images/day).</Text>
              <View style={[styles.methodRow, { marginTop: 14 }]}>
                {['Square (1:1)', 'Portrait (4:5)', 'Landscape (16:9)'].map((opt) => {
                  const active = mediaAspect === opt;
                  return (
                    <Pressable
                      key={opt}
                      onPress={() => { setMediaAspect(opt); persistSettings({ mediaAspect: opt }); }}
                      style={[styles.methodChip, active && styles.methodChipActive]}
                    >
                      <Text style={[styles.methodChipTxt, active && { color: '#000' }]}>{opt}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {settingsSub === 'history' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Saved conversations</Text>
              <Text style={styles.fieldValue}>{`${conversations.length} conversation${conversations.length === 1 ? '' : 's'} stored locally on this device.`}</Text>
              <Pressable style={[styles.ghostBtn, { marginTop: 16 }]} onPress={() => { setSettingsSub('main'); setView('home'); setDrawerOpen(true); }}>
                <Text style={styles.ghostBtnTxt}>Browse chat history</Text>
              </Pressable>
              {conversations.length > 0 && (
                <Pressable style={[styles.ghostBtn, { marginTop: 10, backgroundColor: '#2a1619' }]} onPress={clearConversationHistory}>
                  <Text style={[styles.ghostBtnTxt, { color: '#f87171' }]}>Clear all history</Text>
                </Pressable>
              )}
            </View>
          )}

          {settingsSub === 'account' && (
            <View style={styles.settingsCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <UserAvatar name={user?.name || 'SixMinds'} size={44} color={avatarColor} uri={avatarUri} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingsName}>{user ? (user.name || user.email) : 'Not signed in'}</Text>
                  <Text style={styles.settingsSub} numberOfLines={1}>{user ? `${user.email} · ${usageLine}` : 'Sign in to sync your plan'}</Text>
                </View>
              </View>
              {user ? (
                <Pressable
                  style={[styles.signOutBtn, signingOut && { opacity: 0.6 }]}
                  onPress={doLogout}
                  disabled={signingOut}
                >
                  {signingOut ? (
                    <ActivityIndicator size="small" color="#f87171" />
                  ) : (
                    <Ionicons name="log-out-outline" size={18} color="#f87171" />
                  )}
                  <Text style={styles.signOutBtnTxt}>{signingOut ? 'Signing out…' : 'Sign out'}</Text>
                </Pressable>
              ) : (
                <Pressable style={[styles.primaryBtn, { marginTop: 16 }]} onPress={() => setView('auth')}>
                  <Text style={styles.primaryBtnTxt}>Sign in / Create account</Text>
                </Pressable>
              )}
              <Pressable style={[styles.primaryBtn, { marginTop: 12 }]} onPress={() => openUpgradeSheet('pro')}>
                <Text style={styles.primaryBtnTxt}>Upgrade plan</Text>
              </Pressable>
            </View>
          )}

          {settingsSub === 'server' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Server</Text>
              <Text style={styles.fieldValue}>
                {serverStatus === 'online'
                  ? `Connected · ${Ai.getBaseUrl()}`
                  : serverStatus === 'searching'
                    ? 'Looking for SixMinds on your Wi-Fi…'
                    : serverStatus === 'offline'
                      ? 'Not found on this Wi-Fi yet.'
                      : Ai.getBaseUrl()}
              </Text>
              <Pressable style={[styles.primaryBtn, { marginTop: 12, paddingVertical: 14 }]} onPress={findServer}>
                <Text style={styles.primaryBtnTxt}>{serverStatus === 'searching' ? 'Searching…' : 'Find server automatically'}</Text>
              </Pressable>
              <TextInput
                value={baseUrl}
                onChangeText={setBaseUrl}
                placeholder="Manual address (optional)"
                placeholderTextColor="#8b909a"
                style={[styles.authField, { marginTop: 12 }]}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onSubmitEditing={saveServerUrl}
              />
              <Pressable style={[styles.ghostBtn, { marginTop: 10, paddingVertical: 14 }]} onPress={saveServerUrl}>
                <Text style={styles.ghostBtnTxt}>Use this address</Text>
              </Pressable>
              <Text style={styles.fieldLabel}>Chat model</Text>
              <Text style={styles.fieldValue}>Bluebrands AI · images auto-routed per task</Text>
              <Text style={styles.fieldLabel}>Voice input</Text>
              <Text style={styles.fieldValue}>
                {srAvailable ? 'Speech recognition available on this device.' : 'Not available in Expo Go — type or use your keyboard mic on the voice screen.'}
              </Text>
              {!!settingsMsg && <Text style={styles.settingsMsg}>{settingsMsg}</Text>}
              <Pressable style={[styles.ghostBtn, { marginTop: 18 }]} onPress={testConnection}>
                <Text style={styles.ghostBtnTxt}>Test connection</Text>
              </Pressable>
            </View>
          )}

          {settingsSub === 'connectors' && (
            <View style={styles.settingsCard}>
              <Text style={[styles.fieldLabel, { marginTop: 0 }]}>Connected apps</Text>
              <Text style={styles.fieldValue}>Link the tools you use so SixMinds can work with your services.</Text>
              <Pressable onPress={() => { setSettingsSub('main'); setCustomizeTab('discover'); setView('customize'); }} style={[styles.ghostBtn, { marginTop: 10, marginBottom: 6 }]}>
                <Text style={styles.ghostBtnTxt}>Open Customize gallery</Text>
              </Pressable>
              {!user ? <Text style={[styles.fieldHint, { color: '#fbbf24' }]}>Sign in to connect third-party accounts.</Text> : (
                <>
                  {connectorsBusy ? <ActivityIndicator color="#ffffff" style={{ marginVertical: 18 }} /> : null}
                  {connectors.filter((c) => c.type !== 'custom').map((c) => {
                    const brand = getBrand(c.id, false);
                    return (
                    <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)', gap: 12 }}>
                      <View style={{ width: 42, height: 42, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
                        <LinearGradient colors={brand.bg} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                        <Ionicons name={brand.icon || c.icon || 'apps'} size={21} color={brand.iconColor || '#ffffff'} />
                      </View>
                      <View style={{ flex: 1 }}><Text style={styles.settingsName}>{c.name}</Text><Text style={styles.settingsSub}>{c.connected ? 'Connected' : (c.configured ? 'Ready' : 'Needs server OAuth setup')}</Text></View>
                      <Pressable disabled={!c.connected && !c.configured} onPress={() => c.connected ? disconnectProvider(c.id) : connectProvider(c.id)} style={{ backgroundColor: c.connected ? '#27272a' : '#ffffff', borderRadius: 30, paddingHorizontal: 14, paddingVertical: 8, opacity: (!c.connected && !c.configured) ? 0.45 : 1 }}><Text style={{ color: c.connected ? '#ffffff' : '#000000', fontWeight: '700', fontSize: 12 }}>{c.connected ? 'Disconnect' : c.configured ? 'Connect' : 'Unavailable'}</Text></Pressable>
                    </View>
                    );
                  })}
                  <Pressable onPress={loadConnectors} style={[styles.ghostBtn, { marginTop: 12 }]}><Text style={styles.ghostBtnTxt}>Refresh connections</Text></Pressable>
                </>
              )}
              <Text style={styles.fieldLabel}>Custom MCP server</Text>
              <TextInput value={customConnectorName} onChangeText={setCustomConnectorName} placeholder="Connection name" placeholderTextColor="#888" style={[styles.authField, { marginTop: 8 }]} />
              <TextInput value={customConnectorUrl} onChangeText={setCustomConnectorUrl} placeholder="https://your-mcp-server.example.com" placeholderTextColor="#888" autoCapitalize="none" autoCorrect={false} keyboardType="url" style={[styles.authField, { marginTop: 9 }]} />
              <Pressable onPress={addCustomConnector} disabled={!user} style={[styles.ghostBtn, { marginTop: 10, opacity: user ? 1 : 0.45 }]}><Text style={styles.ghostBtnTxt}>Add custom connection</Text></Pressable>
              {!!connectorNotice && <Text style={styles.settingsMsg}>{connectorNotice}</Text>}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  };

  // OpenCode-style session sidebar.
  const renderDrawer = () => {
    const q = drawerQuery.trim().toLowerCase();
    let filtered = conversations;
    if (drawerFilter === 'archived') {
      filtered = filtered.filter((c) => !!c.archived);
    } else {
      filtered = filtered.filter((c) => !c.archived);
      if (drawerFilter === 'images') {
        filtered = filtered.filter((c) => (c.messages || []).some((m) => m.attachmentUri || (m.images && m.images.length)));
      } else if (drawerFilter === 'docs') {
        filtered = filtered.filter((c) => (c.messages || []).some((m) => /```|#{1,3}\s+/.test(String(m.text || ''))));
      }
    }
    if (q) {
      filtered = filtered.filter((c) =>
        String(c.title || '').toLowerCase().includes(q)
        || (c.messages || []).some((m) => String(m.text || '').toLowerCase().includes(q))
      );
    }
    const navItems = [
      { icon: 'grid-outline', label: 'Library', onPress: () => { setDrawerOpen(false); setView('library'); } },
      { icon: 'extension-puzzle-outline', label: 'Customize', onPress: () => { setDrawerOpen(false); setCustomizeTab('discover'); setView('customize'); } },
      { icon: 'construct-outline', label: 'Business', onPress: () => { setDrawerOpen(false); setView('business'); } },
      { icon: 'school-outline', label: 'Teacher Studio', onPress: () => { setDrawerOpen(false); setView('edu'); } },
      { icon: 'ellipsis-horizontal', label: 'More', onPress: () => { setDrawerOpen(false); setSettingsSub('main'); setView('settings'); } },
    ];
    return (
      <Modal
        visible={drawerOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => { setDrawerSearchOpen(false); setDrawerOpen(false); }}
      >
        <View style={styles.refDrawerRoot}>
        <SafeAreaView {...drawerClosePan.panHandlers} style={styles.refDrawerRoot} edges={['top', 'left', 'right', 'bottom']}>
          <View style={styles.refDrawerHeader}>
            <Text style={styles.refDrawerBrand}>SixMinds</Text>
            <View style={{ flex: 1 }} />
            <View style={styles.topCapsule}>
              <Pressable onPress={() => setDrawerSearchOpen((v) => !v)} hitSlop={8} style={styles.capsuleIcon} accessibilityLabel="Search chats">
                <Ionicons name="search-outline" size={24} color="#f4f4f5" />
              </Pressable>
              <Pressable onPress={() => { setDrawerSearchOpen(false); setDrawerOpen(false); }} hitSlop={8} style={styles.capsuleIcon} accessibilityLabel="Close menu">
                <Ionicons name="close-outline" size={27} color="#f4f4f5" />
              </Pressable>
            </View>
          </View>

          {drawerSearchOpen && (
            <View style={styles.refDrawerSearchBox}>
              <Ionicons name="search-outline" size={18} color="#a1a1aa" />
              <TextInput
                value={drawerQuery}
                onChangeText={setDrawerQuery}
                placeholder="Search chats…"
                placeholderTextColor="#71717a"
                style={styles.refDrawerSearchInput}
                autoFocus
              />
              {!!drawerQuery && (
                <Pressable onPress={() => setDrawerQuery('')} hitSlop={8}>
                  <Ionicons name="close-circle" size={18} color="#71717a" />
                </Pressable>
              )}
            </View>
          )}

          <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.refDrawerScroll} keyboardShouldPersistTaps="handled">
            <View style={{ gap: 6, marginBottom: 22 }}>
              {navItems.map((item) => (
                <Pressable key={item.label} onPress={item.onPress} style={styles.refNavRow}>
                  <Ionicons name={item.icon} size={26} color="#f4f4f5" style={{ width: 40 }} />
                  <Text style={styles.refNavLabel}>{item.label}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.refSectionLabel}>Notebooks</Text>
            <View style={{ gap: 4, marginBottom: 22 }}>
              <Pressable onPress={() => { setDrawerOpen(false); setNbMode('create'); setView('notebooks'); }} style={styles.refNavRow}>
                <Ionicons name="add" size={28} color="#f4f4f5" style={{ width: 40 }} />
                <Text style={styles.refNavLabel}>New notebook</Text>
              </Pressable>
              {notebooks.map((nb) => (
                <Pressable
                  key={nb.id}
                  onPress={() => {
                    setDrawerOpen(false);
                    setActiveNotebookId(nb.id);
                    setNbInstrDraft(nb.instructions || '');
                    setNbSourceDraft('');
                    setNbMode('detail');
                    setView('notebooks');
                  }}
                  onLongPress={() => openNotebookActions(nb)}
                  delayLongPress={320}
                  style={styles.refNavRow}
                >
                  {nb.pinned
                    ? <View style={{ width: 40, alignItems: 'center' }}><PinIcon size={21} /></View>
                    : <Ionicons name="journal-outline" size={22} color="#e4e4e7" style={{ width: 40 }} />}
                  <Text style={styles.refNavLabel} numberOfLines={1}>{nb.title}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.refAllHeader}>
              <Text style={styles.refSectionLabel}>
                {drawerFilter === 'all' ? 'All' : drawerFilter === 'images' ? 'Images only' : drawerFilter === 'docs' ? 'Docs & code' : 'Archived'}
              </Text>
              <Pressable
                onPress={() => setDrawerFilter((f) => (f === 'all' ? 'images' : f === 'images' ? 'docs' : f === 'docs' ? 'archived' : 'all'))}
                hitSlop={12}
                accessibilityLabel="Filter conversations"
              >
                <Ionicons name="funnel-outline" size={20} color={drawerFilter === 'all' ? '#a1a1aa' : '#60a5fa'} />
              </Pressable>
            </View>

            {filtered.length === 0 ? (
              <Text style={styles.refDrawerEmpty}>{q ? 'No chats match your search.' : 'No chats yet — start a conversation.'}</Text>
            ) : (
              filtered.map((c) => {
                const isActive = c.id === activeId;
                const isBusy = !!busyMap[c.id];
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => openConv(c.id)}
                    onLongPress={() => openConversationActions(c)}
                    style={[styles.refConvRow, isActive && styles.refConvRowActive]}
                  >
                    <Text style={[styles.refConvTitle, { flex: 1 }, isActive && { color: '#ffffff' }]} numberOfLines={1}>
                      {c.title || 'New chat'}
                    </Text>
                    {!!c.pinned && <PinIcon size={15} />}
                    {isBusy ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>

          <View style={styles.refDrawerBottom}>
            <Pressable
              onPress={() => { setDrawerOpen(false); setSettingsSub('main'); setView('settings'); }}
              style={styles.refGearBtn}
              accessibilityLabel="Settings"
            >
              <Ionicons name="settings-outline" size={26} color="#f4f4f5" />
            </Pressable>
            <Pressable
              onPress={() => { setDrawerOpen(false); openUpgradeSheet('pro'); }}
              style={styles.refUpgradePill}
              accessibilityLabel="Upgrade plan"
            >
              <Ionicons name="sparkles" size={20} color="#60a5fa" />
              <Text style={styles.refUpgradeTxt}>Upgrade</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={() => { setDrawerOpen(false); newChat(); }}
              style={styles.refChatFab}
              accessibilityLabel="New chat"
            >
              <Ionicons name="chatbubble-ellipses-outline" size={22} color="#ffffff" />
              <Text style={styles.refChatFabTxt}>Chat</Text>
            </Pressable>
          </View>
        </SafeAreaView>
        </View>
      </Modal>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      {/* Teach / Correct SixMinds from an assistant answer */}
      <Modal
        visible={!!teachModal}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!teachModalBusy) setTeachModal(null); }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 }}
        >
          <PopCard
            style={{
              backgroundColor: uiTheme.card,
              borderRadius: 24,
              padding: 20,
              gap: 12,
              borderWidth: 0,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 18, fontWeight: '700', color: uiTheme.text }}>
                {teachModal?.mode === 'correct' ? 'Correct this answer' : 'Teach SixMinds'}
              </Text>
              <Pressable onPress={() => { if (!teachModalBusy) setTeachModal(null); }} hitSlop={10} accessibilityLabel="Close">
                <Ionicons name="close" size={20} color={uiTheme.sub} />
              </Pressable>
            </View>
            <Text style={{ fontSize: 13, lineHeight: 18, color: uiTheme.sub }}>
              {teachModal?.mode === 'correct'
                ? 'Explain what was wrong and what is correct. This is saved as a correction for your account and replaces older conflicting knowledge.'
                : 'Write what SixMinds should learn from this answer. It is saved to your personal knowledge and used in future replies.'}
            </Text>
            <TextInput
              value={teachModalText}
              onChangeText={setTeachModalText}
              placeholder={teachModal?.mode === 'correct' ? 'The correct answer is…' : 'SixMinds should know that…'}
              placeholderTextColor={uiTheme.sub}
              multiline
              style={[styles.authField, { minHeight: 110, textAlignVertical: 'top', backgroundColor: uiTheme.cardAlt, color: uiTheme.text, borderRadius: 16, marginTop: 0 }]}
            />
            {!!teachModalErr && <Text style={{ fontSize: 13, color: '#f87171' }}>{teachModalErr}</Text>}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable onPress={() => { if (!teachModalBusy) setTeachModal(null); }} style={{ flex: 1, paddingVertical: 13, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center' }}>
                <Text style={{ fontSize: 14.5, fontWeight: '700', color: uiTheme.text }}>Cancel</Text>
              </Pressable>
              <Pressable onPress={submitTeachModal} disabled={teachModalBusy} style={{ flex: 1, paddingVertical: 13, borderRadius: 999, backgroundColor: '#1f3b8f', alignItems: 'center', opacity: teachModalBusy ? 0.6 : 1 }}>
                <Text style={{ fontSize: 14.5, fontWeight: '700', color: '#ffffff' }}>{teachModalBusy ? 'Saving…' : 'Save'}</Text>
              </Pressable>
            </View>
          </PopCard>
        </KeyboardAvoidingView>
      </Modal>

      {/* Link connector using user's own account credentials (encrypted on backend) */}
      <Modal
        visible={!!credModalItem}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!credBusy) setCredModalItem(null); }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 20 }}
        >
          <PopCard
            style={{
              backgroundColor: uiTheme.card,
              borderRadius: 24,
              padding: 20,
              gap: 12,
              borderWidth: 0,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 18, fontWeight: '700', color: uiTheme.text }}>
                {`Connect ${credModalItem?.name || 'App'}`}
              </Text>
              <Pressable onPress={() => { if (!credBusy) setCredModalItem(null); }} hitSlop={10}>
                <Ionicons name="close" size={21} color={uiTheme.sub} />
              </Pressable>
            </View>

            <Text style={{ fontSize: 13, lineHeight: 18, color: uiTheme.sub }}>
              Sign in with your account email or username and a personal access token, API key, or app password. Stored encrypted on the server.
            </Text>

            <TextInput
              value={credAccount}
              onChangeText={setCredAccount}
              placeholder="Account email or username"
              placeholderTextColor={uiTheme.sub}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              style={{
                backgroundColor: isLightTheme ? '#f2f2f4' : '#0f0f12',
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 12,
                color: uiTheme.text,
                fontSize: 14.5,
              }}
            />

            <TextInput
              value={credSecret}
              onChangeText={setCredSecret}
              placeholder="Access token, API key, or app password"
              placeholderTextColor={uiTheme.sub}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                backgroundColor: isLightTheme ? '#f2f2f4' : '#0f0f12',
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 12,
                color: uiTheme.text,
                fontSize: 14.5,
              }}
            />

            {!!credErr && (
              <Text style={{ fontSize: 12.5, color: '#f87171', lineHeight: 17 }}>{credErr}</Text>
            )}

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
              <Pressable
                onPress={() => { if (!credBusy) setCredModalItem(null); }}
                style={{ paddingHorizontal: 16, paddingVertical: 11, borderRadius: 999, backgroundColor: isLightTheme ? '#e5e7eb' : '#27272a' }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '600', color: uiTheme.text }}>Cancel</Text>
              </Pressable>
              <Pressable
                disabled={credBusy}
                onPress={async () => {
                  const account = credAccount.trim();
                  const secret = credSecret.trim();
                  if (!account || secret.length < 4) {
                    setCredErr('Enter your account email/username and a valid token or app password.');
                    return;
                  }
                  setCredBusy(true);
                  setCredErr('');
                  try {
                    const tok = Ai.getToken();
                    const res = await fetch(`${Ai.getBaseUrl()}/api/connectors/${encodeURIComponent(credModalItem.id)}/credentials`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', ...(tok ? { 'X-Auth-Token': tok } : {}) },
                      body: JSON.stringify({ displayName: credModalItem.name, account, secret }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      setCredErr(data?.error || 'Could not link account. Please try again.');
                      return;
                    }
                    setCredModalItem(null);
                    setCredSecret('');
                    try { await loadConnectors(); } catch (e) {}
                    Alert.alert('Connected', `${credModalItem.name} is now linked to ${account}.`);
                  } catch (e) {
                    setCredErr('Could not reach the backend server. Make sure it is running.');
                  } finally {
                    setCredBusy(false);
                  }
                }}
                style={{
                  paddingHorizontal: 18,
                  paddingVertical: 11,
                  borderRadius: 999,
                  backgroundColor: isLightTheme ? '#09090b' : '#f4f4f5',
                  opacity: credBusy ? 0.6 : 1,
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: isLightTheme ? '#ffffff' : '#09090b' }}>
                  {credBusy ? 'Linking…' : 'Link Account'}
                </Text>
              </Pressable>
            </View>
          </PopCard>
        </KeyboardAvoidingView>
      </Modal>

            {/* Floating Copy text / Edit context menu matching user's reference (IMG_0228) */}
      <Modal
        visible={!!msgMenuTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setMsgMenuTarget(null)}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', justifyContent: 'center', alignItems: 'center', padding: 24 }}
          onPress={() => setMsgMenuTarget(null)}
        >
          <PopCard
            style={{
              width: 240,
              backgroundColor: uiTheme.cardAlt,
              borderRadius: 24,
              paddingVertical: 8,
              borderWidth: 0,
              shadowColor: '#000',
              shadowOpacity: 0.25,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 8 },
              elevation: 10,
            }}
          >
            <Pressable
              onPress={async () => {
                const txt = String(msgMenuTarget?.text || '');
                setMsgMenuTarget(null);
                try { await Clipboard.setStringAsync(txt); } catch (e) {}
              }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                paddingHorizontal: 20,
                paddingVertical: 14,
                backgroundColor: pressed ? (isLightTheme ? '#e5e7eb' : '#323236') : 'transparent',
                borderTopLeftRadius: 20,
                borderTopRightRadius: 20,
              })}
            >
              <Ionicons name="copy-outline" size={21} color={uiTheme.text} />
              <Text style={{ fontSize: 16, fontWeight: '600', color: uiTheme.text }}>Copy text</Text>
            </Pressable>

            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: uiTheme.divider, marginHorizontal: 16 }} />

            <Pressable
              onPress={() => {
                const target = msgMenuTarget;
                setMsgMenuTarget(null);
                if (target) beginEditMessage(target);
              }}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                paddingHorizontal: 20,
                paddingVertical: 14,
                backgroundColor: pressed ? (isLightTheme ? '#e5e7eb' : '#323236') : 'transparent',
                borderBottomLeftRadius: 20,
                borderBottomRightRadius: 20,
              })}
            >
              <Ionicons name="pencil-outline" size={21} color={uiTheme.text} />
              <Text style={{ fontSize: 16, fontWeight: '600', color: uiTheme.text }}>Edit</Text>
            </Pressable>
          </PopCard>
        </Pressable>
      </Modal>


      <StatusBar style={isLightTheme ? "dark" : "light"} />
      {!loaded ? (
        <View style={styles.bootWrap}>
          <LixSpark size={96} />
          <Text style={styles.bootTxt}>SixMinds</Text>
          <ActivityIndicator size="small" color="#9a9a9a" style={{ marginTop: 18 }} />
        </View>
      ) : (
        <>
          {view === 'welcome' && (
            <WelcomeView
              onCreate={() => { setAuthTab('register'); setView('auth'); }}
              onSignIn={() => { setAuthTab('login'); setView('auth'); }}
            />
          )}
          {!user && view !== 'welcome' && view !== 'auth' ? (
            <WelcomeView
              onCreate={() => { setAuthTab('register'); setView('auth'); }}
              onSignIn={() => { setAuthTab('login'); setView('auth'); }}
            />
          ) : (
            <>
              {view === 'home' && <SlideIn>{renderHome()}</SlideIn>}
              {view === 'chat' && <SlideIn>{renderChat()}</SlideIn>}
              {view === 'voice' && <SlideIn>{renderVoice()}</SlideIn>}
              {view === 'auth' && <SlideIn>{renderAuth()}</SlideIn>}
              {view === 'settings' && <SlideIn>{renderSettings()}</SlideIn>}
              {view === 'library' && <SlideIn>{renderLibrary()}</SlideIn>}
              {view === 'notebooks' && <SlideIn>{renderNotebooks()}</SlideIn>}
              {view === 'customize' && <SlideIn>{renderCustomize()}</SlideIn>}
              {view === 'scheduled' && <SlideIn>{renderScheduled()}</SlideIn>}
              {view === 'business' && <SlideIn>{renderBusiness()}</SlideIn>}
              {view === 'plans' && <SlideIn>{renderPlans()}</SlideIn>}
              {view === 'edu' && <SlideIn>{renderEdu()}</SlideIn>}
            </>
          )}
          {renderDrawer()}

        <Modal visible={modeMenuOpen} transparent animationType="slide" onRequestClose={() => setModeMenuOpen(false)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setModeMenuOpen(false)}>
            <Pressable style={styles.plusSheet} onPress={() => {}}>
              <View style={styles.sheetGrabberWrap}><View style={styles.sheetGrabber} /></View>

              <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={styles.plusQuickRow}>
                <Pressable
                  onPress={() => { setModeMenuOpen(false); setTimeout(() => pickAttachment(), 180); }}
                  style={styles.plusQuickTile}
                >
                  <Ionicons name="images-outline" size={26} color="#f4f4f5" />
                  <Text style={styles.plusQuickTxt}>Photos</Text>
                </Pressable>
                <Pressable
                  onPress={() => { setModeMenuOpen(false); setTimeout(() => takePhoto(), 180); }}
                  style={styles.plusQuickTile}
                >
                  <Ionicons name="camera-outline" size={26} color="#f4f4f5" />
                  <Text style={styles.plusQuickTxt}>Camera</Text>
                </Pressable>
                <Pressable
                  onPress={() => { setModeMenuOpen(false); setTimeout(() => pickDocument(), 180); }}
                  style={styles.plusQuickTile}
                >
                  <Ionicons name="attach-outline" size={26} color="#f4f4f5" />
                  <Text style={styles.plusQuickTxt}>Files</Text>
                </Pressable>
              </View>

              <View style={styles.plusList}>
                <Text style={styles.plusSectionLabel}>MODES</Text>
                {MODES.map((md) => {
                  const active = mode === md.id;
                  return (
                    <Pressable
                      key={md.id}
                      onPress={() => { setMode(md.id); setModeMenuOpen(false); }}
                      style={[styles.plusListRow, active && styles.plusListRowActive]}
                    >
                      <ModeIcon md={md} size={22} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.plusListTitle}>{md.label}</Text>
                      </View>
                      {active && <Ionicons name="checkmark-circle" size={20} color="#60a5fa" />}
                    </Pressable>
                  );
                })}
                <Text style={styles.plusSectionLabel}>DESIGN</Text>
                <Pressable
                  onPress={() => {
                    setModeMenuOpen(false);
                    setMode('image');
                    setInput('Design a 1080x1080 square flier for ');
                    setTimeout(() => focusComposer(), 180);
                  }}
                  style={styles.plusListRow}
                >
                  <Ionicons name="sparkles-outline" size={21} color="#60a5fa" />
                  <Text style={[styles.plusListTitle, { flex: 1 }]}>Flier · 1080×1080 px</Text>
                  <Ionicons name="chevron-forward" size={17} color="#71717a" />
                </Pressable>
                <Pressable
                  onPress={() => {
                    setModeMenuOpen(false);
                    setMode('image');
                    setInput('Design an A6 portrait flier for ');
                    setTimeout(() => focusComposer(), 180);
                  }}
                  style={styles.plusListRow}
                >
                  <Ionicons name="document-outline" size={21} color="#fbbf24" />
                  <Text style={[styles.plusListTitle, { flex: 1 }]}>Flier · A6 Print Size</Text>
                  <Ionicons name="chevron-forward" size={17} color="#71717a" />
                </Pressable>
                <Text style={styles.plusSectionLabel}>CREATE FILES</Text>
                {[
                  { icon: 'document-text-outline', color: '#93c5fd', label: 'Create document (DOCX)', starter: 'Create a Word document: ' },
                  { icon: 'document-outline', color: '#f87171', label: 'Create PDF', starter: 'Create a PDF report: ' },
                  { icon: 'grid-outline', color: '#4ade80', label: 'Create spreadsheet (Excel)', starter: 'Create an Excel spreadsheet: ' },
                  { icon: 'easel-outline', color: '#fbbf24', label: 'Create presentation', starter: 'Create a PowerPoint presentation: ' },
                  { icon: 'archive-outline', color: '#a78bfa', label: 'Create ZIP project', starter: 'Create a project ZIP: ' },
                  { icon: 'git-branch-outline', color: '#60a5fa', label: 'Generate diagram', starter: 'Create a diagram of ' },
                  { icon: 'bar-chart-outline', color: '#4ade80', label: 'Create chart', starter: 'Create a bar chart of ' },
                ].map((row) => (
                  <Pressable
                    key={row.label}
                    onPress={() => { setModeMenuOpen(false); setMode('chat'); setInput(row.starter); setTimeout(() => focusComposer(), 180); }}
                    style={styles.plusListRow}
                  >
                    <Ionicons name={row.icon} size={21} color={row.color} />
                    <Text style={[styles.plusListTitle, { flex: 1 }]}>{row.label}</Text>
                    <Ionicons name="chevron-forward" size={17} color="#71717a" />
                  </Pressable>
                ))}
                <Pressable
                  onPress={() => { setModeMenuOpen(false); setCustomizeTab('discover'); setView('customize'); }}
                  style={styles.plusListRow}
                >
                  <Ionicons name="extension-puzzle-outline" size={21} color="#9ca3af" />
                  <Text style={[styles.plusListTitle, { color: '#d4d4d8', flex: 1 }]}>Customize apps & skills</Text>
                  <Ionicons name="chevron-forward" size={17} color="#71717a" />
                </Pressable>
              </View>
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>

        <Modal visible={!!selectedConnector} transparent animationType="slide" onRequestClose={() => setSelectedConnector(null)}>
          <Pressable style={styles.modalBackdrop} onPress={() => setSelectedConnector(null)}>
            <Pressable style={styles.connSheet} onPress={() => {}}>
              <View style={styles.sheetGrabberWrap}><View style={styles.sheetGrabber} /></View>
              {selectedConnector && (() => {
                const srv = connectors.find((c) => c.id === selectedConnector.id) || selectedConnector.serverItem;
                const isConn = !!srv?.connected;
                const brand = getBrand(selectedConnector.id, selectedConnector.isCustom);
                const statusLabel = isConn ? 'Connected' : srv?.configured ? 'Ready to connect' : user ? 'Needs OAuth setup' : 'Sign in to connect';
                return (
                  <View>
                    <View style={styles.connSheetHead}>
                      <View style={styles.connHeroTile}>
                        <LinearGradient colors={selectedConnector.bg || brand.bg} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                        <Ionicons name={selectedConnector.icon || brand.icon || 'apps'} size={30} color={selectedConnector.iconColor || '#ffffff'} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.connSheetTitle}>{selectedConnector.name}</Text>
                        <View style={styles.connStatusRow}>
                          <View style={[styles.connStatusDot, { backgroundColor: isConn ? '#34d399' : srv?.configured ? '#60a5fa' : '#fbbf24' }]} />
                          <Text style={styles.connStatusTxt}>{statusLabel}</Text>
                        </View>
                      </View>
                      <Pressable onPress={() => setSelectedConnector(null)} style={styles.circleBtn} hitSlop={8}>
                        <Ionicons name="close-outline" size={22} color="#f4f4f5" />
                      </Pressable>
                    </View>

                    <Text style={styles.connSheetDesc}>{selectedConnector.desc || brand.desc}</Text>
                    {!!selectedConnector.serverUrl && (
                      <Text style={styles.connServerUrl} numberOfLines={1}>{selectedConnector.serverUrl}</Text>
                    )}

                    <View style={styles.connCapsBox}>
                      {(selectedConnector.caps || brand.caps || []).map((cap) => (
                        <View key={cap} style={styles.connCapRow}>
                          <Ionicons name="checkmark-circle" size={17} color="#34d399" />
                          <Text style={styles.connCapTxt}>{cap}</Text>
                        </View>
                      ))}
                    </View>

                    <View style={styles.connActionRow}>
                      <Pressable
                        onPress={() => triggerConnectorToggle(selectedConnector)}
                        style={[styles.connPrimaryBtn, isConn && styles.connDisconnectBtn]}
                      >
                        <Ionicons name={isConn ? 'unlink-outline' : 'link-outline'} size={18} color={isConn ? '#f87171' : '#000000'} />
                        <Text style={[styles.connPrimaryBtnTxt, isConn && { color: '#f87171' }]}>
                          {isConn ? 'Disconnect' : 'Connect'}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => useConnectorInChat(selectedConnector)}
                        style={styles.connSecondaryBtn}
                      >
                        <Ionicons name="chatbubble-ellipses-outline" size={18} color="#f4f4f5" />
                        <Text style={styles.connSecondaryBtnTxt}>Use in chat</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })()}
            </Pressable>
          </Pressable>
        </Modal>
        </>
      )}

        <Modal visible={!!previewArt} animationType="slide" onRequestClose={() => setPreviewArt(null)}>
          {!!previewArt && (
            <View style={{ flex: 1, backgroundColor: uiTheme.bg }}>
              <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 12 }}>
                  <FileBadge format={previewArt.format} size={42} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '700', color: uiTheme.text }}>{previewArt.filename}</Text>
                    <Text style={{ fontSize: 12, color: uiTheme.sub, marginTop: 1 }}>
                      {`${fileBrandName(previewArt.format)} · ${fmtBytes(previewArt.size || 0)}${previewArt.validation === 'passed' ? ' · Validated' : ''}`}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => downloadArtifactFile(previewArt)}
                    disabled={downloadingArtId === previewArt.id}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#f4f4f5', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9, opacity: downloadingArtId === previewArt.id ? 0.7 : 1 }}
                  >
                    {downloadingArtId === previewArt.id ? (
                      <ActivityIndicator size="small" color="#0b0b0c" />
                    ) : (
                      <Ionicons name="download" size={16} color="#0b0b0c" />
                    )}
                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#0b0b0c' }}>Download</Text>
                  </Pressable>
                  <Pressable onPress={() => setPreviewArt(null)} hitSlop={10} accessibilityLabel="Close preview" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: isLightTheme ? '#e8e8ec' : '#242426', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="close" size={20} color={uiTheme.icon} />
                  </Pressable>
                </View>
                {previewLoading ? (
                  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
                    <ActivityIndicator size="large" color="#60a5fa" />
                    <Text style={{ fontSize: 14, color: uiTheme.sub }}>Loading preview…</Text>
                  </View>
                ) : ['pdf', 'html', 'svg'].includes(String(previewArt.format || '').toLowerCase()) && !previewWebFailed ? (
                  <WebView
                    source={{
                      uri: `${Ai.getBaseUrl()}/api/artifacts/${previewArt.id}/download?inline=1`,
                      headers: { 'X-Auth-Token': Ai.getToken() || '' },
                    }}
                    style={{ flex: 1, backgroundColor: '#ffffff' }}
                    startInLoadingState
                    onError={() => { setPreviewWebFailed(true); loadTextPreview(previewArt); }}
                    onHttpError={() => { setPreviewWebFailed(true); loadTextPreview(previewArt); }}
                  />
                ) : previewExtract ? (
                  <ScrollView contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 36 }}>
                    {!!previewExtract.entries && previewExtract.entries.length ? (
                      <View style={{ gap: 4, marginBottom: 14 }}>
                        {previewExtract.entries.map((en) => (
                          <Text key={en} style={{ fontFamily: MONO, fontSize: 12.5, color: uiTheme.sub }}>{en}</Text>
                        ))}
                      </View>
                    ) : null}
                    {(previewExtract.text || '').split('\n').map((ln, li) => {
                      const tt = ln.trim();
                      if (!tt) return <View key={li} style={{ height: 8 }} />;
                      const isHead = /^([A-Z][A-Z0-9 /&:-]{3,44}|Sheet "|Slide \d+:|--- .* ---)$/.test(tt);
                      return (
                        <Text
                          key={li}
                          style={isHead
                            ? { fontSize: 16, fontWeight: '800', color: uiTheme.text, marginTop: 14, marginBottom: 4 }
                            : { fontSize: 15, lineHeight: 22, color: uiTheme.text, marginBottom: 4 }}
                        >
                          {tt}
                        </Text>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 30 }}>
                    <Text style={{ fontSize: 14.5, lineHeight: 21, color: uiTheme.sub, textAlign: 'center' }}>
                      No inline preview for this file — use Download to open it in another app.
                    </Text>
                  </View>
                )}
              </SafeAreaView>
            </View>
          )}
        </Modal>

        <Modal visible={!!htmlPreview} animationType="slide" onRequestClose={() => setHtmlPreview(null)}>
          {!!htmlPreview && (
            <View style={{ flex: 1, backgroundColor: uiTheme.bg }}>
              <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: uiTheme.text }} numberOfLines={1}>
                      {htmlPreview.title || 'HTML Preview'}
                    </Text>
                    <Text style={{ fontSize: 12, color: uiTheme.sub }}>Sandboxed live preview</Text>
                  </View>
                  <Pressable onPress={() => setHtmlPreview(null)} hitSlop={10} accessibilityLabel="Close HTML preview" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: isLightTheme ? '#e8e8ec' : '#242426', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="close" size={20} color={uiTheme.icon} />
                  </Pressable>
                </View>
                <WebView
                  originWhitelist={['*']}
                  source={{ html: htmlPreview.html }}
                  style={{ flex: 1, backgroundColor: '#ffffff' }}
                  javaScriptEnabled
                />
              </SafeAreaView>
            </View>
          )}
        </Modal>

        <Modal visible={!!renameConvModal} transparent animationType="fade" onRequestClose={() => setRenameConvModal(null)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 24 }}>
            <View style={{ backgroundColor: isLightTheme ? '#ffffff' : '#18181b', borderRadius: 20, padding: 20, gap: 14, borderWidth: 1, borderColor: isLightTheme ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.1)' }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: uiTheme.text }}>Rename chat</Text>
              <TextInput
                value={renameConvModal?.title || ''}
                onChangeText={(t) => setRenameConvModal((prev) => (prev ? { ...prev, title: t } : prev))}
                placeholder="Chat title"
                placeholderTextColor="#71717a"
                autoFocus
                style={{ backgroundColor: isLightTheme ? '#f4f4f5' : '#09090b', color: uiTheme.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 }}
              />
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
                <Pressable onPress={() => setRenameConvModal(null)} style={{ paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999 }}>
                  <Text style={{ color: uiTheme.sub, fontWeight: '600' }}>Cancel</Text>
                </Pressable>
                <Pressable onPress={submitRenameConversation} style={{ paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, backgroundColor: '#3b82f6' }}>
                  <Text style={{ color: '#ffffff', fontWeight: '700' }}>Save</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        <Modal visible={!!lightbox} transparent animationType="fade" onRequestClose={() => setLightbox(null)}>
          <View style={styles.lightbox}>
            {!!lightbox && <Image source={{ uri: lightbox }} style={{ width: '100%', height: '100%' }} contentFit="contain" />}
            <Pressable style={[styles.lightboxClose, { top: insets.top + 16 }]} onPress={() => setLightbox(null)}>
              <Ionicons name="close" size={28} color="#fff" />
            </Pressable>
          </View>
        </Modal>
    </View>
  );
}

// First-run welcome page — slowly pulsing SixMinds logo up top (no mock
// cards), rotating bold headline + pager dots, pill Continue.
function WelcomeView({ onCreate, onSignIn }) {
  const { width, height } = useWindowDimensions();
  const [page, setPage] = useState(0);
  // Auto-slide every 3.2s (looping); manual Continue resets the timer via [page].
  useEffect(() => {
    const t = setTimeout(() => setPage((p) => (p + 1) % 3), 3200);
    return () => clearTimeout(t);
  }, [page]);
  const last = page === 2;

  // Slow logo pulse: gentle scale breath, ~3s per cycle.
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.08, duration: 1500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 1500, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  // Swipe left/right anywhere on the welcome screen to move between pages
  // faster than waiting for auto-slide or tapping Continue.
  const swipePan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_evt, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderRelease: (_evt, g) => {
        if (g.dx <= -48) setPage((p) => (p + 1) % 3);
        else if (g.dx >= 48) setPage((p) => (p === 0 ? 2 : p - 1));
      },
    })
  ).current;

  const titles = [
    'Chat, create and write with SixMinds',
    'Images, voice and ideas built in',
    'Everything you need: chat, images, voice and more…',
  ];
  const logoSize = Math.min(200, width * 0.55);

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: '#000000' }]} edges={['top', 'left', 'right', 'bottom']}>
      <FrostedBg />
      <View style={{ flex: 1 }} {...swipePan.panHandlers}>
      <View style={styles.welcomeTopRow}>
        <View style={{ width: 72 }} />
        <View style={{ width: 72 }} />
      </View>

      <View style={styles.welcomeVisual}>
        <Animated.View style={{ transform: [{ scale: pulse }] }}>
          <Image
            source={require('./assets/6minds-logo.png')}
            style={{ width: logoSize, height: logoSize }}
            contentFit="contain"
            accessibilityLabel="SixMinds logo"
          />
        </Animated.View>
        <Text style={{ fontSize: 34, lineHeight: 40, fontWeight: '800', color: '#ffffff', marginTop: 6, letterSpacing: -0.5 }}>SixMinds</Text>
      </View>

      <View style={styles.welcomeBottom}>
        <SlideIn key={'t' + page} fill={false}>
          <Text style={styles.welcomeTitle}>{titles[page]}</Text>
        </SlideIn>
        <View style={styles.pagerDots}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={[styles.pagerDot, i === page && styles.pagerDotOn]} />
          ))}
        </View>
        <Pressable onPress={() => (last ? onCreate() : setPage(page + 1))} style={styles.continueBtn}>
          <Text style={styles.continueTxt}>{last ? 'Get started' : 'Continue'}</Text>
        </Pressable>
        <Pressable onPress={onSignIn} hitSlop={10} style={{ alignSelf: 'center', marginTop: 16 }}>
          <Text style={styles.signInTxt}>I already have an account</Text>
        </Pressable>
      </View>
      <View style={{ height: Math.max(height * 0.012, 4) }} />
      </View>
    </SafeAreaView>
  );
}

function AuthView({ onBack, onDone, notice, initialTab }) {
  const [tab, setTab] = useState(initialTab === 'register' ? 'register' : 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [err, setErr] = useState(notice || '');
  const [busyLocal, setBusyLocal] = useState(false);

  const switchTab = (next) => {
    setTab(next);
    setErr('');
  };

  const submit = async () => {
    setErr('');
    if (tab === 'register' && !name.trim()) { setErr('Enter your full name to get started.'); return; }
    if (!/\S+@\S+\.\S+/.test(email)) { setErr('Enter a valid email address.'); return; }
    if (password.length < 6) { setErr('Password must be at least 6 characters.'); return; }
    setBusyLocal(true);
    try {
      const d = tab === 'login'
        ? await Ai.apiLogin(email.trim(), password)
        : await Ai.apiRegister(name.trim(), email.trim(), password);
      await onDone(d, tab === 'login'
        ? `Signed in as ${d.user.name || d.user.email}`
        : 'Account created — welcome to SixMinds.');
    } catch (e) {
      setErr(e.message || 'Could not complete request. Check your connection.');
    } finally { setBusyLocal(false); }
  };

  return (
    <View style={styles.authModernRoot}>
      <LinearGradient
        colors={['#101a38', '#070b18', '#000000', '#000000']}
        locations={[0, 0.28, 0.56, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right', 'bottom']}>
        <View style={styles.authTopRow}>
          <Pressable onPress={onBack} hitSlop={12} style={styles.circleBtn} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color="#f4f4f5" />
          </Pressable>
          <View style={{ flex: 1 }} />
        </View>

        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={styles.authModernScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.authHero}>
              <LixSpark size={54} />
              <Text style={styles.authModernTitle}>
                {tab === 'login' ? 'Welcome back' : 'Create your account'}
              </Text>
              <Text style={styles.authModernSub}>
                {tab === 'login'
                  ? 'Sign in with your Bluebrands account to continue.'
                  : 'One account for SixMinds across mobile and web.'}
              </Text>
            </View>

            <View style={styles.authModernSegment}>
              <Pressable
                style={[styles.authModernSegBtn, tab === 'login' && styles.authModernSegBtnActive]}
                onPress={() => switchTab('login')}
              >
                <Text style={[styles.authModernSegTxt, tab === 'login' && styles.authModernSegTxtActive]}>Log in</Text>
              </Pressable>
              <Pressable
                style={[styles.authModernSegBtn, tab === 'register' && styles.authModernSegBtnActive]}
                onPress={() => switchTab('register')}
              >
                <Text style={[styles.authModernSegTxt, tab === 'register' && styles.authModernSegTxtActive]}>Sign up</Text>
              </Pressable>
            </View>

            {!!err && (
              <View style={styles.authErrBanner}>
                <Ionicons name="alert-circle" size={18} color="#f87171" />
                <Text style={styles.authErrBannerTxt}>{err}</Text>
              </View>
            )}

            <View style={styles.authFieldStack}>
              {tab === 'register' && (
                <View style={styles.authInputRow}>
                  <Ionicons name="person-outline" size={20} color="#9ca3af" style={styles.authInputIcon} />
                  <TextInput
                    value={name}
                    onChangeText={setName}
                    placeholder="Full name"
                    placeholderTextColor="#71717a"
                    style={styles.authInputText}
                    autoCapitalize="words"
                    returnKeyType="next"
                  />
                </View>
              )}

              <View style={styles.authInputRow}>
                <Ionicons name="mail-outline" size={20} color="#9ca3af" style={styles.authInputIcon} />
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="Email address"
                  placeholderTextColor="#71717a"
                  style={styles.authInputText}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  autoComplete="email"
                  returnKeyType="next"
                />
              </View>

              <View style={styles.authInputRow}>
                <Ionicons name="lock-closed-outline" size={20} color="#9ca3af" style={styles.authInputIcon} />
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password (min 6 characters)"
                  placeholderTextColor="#71717a"
                  style={styles.authInputText}
                  secureTextEntry={!showPass}
                  autoComplete="password"
                  returnKeyType="done"
                  onSubmitEditing={submit}
                />
                <Pressable onPress={() => setShowPass((v) => !v)} hitSlop={10} style={{ padding: 4 }}>
                  <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={20} color="#9ca3af" />
                </Pressable>
              </View>
            </View>

            <Pressable
              style={[styles.authPrimaryPill, busyLocal && { opacity: 0.6 }]}
              onPress={submit}
              disabled={busyLocal}
            >
              {busyLocal ? (
                <ActivityIndicator color="#000000" size="small" />
              ) : (
                <Text style={styles.authPrimaryPillTxt}>
                  {tab === 'login' ? 'Log in' : 'Create account'}
                </Text>
              )}
            </Pressable>

            <Pressable
              onPress={() => switchTab(tab === 'login' ? 'register' : 'login')}
              hitSlop={10}
              style={styles.authSwitchLink}
            >
              <Text style={styles.authSwitchTxt}>
                {tab === 'login' ? 'New to SixMinds? ' : 'Already have an account? '}
                <Text style={styles.authSwitchAccent}>
                  {tab === 'login' ? 'Create account' : 'Log in'}
                </Text>
              </Text>
            </Pressable>

            <Text style={styles.authBrandFoot}>SixMinds by Bluebrands</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <AppShell />
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },

  // OpenCode top bar: session title + mono status line
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  topTitle: { fontSize: 15.5, fontWeight: '700', color: '#ffffff', textAlign: 'center' },
  topCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#ffffff' },
  statusTxt: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', color: '#ababab' },

  // Home / new session
  homeContent: { paddingHorizontal: 24, paddingTop: 52, paddingBottom: 36, width: '100%', maxWidth: 760, alignSelf: 'center' },
  eyebrow: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', letterSpacing: 2, color: '#ababab', textAlign: 'center', marginBottom: 14 },
  greeting: { fontSize: 29, fontWeight: '800', color: '#ffffff', textAlign: 'center', marginBottom: 28 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14, justifyContent: 'center' },
  suggestChip: {
    flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 0,
    borderRadius: 999, paddingVertical: 11, paddingHorizontal: 16, backgroundColor: '#151515',
  },
  suggestTxt: { fontFamily: MONO, fontSize: 13, fontWeight: '700', color: '#f2f2f2' },
  proBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#151515',
    borderWidth: 0, borderRadius: 999,
    paddingVertical: 16, paddingHorizontal: 18, marginTop: 24,
  },
  proBannerTxt: { flex: 1, fontSize: 15, fontWeight: '700', color: '#ffffff' },
  sectionLabel: { fontFamily: MONO, fontSize: 10.5, letterSpacing: 1.4, textTransform: 'uppercase', color: '#ababab', marginBottom: 8 },
  recentRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#151515',
    borderWidth: 0, borderRadius: 999, paddingVertical: 14, paddingHorizontal: 16, marginBottom: 10,
  },
  recentTitle: { flex: 1, fontSize: 14.5, fontWeight: '600', color: '#f2f2f2' },
  recentTime: { fontFamily: MONO, fontSize: 12, fontWeight: '700', color: '#ababab' },
  disclaimer: { fontFamily: MONO, textAlign: 'center', fontSize: 11.5, color: '#9a9a9a', marginTop: 16 },
  signInLink: { alignSelf: 'center', marginTop: 8 },
  signInLinkTxt: { fontSize: 13, fontWeight: '600', color: '#ffffff', textDecorationLine: 'underline' },

  // Composer (OpenCode input box)
  composerBox: {
    backgroundColor: '#181818', borderRadius: 28, borderWidth: 0,
    paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12,
  },
  composerInput: { fontSize: 16.5, lineHeight: 24, fontWeight: '500', color: '#ffffff', maxHeight: 130, minHeight: 28, paddingHorizontal: 4 },
  composerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  plusBtn: {
    width: 36, height: 36, borderRadius: 999, borderWidth: 0,
    alignItems: 'center', justifyContent: 'center', backgroundColor: '#212121',
  },
  modePill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 0,
    borderRadius: 999, paddingVertical: 10, paddingHorizontal: 13, backgroundColor: '#212121',
  },
  modePillTxt: { fontFamily: MONO, fontSize: 12.5, fontWeight: '700', color: '#c9c9c9' },
  composerModel: { fontFamily: MONO, fontSize: 12, fontWeight: '700', color: '#9a9a9a', marginRight: 4 },
  sendBtn: { width: 38, height: 38, borderRadius: 999, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  sendBtnOff: { backgroundColor: '#424242' },
  sendBtnStop: { backgroundColor: '#b91c1c' },
  modeMenu: {
    backgroundColor: '#202020', borderWidth: 0, borderRadius: 24,
    paddingVertical: 6, marginBottom: 8, alignSelf: 'flex-start',
  },
  modeMenuRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 18, minWidth: 215 },
  modeMenuTxt: { flex: 1, fontFamily: MONO, fontSize: 14, fontWeight: '700', color: '#f2f2f2' },
  attachChip: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start',
    backgroundColor: '#212121', borderWidth: 0,
    borderRadius: 999, paddingVertical: 9, paddingHorizontal: 14, marginBottom: 12,
  },
  attachThumb: { width: 32, height: 32, borderRadius: 8 },
  attachName: { fontFamily: MONO, fontSize: 12.5, fontWeight: '700', color: '#f2f2f2', maxWidth: 190 },

  // Chat messages
  chatContent: { paddingHorizontal: 16, paddingTop: 76, paddingBottom: 118 },
  chatColumn: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  chatComposerWrap: {
    paddingHorizontal: 12,
    paddingBottom: 10,
    paddingTop: 10,
    marginHorizontal: 10,
    marginBottom: 8,
    borderRadius: 34,
  },
  edgeSwipeStrip: {
    position: 'absolute',
    left: 0,
    top: 110,
    bottom: 0,
    width: 24,
    zIndex: 40,
  },
  userBlockWrap: { marginBottom: 28 },
  userBlock: { backgroundColor: '#202020', borderWidth: 0, borderRadius: 28, padding: 19 },
  userLabel: { fontFamily: MONO, fontSize: 11, fontWeight: '700', letterSpacing: 1.2, color: '#ababab', marginBottom: 10 },
  userTxt: { fontSize: 16, lineHeight: 24, fontWeight: '500', color: '#ffffff' },
  userImage: { width: 190, height: 190, borderRadius: 999, marginBottom: 10 },
  assistantWrap: { marginBottom: 34, width: '100%' },
  assistantHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  postName: { fontSize: 15, fontWeight: '800', color: '#ffffff' },
  postMeta: { fontFamily: MONO, fontSize: 12, fontWeight: '700', color: '#ababab' },
  assistantTxt: { fontSize: 16, lineHeight: 25, fontWeight: '500', color: '#f5f5f5' },
  noteTxt: { fontSize: 14, color: '#b8b8b8', fontStyle: 'italic' },
  errorTxt: { fontFamily: MONO, fontSize: 13.5, fontWeight: '700', lineHeight: 21, color: '#f87171' },
  skelLine: { height: 12, borderRadius: 999, backgroundColor: '#404040' },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 24 },
  busyTxt: { fontFamily: MONO, fontSize: 13, fontWeight: '700', color: '#b8b8b8' },
  variationsBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16 },
  variationsTxt: { fontFamily: MONO, fontSize: 12.5, fontWeight: '700', color: '#c9c9c9' },

  // Tool-call panel (images)
  toolPanel: { backgroundColor: '#151515', borderWidth: 0, borderRadius: 28, overflow: 'hidden', marginBottom: 16, maxWidth: 440 },
  toolHead: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 0, borderBottomColor: '#333333' },
  toolName: { flex: 1, fontFamily: MONO, fontSize: 12.5, fontWeight: '700', color: '#c9c9c9' },
  toolArg: { color: '#ababab' },
  toolDone: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', color: '#ffffff' },
  bigImage: { width: '100%', height: 310, backgroundColor: '#202020' },
  tilesRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingLeft: 14 },
  tile: {
    width: 124, height: 124, borderRadius: 24, overflow: 'hidden', backgroundColor: '#202020',
    transform: [{ rotate: '-4deg' }], marginLeft: 0,
  },
  tileMid: { transform: [{ rotate: '2deg' }], marginLeft: -20, zIndex: 2 },
  tileLast: { transform: [{ rotate: '5deg' }], marginLeft: -20, zIndex: 3 },
  tileImg: { width: '100%', height: '100%' },

  // Voice
  voiceContent: { paddingHorizontal: 28, paddingTop: 14, alignItems: 'stretch' },
  voiceSub: { fontFamily: MONO, textAlign: 'center', fontSize: 12.5, fontWeight: '700', color: '#ababab' },
  transcript: { fontSize: 17, lineHeight: 26, fontWeight: '500', color: '#ffffff', minHeight: 110, marginTop: 28 },
  voiceHint: { fontFamily: MONO, fontSize: 12, fontWeight: '700', lineHeight: 19, color: '#ababab', marginTop: 12 },
  sendToLix: {
    backgroundColor: '#ffffff', borderRadius: 999, paddingVertical: 16, paddingHorizontal: 32,
    marginTop: 24, alignSelf: 'center',
  },
  sendToLixTxt: { color: '#000', fontSize: 15.5, fontWeight: '800' },
  voiceBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 38, paddingVertical: 16 },
  voiceSideBtn: {
    width: 54, height: 54, borderRadius: 999, backgroundColor: '#232323',
    borderWidth: 0, alignItems: 'center', justifyContent: 'center',
  },
  micRing: {
    width: 88, height: 88, borderRadius: 44, backgroundColor: '#151515',
    borderWidth: 0,
    alignItems: 'center', justifyContent: 'center',
  },
  micCenter: { width: 66, height: 66, borderRadius: 33, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  voiceFoot: { fontFamily: MONO, textAlign: 'center', fontSize: 11.5, fontWeight: '700', color: '#9a9a9a', paddingBottom: 18 },

  // Sidebar (OpenCode sessions)
  drawerOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 50 },
  drawer: { width: '86%', maxWidth: 340, backgroundColor: '#0f0f0f', borderRightWidth: 0, borderRightColor: '#333333', paddingTop: 20, paddingHorizontal: 18, paddingBottom: 20 },
  drawerSearch: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#1c1c1c',
    borderWidth: 0, borderRadius: 999,
    paddingHorizontal: 18, paddingVertical: 15, marginBottom: 16,
  },
  drawerSearchInput: { flex: 1, fontSize: 15.5, fontWeight: '500', color: '#ffffff', paddingVertical: 3 },
  newSessionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#202020',
    borderWidth: 0, borderRadius: 999,
    paddingVertical: 14, paddingHorizontal: 16, marginBottom: 10,
  },
  newSessionTxt: { fontSize: 15, fontWeight: '700', color: '#ffffff' },
  kbdHint: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', color: '#9a9a9a' },
  drawerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 10, borderRadius: 999 },
  drawerRowTxt: { fontSize: 15, fontWeight: '500', color: '#f2f2f2' },
  drawerLabel: { fontFamily: MONO, fontSize: 11, fontWeight: '700', letterSpacing: 1.4, textTransform: 'uppercase', color: '#ababab', marginTop: 22, marginBottom: 10, paddingHorizontal: 10 },
  drawerEmpty: { fontFamily: MONO, fontSize: 12.5, fontWeight: '700', lineHeight: 19, color: '#ababab', paddingVertical: 14, paddingHorizontal: 10 },
  convRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 999, paddingVertical: 14, paddingHorizontal: 13, marginBottom: 4 },
  convRowOn: { backgroundColor: '#2a2a2a' },
  convTitle: { flex: 1, fontSize: 14.5, fontWeight: '500', color: '#f2f2f2' },
  convDate: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', color: '#9a9a9a' },
  drawerName: { fontSize: 15, fontWeight: '800', color: '#ffffff' },
  drawerSub: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', color: '#ababab', marginTop: 3 },
  drawerUser: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderTopWidth: 0, borderTopColor: '#333333',
    paddingTop: 16, marginTop: 12,
  },

  // auth / settings
  authContent: { paddingHorizontal: 24, paddingTop: 34, paddingBottom: 36, width: '100%', maxWidth: 480, alignSelf: 'center' },
  authCard: { backgroundColor: '#151515', borderWidth: 0, borderRadius: 28, padding: 27 },
  authTitle: { fontSize: 25, fontWeight: '800', color: '#ffffff' },
  authSub: { fontSize: 14.5, lineHeight: 22, color: '#b8b8b8', marginTop: 10 },
  segment: { flexDirection: 'row', backgroundColor: '#080808', borderWidth: 0, borderRadius: 999, padding: 3, marginTop: 20 },
  segmentBtn: { flex: 1, borderRadius: 8, paddingVertical: 12, alignItems: 'center' },
  segmentOn: { backgroundColor: '#2a2a2a' },
  segmentTxt: { fontSize: 13.5, fontWeight: '600', color: '#b8b8b8' },
  authField: {
    backgroundColor: '#080808', borderWidth: 0, borderRadius: 999,
    paddingHorizontal: 18, paddingVertical: 16, fontSize: 15.5, fontWeight: '500', color: '#ffffff', marginTop: 14,
  },
  authErr: { fontFamily: MONO, color: '#f87171', fontSize: 13, fontWeight: '700', lineHeight: 20, marginTop: 14 },
  authNote: { fontFamily: MONO, textAlign: 'center', fontSize: 11.5, fontWeight: '700', lineHeight: 18, color: '#9a9a9a', marginTop: 18 },
  settingsContent: { paddingHorizontal: 22, paddingTop: 16, paddingBottom: 32, gap: 18, width: '100%', maxWidth: 760, alignSelf: 'center' },
  settingsCard: {
    backgroundColor: '#151515', borderRadius: 28, padding: 24,
    borderWidth: 0,
  },
  fieldLabel: { fontFamily: MONO, fontSize: 11.5, fontWeight: '700', letterSpacing: 1.3, textTransform: 'uppercase', color: '#b8b8b8', marginTop: 20, marginBottom: 10 },
  field: {
    backgroundColor: '#080808', borderWidth: 0, borderRadius: 24,
    paddingHorizontal: 17, paddingVertical: 15, fontSize: 14.5, fontWeight: '500', color: '#ffffff',
  },
  fieldHint: { fontSize: 13, lineHeight: 20, color: '#a8a8a8', marginTop: 10 },
  fieldValue: { fontSize: 14.5, lineHeight: 22, color: '#f2f2f2' },
  settingsMsg: { fontFamily: MONO, fontSize: 13, fontWeight: '700', lineHeight: 20, color: '#ffffff', marginTop: 14 },
  debugTxt: { fontFamily: MONO, fontSize: 11, lineHeight: 17, color: '#f87171' },
  settingsName: { fontSize: 16.5, fontWeight: '800', color: '#ffffff' },
  settingsSub: { fontFamily: MONO, fontSize: 12, fontWeight: '700', color: '#ababab', marginTop: 3 },
  primaryBtn: { backgroundColor: '#ffffff', borderRadius: 999, paddingVertical: 17, alignItems: 'center', justifyContent: 'center' },
  primaryBtnTxt: { color: '#000', fontSize: 15, fontWeight: '800' },
  ghostBtn: { borderRadius: 999, paddingVertical: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#232323' },
  ghostBtnTxt: { color: '#ffffff', fontSize: 15, fontWeight: '700' },

  // modals
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  proSheet: { backgroundColor: '#181818', borderTopWidth: 0, borderTopColor: '#4a4a4a', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 27, paddingBottom: 40 },
  proTitle: { fontSize: 19, fontWeight: '800', color: '#ffffff' },
  proBody: { fontSize: 15, lineHeight: 24, color: '#c9c9c9', marginTop: 14, marginBottom: 12 },
  proUsage: { fontFamily: MONO, fontSize: 12.5, fontWeight: '700', color: '#ababab', marginBottom: 20 },
  lightbox: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  lightboxClose: { position: 'absolute', top: 52, right: 20, width: 46, height: 46, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },

  // boot / welcome onboarding (reference style: black, borderless, pill buttons)
  bootWrap: { flex: 1, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
  bootTxt: { fontFamily: MONO, fontSize: 15, fontWeight: '800', letterSpacing: 3, color: '#ffffff', marginTop: 18 },
  welcomeTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 8, paddingBottom: 2 },
  skipBtn: { width: 72, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 },
  skipTxt: { fontSize: 15, fontWeight: '600', color: '#ffffff' },
  welcomeVisual: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, minHeight: 200 },
  welcomeBottom: { paddingHorizontal: 26, paddingBottom: 10, width: '100%', maxWidth: 520, alignSelf: 'center' },
  welcomeTitle: { fontSize: 30, lineHeight: 37, fontWeight: '800', color: '#ffffff', textAlign: 'left', maxWidth: 360 },
  pagerDots: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 18, marginBottom: 22 },
  pagerDot: { width: 7, height: 7, borderRadius: 999, backgroundColor: '#3d3d3d' },
  pagerDotOn: { width: 20, backgroundColor: '#ffffff' },
  continueBtn: { backgroundColor: '#ffffff', borderRadius: 999, height: 56, alignItems: 'center', justifyContent: 'center' },
  continueTxt: { color: '#000000', fontSize: 16.5, fontWeight: '700' },
  signInTxt: { fontSize: 14.5, fontWeight: '600', color: '#ffffff' },
  welcomeFoot: { fontFamily: MONO, textAlign: 'center', fontSize: 10.5, fontWeight: '700', color: '#8a8a8a', marginTop: 14 },

  // onboarding mock visuals
  mockCardBack: { position: 'absolute', width: 250, height: 150, borderRadius: 28, backgroundColor: '#191919', top: -14 },
  mockCard: { width: '100%', backgroundColor: 'rgba(30,30,30,0.88)', borderRadius: 28, padding: 20, paddingBottom: 16 },
  mockText: { fontSize: 15.5, lineHeight: 22, fontWeight: '500', color: '#ffffff' },
  mockRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 18 },
  mockPlus: { width: 32, height: 32, borderRadius: 999, backgroundColor: '#333333', alignItems: 'center', justifyContent: 'center' },
  mockPill: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#333333', borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12 },
  mockPillTxt: { fontSize: 12.5, fontWeight: '600', color: '#ffffff' },
  mockSend: { width: 34, height: 34, borderRadius: 999, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  mockStackCard: { position: 'absolute', width: '100%', maxWidth: 320, height: 128, borderRadius: 28, padding: 18, justifyContent: 'center' },
  mockTile: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#333333', alignItems: 'center', justifyContent: 'center' },
  mockLine: { height: 9, borderRadius: 999, backgroundColor: '#3d3d3d' },
  mockGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', maxWidth: 270 },
  mockTileBig: { width: 62, height: 62, borderRadius: 20, backgroundColor: '#1e1e1e', alignItems: 'center', justifyContent: 'center' },
  mockBadge: { backgroundColor: '#232323', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 18, marginTop: 20 },
  mockBadgeTxt: { fontSize: 14.5, fontWeight: '700', color: '#ffffff' },

  // Exact screenshot-matched chrome, home, chat, settings & Paynow styles
  refTopBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 10 },
  circleBtn: { width: 46, height: 46, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.09)', alignItems: 'center', justifyContent: 'center' },
  avatarCircle: { width: 40, height: 40, borderRadius: 999, borderWidth: 0, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  brandPicker: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 4, paddingVertical: 6 },
  brandTitle: { fontSize: 18, fontWeight: '700', color: '#ffffff' },
  brandSub: { fontSize: 17, fontWeight: '400', color: '#a1a1aa' },
  topCapsule: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'transparent', borderRadius: 999, paddingHorizontal: 8, height: 46, gap: 4 },
  capsuleIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 999 },

  homeRoot: { flex: 1, backgroundColor: '#000000' },
  homeScroll: { flexGrow: 1, justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: 24, paddingBottom: 16 },
  homeHero: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 70, paddingBottom: 40 },
  homeGreeting: { fontSize: 30, fontWeight: '500', color: '#f4f4f5', textAlign: 'center', marginTop: 20, letterSpacing: -0.4 },
  homeQuotaPill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, marginTop: 18 },
  quotaDot: { width: 7, height: 7, borderRadius: 99 },
  homeQuotaTxt: { fontSize: 12.5, fontWeight: '600', color: '#d4d4d8' },
  homeSuggestions: { gap: 18, paddingBottom: 18 },
  homeSuggestionRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  homeSuggestionTxt: { flex: 1, fontSize: 17, fontWeight: '500', color: '#e4e4e7', lineHeight: 23 },
  homeFooter: { paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
  chatTaskToggle: { alignSelf: 'center', flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 999, padding: 3 },
  togglePill: { paddingHorizontal: 22, paddingVertical: 7, borderRadius: 999 },
  togglePillActive: { backgroundColor: '#000000' },
  toggleTxt: { fontSize: 13.5, fontWeight: '600', color: '#d4d4d8' },
  toggleTxtActive: { color: '#ffffff' },

  composerPill: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 34,
    paddingHorizontal: 14,
    paddingVertical: 11,
    minHeight: 72,
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  pillPlus: { width: 46, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  pillInput: { flex: 1, fontSize: 17, lineHeight: 24, color: '#ffffff', paddingTop: 10, paddingBottom: 10, minHeight: 46, maxHeight: 160 },
  pillMic: { width: 36, height: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  pillVoiceBtn: { width: 46, height: 46, borderRadius: 999, backgroundColor: '#1f3b8f', alignItems: 'center', justifyContent: 'center' },
  pillSendActive: { backgroundColor: '#3b82f6' },

  usageStrip: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  usageStripRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  usageStripTxt: { fontSize: 11.5, color: '#a1a1aa' },
  usageTrack: { height: 4, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden', marginTop: 4 },
  usageFill: { height: '100%', borderRadius: 99 },
  usageUpgradeTag: { fontSize: 12, fontWeight: '700', color: '#60a5fa' },

  userBubbleRow: { flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 18 },
  userBubble: { backgroundColor: '#17171a', borderRadius: 24, paddingHorizontal: 18, paddingVertical: 12, maxWidth: '82%' },
  userBubbleTxt: { fontSize: 16, lineHeight: 22, color: '#ffffff', fontWeight: '500' },
  assistantBlock: { marginBottom: 22, paddingHorizontal: 2 },
  aiCaption: { fontSize: 12.5, color: '#71717a', marginTop: 4 },

  settingsSheetRoot: { flex: 1, backgroundColor: '#000000' },
  sheetGrabberWrap: { alignItems: 'center', paddingTop: 10, paddingBottom: 4 },
  sheetGrabber: { width: 40, height: 4, borderRadius: 99, backgroundColor: '#3f3f46' },
  sheetHeaderRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 6 },
  settingsScroll: { paddingHorizontal: 18, paddingBottom: 36 },
  settingsBigTitle: { fontSize: 32, fontWeight: '700', color: '#ffffff', marginBottom: 20, marginTop: 4 },
  setSectionTitle: { fontSize: 12, fontWeight: '700', color: '#71717a', letterSpacing: 0.8, marginTop: 22, marginBottom: 9, marginLeft: 8 },
  setGroup: { backgroundColor: '#141416', borderRadius: 22, overflow: 'hidden', borderWidth: 0 },
  setRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 16 },
  setRowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.07)' },
  setRowLabel: { flex: 1, fontSize: 16.5, fontWeight: '500', color: '#f4f4f5' },
  setRowValue: { fontSize: 15, color: '#a1a1aa', marginRight: 6 },
  setQuotaCard: { backgroundColor: '#141416', borderRadius: 18, padding: 16, marginTop: 12, borderWidth: 0 },
  setQuotaLabel: { fontSize: 13.5, color: '#d4d4d8', fontWeight: '500' },
  setQuotaPct: { fontSize: 13, color: '#a1a1aa', fontWeight: '700' },

  smallCloseBtn: { width: 32, height: 32, borderRadius: 99, backgroundColor: '#27272a', alignItems: 'center', justifyContent: 'center' },
  proSub: { fontSize: 13, color: '#a1a1aa', marginBottom: 14 },
  pkgCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#141416', borderRadius: 18, padding: 16, marginBottom: 10, borderWidth: 0 },
  pkgCardActive: { backgroundColor: '#131d36' },
  pkgName: { fontSize: 16, fontWeight: '700', color: '#ffffff' },
  pkgDesc: { fontSize: 12.5, color: '#a1a1aa', marginTop: 4 },
  pkgPrice: { fontSize: 16, fontWeight: '800', color: '#ffffff', marginLeft: 10 },
  pkgBadge: { backgroundColor: '#1f3b8f', borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2 },
  pkgBadgeTxt: { fontSize: 9.5, fontWeight: '800', color: '#dbeafe', letterSpacing: 0.5 },
  paynowLabel: { fontSize: 11, fontWeight: '700', color: '#71717a', letterSpacing: 1, marginTop: 10, marginBottom: 8 },
  methodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: '#222226' },
  methodChipActive: { backgroundColor: '#ffffff' },
  methodChipTxt: { fontSize: 13, fontWeight: '700', color: '#e4e4e7' },

  // Full-screen sidebar matching IMG_0181.png
  refDrawerOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000000', zIndex: 50 },
  refDrawerRoot: { flex: 1, backgroundColor: '#000000' },
  refDrawerHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12 },
  refDrawerBrand: { fontSize: 22, fontWeight: '700', color: '#ffffff', letterSpacing: -0.3 },
  refDrawerSearchBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    marginHorizontal: 18, marginBottom: 12, paddingHorizontal: 16, paddingVertical: 11,
    borderRadius: 999, backgroundColor: '#161618', borderWidth: 0,
  },
  refDrawerSearchInput: { flex: 1, fontSize: 15.5, color: '#ffffff' },
  refDrawerScroll: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 24 },
  refNavRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingHorizontal: 6, borderRadius: 14 },
  refNavLabel: { flex: 1, fontSize: 17.5, fontWeight: '500', color: '#f4f4f5' },
  refSectionLabel: { fontSize: 15.5, fontWeight: '500', color: '#71717a', marginBottom: 10, paddingHorizontal: 6 },
  refAllHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 6, marginBottom: 4 },
  refDrawerEmpty: { fontSize: 14, color: '#71717a', paddingHorizontal: 6, paddingVertical: 12 },
  refConvRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 18, marginBottom: 2 },
  refConvRowActive: { backgroundColor: '#17171a' },
  refConvTitle: { flex: 1, fontSize: 16.5, fontWeight: '500', color: '#e4e4e7' },
  refDrawerBottom: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 18, paddingVertical: 12,
    borderTopWidth: 0, borderTopColor: 'rgba(255,255,255,0.05)',
    backgroundColor: '#000000',
  },
  refGearBtn: { width: 46, height: 46, borderRadius: 999, backgroundColor: '#1b1b1f', alignItems: 'center', justifyContent: 'center' },
  refUpgradePill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#1b1b1f', borderRadius: 999, height: 46, paddingHorizontal: 18 },
  refUpgradeTxt: { fontSize: 15.5, fontWeight: '600', color: '#f4f4f5' },
  refChatFab: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#4e95ff', borderRadius: 999, height: 46, paddingHorizontal: 20 },
  refChatFabTxt: { fontSize: 15.5, fontWeight: '700', color: '#ffffff' },

  // Chat UX improvements
  activeModeChipRow: { flexDirection: 'row', paddingHorizontal: 8, marginBottom: 8 },
  activeModeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#131d36', borderWidth: 0, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
  activeModeChipTxt: { fontSize: 12.5, fontWeight: '600', color: '#93c5fd', textTransform: 'capitalize' },
  errCard: { backgroundColor: '#1f1215', borderWidth: 0, borderRadius: 16, padding: 14, gap: 10 },
  errUpgradeBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#60a5fa', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  errUpgradeTxt: { fontSize: 13, fontWeight: '700', color: '#000000' },

  voiceTranscriptCard: {
    backgroundColor: '#141416',
    borderRadius: 22,
    borderWidth: 0,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginTop: 28,
    width: '100%',
  },
  voiceSendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#3b82f6',
    borderRadius: 999,
    paddingVertical: 14,
    paddingHorizontal: 26,
    alignSelf: 'center',
    marginTop: 18,
  },
  voiceSendTxt: { color: '#ffffff', fontSize: 15.5, fontWeight: '700' },

  // IMG_0182 thinking timeline & stop button
  thinkTimeline: { paddingHorizontal: 4, paddingVertical: 10, gap: 10 },
  thinkStep: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  thinkTitle: { fontSize: 15.5, fontWeight: '600', color: '#f4f4f5' },
  thinkRailWrap: { width: 28, alignItems: 'center', gap: 4 },
  thinkRailLine: { width: 1.5, height: 22, backgroundColor: 'rgba(255,255,255,0.16)' },
  thinkSub: { flex: 1, fontSize: 15, color: '#d4d4d8', lineHeight: 21 },
  composerPillCompact: {
  },
  pillIdleBtn: {
    backgroundColor: '#363638',
    borderWidth: 0,
  },
  pillStopBtn: { backgroundColor: '#363638' },
  recordingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(59,130,246,0.10)',
    borderRadius: 34,
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 64,
  },
  recordingDot: { width: 11, height: 11, borderRadius: 99, backgroundColor: '#ef4444' },
  recordingTime: { fontFamily: MONO, fontSize: 14, color: '#f4f4f5', minWidth: 46 },
  recordingCancelBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(248,113,113,0.14)',
  },
  recordingSendBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3b82f6',
  },
  eduLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: '#71717a',
    marginBottom: 8,
  },
  eduChip: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  eduChipActive: { backgroundColor: '#2563eb' },
  eduTile: {
    width: '47.5%',
    borderRadius: 20,
    padding: 16,
  },
  signOutBtn: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    backgroundColor: '#2a1619',
    borderWidth: 0,
  },
  signOutBtnTxt: { color: '#f87171', fontSize: 15, fontWeight: '700' },

  // Image ask-before-acting quick chips
  imgAskChip: { backgroundColor: '#171a24', borderWidth: 0, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  imgAskChipTxt: { fontSize: 13, fontWeight: '600', color: '#dbeafe' },

  // Library screen matching IMG_0184.png
  libSectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginTop: 18, marginBottom: 14 },
  libSectionTitle: { fontSize: 20, fontWeight: '700', color: '#f4f4f5' },
  libChevronBtn: { width: 36, height: 36, borderRadius: 999, backgroundColor: '#161618', alignItems: 'center', justifyContent: 'center' },
  libDocCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, backgroundColor: '#141416', borderRadius: 22, paddingHorizontal: 20, paddingVertical: 18, borderWidth: 0 },
  libDocTitle: { fontSize: 16.5, fontWeight: '600', color: '#f4f4f5' },
  libDocDate: { fontSize: 14, color: '#a1a1aa', marginTop: 6 },
  libStyleCard: { height: 150, borderRadius: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 10, borderWidth: 0 },
  libStyleTxt: { fontSize: 16, fontWeight: '600', color: '#d4d4d8', textAlign: 'center', lineHeight: 22 },
  libMediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 },

  // Polished grouped SixMinds mode bottom sheet (IMG_0185 improvement)
  modeSheet: {
    backgroundColor: '#0e0f13',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 18,
    paddingBottom: 30,
    borderTopWidth: 0,
  },
  modeSheetGrabberWrap: { alignItems: 'center', paddingTop: 10, paddingBottom: 12 },
  modeSheetHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, paddingHorizontal: 4 },
  modeSheetTitle: { fontSize: 21, fontWeight: '700', color: '#ffffff', letterSpacing: -0.3 },
  modeSheetSub: { fontSize: 12.5, color: '#8b909a', marginTop: 3 },
  modeGroupCard: {
    backgroundColor: '#15161b',
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 0,
  },
  modeRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 13,
  },
  modeRowItemActive: { backgroundColor: 'rgba(59,130,246,0.12)' },
  modeRowDivider: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  modeIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeIconBadgeActive: { backgroundColor: 'rgba(59,130,246,0.22)' },
  modeRowTitle: { fontSize: 16, fontWeight: '600', color: '#f4f4f5' },
  modeRowSub: { fontSize: 12.5, color: '#9ca3af', marginTop: 2 },
  modeUpgradeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#15161b',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 15,
    marginTop: 14,
    borderWidth: 0,
  },
  modeUpgradeLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  modeUpgradeTxt: { fontSize: 15.5, fontWeight: '700', color: '#f4f4f5' },
  // Customize screen matching IMG_0190.png
  custRoot: { flex: 1, backgroundColor: '#000000' },
  custSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 18,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#161618',
    borderWidth: 0,
  },
  custSearchInput: { flex: 1, color: '#f4f4f5', fontSize: 15, paddingVertical: 0 },
  custTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 10,
  },
  custTabPill: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'transparent',
  },
  custTabPillActive: { backgroundColor: '#1c1c1e' },
  custTabTxt: { fontSize: 15, fontWeight: '500', color: '#9ca3af' },
  custTabTxtActive: { color: '#f4f4f5', fontWeight: '600' },
  custScroll: { paddingBottom: 40 },
  custHero: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 10 },
  custTitle: { fontSize: 28, fontWeight: '600', color: '#f4f4f5', letterSpacing: -0.4 },
  custSubtitle: { fontSize: 15, color: '#9ca3af', marginTop: 6 },
  custSection: { marginTop: 24 },
  custSectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  custSectionTitle: { fontSize: 15.5, fontWeight: '500', color: '#9ca3af' },
  custCount: { fontSize: 13, color: '#71717a', marginLeft: 'auto' },
  custList: { paddingHorizontal: 20 },
  custRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    gap: 14,
  },
  custIconTile: {
    width: 46,
    height: 46,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: '#141416',
    borderWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  custRowText: { flex: 1, justifyContent: 'center' },
  custRowTitle: { fontSize: 17, fontWeight: '600', color: '#f4f4f5' },
  custRowDesc: { fontSize: 14.5, color: '#9ca3af', marginTop: 2 },
  custPlusBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  custEmpty: { color: '#71717a', fontSize: 14.5, paddingHorizontal: 20, paddingVertical: 16 },
  custCustomBox: {
    marginHorizontal: 20,
    marginTop: 22,
    padding: 16,
    borderRadius: 18,
    backgroundColor: '#111113',
    borderWidth: 0,
  },
  custCustomLabel: { fontSize: 14, fontWeight: '600', color: '#f4f4f5', marginBottom: 10 },
  custInput: {
    backgroundColor: '#1a1a1d',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#f4f4f5',
    fontSize: 14.5,
  },
  custAddBtn: {
    marginTop: 12,
    borderRadius: 999,
    backgroundColor: '#f4f4f5',
    paddingVertical: 12,
    alignItems: 'center',
  },
  custAddBtnTxt: { color: '#000000', fontSize: 14, fontWeight: '700' },
  custNotice: { color: '#9ca3af', fontSize: 12.5, marginTop: 10, lineHeight: 18 },
  custPlusBtnActive: {
    borderRadius: 999,
    backgroundColor: 'rgba(52,211,153,0.14)',
  },
  custFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  custFilterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#161618',
    borderWidth: 0,
  },
  custFilterChipActive: {
    backgroundColor: '#f4f4f5',
  },
  custFilterTxt: { fontSize: 13, fontWeight: '600', color: '#a1a1aa' },
  custFilterTxtActive: { color: '#000000' },
  custRefreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: '#161618',
    alignItems: 'center',
    justifyContent: 'center',
  },
  connSheet: {
    backgroundColor: '#121214',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 32,
    borderTopWidth: 0,
  },
  connSheetHead: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 6 },
  connHeroTile: {
    width: 58,
    height: 58,
    borderRadius: 16,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  connSheetTitle: { fontSize: 21, fontWeight: '700', color: '#f4f4f5' },
  connStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  connStatusDot: { width: 8, height: 8, borderRadius: 4 },
  connStatusTxt: { fontSize: 13, fontWeight: '600', color: '#a1a1aa' },
  connSheetDesc: { fontSize: 15, color: '#d4d4d8', lineHeight: 22, marginTop: 16 },
  connServerUrl: { fontSize: 12.5, color: '#60a5fa', marginTop: 6 },
  connCapsBox: {
    marginTop: 16,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#1a1a1d',
    gap: 10,
  },
  connCapRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  connCapTxt: { fontSize: 14, color: '#e4e4e7', flex: 1 },
  connActionRow: { flexDirection: 'row', gap: 10, marginTop: 20 },
  connPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: '#f4f4f5',
  },
  connDisconnectBtn: {
    backgroundColor: '#2a1619',
    borderWidth: 0,
  },
  connPrimaryBtnTxt: { fontSize: 15, fontWeight: '700', color: '#000000' },
  connSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: '#1f1f23',
    borderWidth: 0,
  },
  connSecondaryBtnTxt: { fontSize: 15, fontWeight: '600', color: '#f4f4f5' },
  // Notebooks screens matching IMG_0194.png & IMG_0195.png
  nbRoot: { flex: 1, backgroundColor: '#000000' },
  nbIntroTop: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10 },
  nbIntroCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  nbIntroTitle: { fontSize: 28, fontWeight: '600', color: '#f4f4f5', marginTop: 22, letterSpacing: -0.4 },
  nbIntroSub: { fontSize: 15.5, color: '#9ca3af', marginTop: 10, textAlign: 'center' },
  nbPoweredRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  nbPoweredTxt: { fontSize: 15.5, fontWeight: '500', color: '#a1a1aa' },
  nbFeatureList: { marginTop: 34, gap: 18, alignSelf: 'center' },
  nbFeatureRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  nbFeatureIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#18181b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nbFeatureTxt: { fontSize: 17, fontWeight: '500', color: '#f4f4f5' },
  nbStartBtn: {
    marginTop: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#25429e',
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 999,
  },
  nbStartBtnTxt: { fontSize: 16, fontWeight: '600', color: '#f4f4f5' },
  nbIntroFoot: {
    fontSize: 12.5,
    lineHeight: 18,
    color: '#9ca3af',
    textAlign: 'center',
    paddingHorizontal: 26,
    paddingBottom: 20,
  },
  nbCreateScroll: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 32 },
  nbCreateLabel: { fontSize: 16, fontWeight: '600', color: '#f4f4f5', marginBottom: 14 },
  nbCreateInput: {
    fontSize: 32,
    fontWeight: '600',
    color: '#f4f4f5',
    paddingVertical: 6,
    marginBottom: 28,
    letterSpacing: -0.5,
  },
  nbTemplateRow: { gap: 12, paddingRight: 16 },
  nbTemplateCard: {
    width: 210,
    minHeight: 148,
    borderRadius: 20,
    backgroundColor: '#141416',
    padding: 16,
    borderWidth: 0,
  },
  nbTemplateCardActive: {
    backgroundColor: '#192a61',
  },
  nbTemplateTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  nbCheckBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nbTemplateTitle: { fontSize: 16.5, fontWeight: '600', color: '#f4f4f5' },
  nbTemplateDesc: { fontSize: 13.5, lineHeight: 19, color: '#cbd5e1', marginTop: 6 },
  nbCreateFooter: { paddingHorizontal: 20, paddingBottom: 18, paddingTop: 10 },
  nbCreateBtn: {
    borderRadius: 999,
    backgroundColor: '#1c1c1e',
    paddingVertical: 16,
    alignItems: 'center',
  },
  nbCreateBtnActive: { backgroundColor: '#f4f4f5' },
  nbCreateBtnTxt: { fontSize: 16, fontWeight: '600', color: '#71717a' },
  nbCreateBtnTxtActive: { color: '#000000' },
  nbDetailScroll: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40, gap: 14 },
  nbDetailHero: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'center', marginBottom: 4 },
  nbDetailBadgeTxt: { fontSize: 13.5, fontWeight: '600', color: '#93c5fd' },
  nbStartChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingVertical: 14,
  },
  nbStartChatTxt: { fontSize: 15, fontWeight: '700', color: '#000000' },
  nbCard: {
    backgroundColor: '#121214',
    borderRadius: 18,
    padding: 16,
    borderWidth: 0,
    gap: 10,
  },
  nbCardTitle: { fontSize: 15, fontWeight: '600', color: '#f4f4f5' },
  nbMutedTxt: { fontSize: 13.5, color: '#71717a' },
  nbSourceInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nbSourceInput: {
    flex: 1,
    backgroundColor: '#1c1c1f',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    color: '#f4f4f5',
    fontSize: 14,
  },
  nbAddSrcBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#f4f4f5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nbSourceItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 0,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  nbSourceTxt: { flex: 1, color: '#e4e4e7', fontSize: 13.5, lineHeight: 19 },
  nbInstrInput: {
    backgroundColor: '#1c1c1f',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#f4f4f5',
    fontSize: 14,
    minHeight: 84,
    textAlignVertical: 'top',
  },
  nbSaveBtn: {
    alignSelf: 'flex-end',
    backgroundColor: '#25429e',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  nbSaveBtnTxt: { color: '#f4f4f5', fontSize: 13.5, fontWeight: '600' },
  nbListCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#141416',
    borderRadius: 18,
    padding: 15,
    borderWidth: 0,
  },
  nbListIcon: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#192a61',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nbListTitle: { fontSize: 16.5, fontWeight: '600', color: '#f4f4f5' },
  nbListSub: { fontSize: 13, color: '#9ca3af', marginTop: 2 },
  // Improved Settings screen styles (borderless)
  setIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 13,
  },
  setHeroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#131316',
    borderRadius: 22,
    padding: 16,
    marginBottom: 12,
  },
  setHeroName: { fontSize: 18, fontWeight: '700', color: '#f4f4f5' },
  setHeroEmail: { fontSize: 13, color: '#9ca3af', marginTop: 2 },
  setPlanBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(59,130,246,0.18)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginTop: 7,
  },
  setPlanBadgeTxt: { fontSize: 11.5, fontWeight: '600', color: '#93c5fd' },
  setUpgradeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    padding: 15,
    overflow: 'hidden',
    marginBottom: 10,
  },
  setUpgradeIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(96,165,250,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  setUpgradeTitle: { fontSize: 15.5, fontWeight: '700', color: '#f4f4f5' },
  setUpgradeSub: { fontSize: 12.5, color: '#cbd5e1', marginTop: 2 },
  setUpgradePill: {
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  setUpgradePillTxt: { fontSize: 12.5, fontWeight: '700', color: '#000000' },
  setBrandFoot: {
    textAlign: 'center',
    color: '#71717a',
    fontSize: 12.5,
    fontWeight: '500',
    marginTop: 20,
    marginBottom: 10,
  },
  // Settings screen matching IMG_0197 & IMG_0198 (pure black, borderless)
  setRefHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 12,
  },
  setRefHeaderTitle: { fontSize: 18, fontWeight: '700', color: '#f4f4f5' },
  setRefPromoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#141416',
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 18,
    marginBottom: 18,
  },
  setRefPromoTitle: { fontSize: 17, fontWeight: '700', color: '#f4f4f5' },
  setRefPromoSub: { fontSize: 14, lineHeight: 20, color: '#9ca3af', marginTop: 4 },
  setRefUpgradeBtn: {
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 11,
  },
  setRefUpgradeTxt: { fontSize: 15, fontWeight: '700', color: '#000000' },
  setRefGroup: {
    backgroundColor: '#141416',
    borderRadius: 24,
    overflow: 'hidden',
    marginBottom: 18,
  },
  setRefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 14,
  },
  setRefDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  setRefIcon: { width: 28, textAlign: 'center' },
  setRefRowLabel: { flex: 1, fontSize: 16.5, fontWeight: '600', color: '#f4f4f5' },
  setRefRowValue: { fontSize: 15, color: '#9ca3af', maxWidth: 145 },
  setRefSingleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#141416',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 14,
    marginBottom: 18,
  },
  setRefSingleSub: { fontSize: 14, color: '#9ca3af', marginTop: 2 },
  setRefLogoutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#141416',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 17,
    gap: 14,
    marginBottom: 26,
  },
  setRefLogoutTxt: { fontSize: 16.5, fontWeight: '600', color: '#ef4444' },
  // Modern AuthView (borderless, matches SixMinds dark theme)
  authModernRoot: { flex: 1, backgroundColor: '#000000' },
  authTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  authModernScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 32,
  },
  authHero: {
    alignItems: 'center',
    marginBottom: 28,
  },
  authModernTitle: {
    fontSize: 29,
    fontWeight: '700',
    color: '#f4f4f5',
    marginTop: 16,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  authModernSub: {
    fontSize: 15,
    lineHeight: 21,
    color: '#9ca3af',
    marginTop: 8,
    textAlign: 'center',
    paddingHorizontal: 12,
  },
  authModernSegment: {
    flexDirection: 'row',
    backgroundColor: '#141416',
    borderRadius: 999,
    padding: 4,
    marginBottom: 18,
  },
  authModernSegBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 999,
    alignItems: 'center',
  },
  authModernSegBtnActive: {
    backgroundColor: '#27272a',
  },
  authModernSegTxt: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#9ca3af',
  },
  authModernSegTxtActive: {
    color: '#f4f4f5',
  },
  authErrBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(239,68,68,0.14)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  authErrBannerTxt: {
    flex: 1,
    color: '#fca5a5',
    fontSize: 13.5,
    lineHeight: 19,
  },
  authFieldStack: {
    gap: 12,
  },
  authInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#141416',
    borderRadius: 18,
    paddingHorizontal: 16,
    height: 56,
  },
  authInputIcon: {
    marginRight: 12,
  },
  authInputText: {
    flex: 1,
    color: '#f4f4f5',
    fontSize: 15.5,
    paddingVertical: 0,
  },
  authPrimaryPill: {
    marginTop: 22,
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authPrimaryPillTxt: {
    fontSize: 16,
    fontWeight: '700',
    color: '#000000',
  },
  authSwitchLink: {
    alignSelf: 'center',
    marginTop: 20,
  },
  authSwitchTxt: {
    fontSize: 14,
    color: '#9ca3af',
  },
  authSwitchAccent: {
    color: '#f4f4f5',
    fontWeight: '600',
  },
  authBrandFoot: {
    textAlign: 'center',
    color: '#71717a',
    fontSize: 12.5,
    fontWeight: '500',
    marginTop: 30,
  },

  // Plus attachment/mode bottom sheet matching IMG_0199.png (borderless)
  plusSheet: {
    backgroundColor: '#141416',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 30,
    maxHeight: '88%',
  },
  plusQuickRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
    marginBottom: 16,
  },
  plusQuickTile: {
    flex: 1,
    backgroundColor: '#232326',
    borderRadius: 22,
    paddingVertical: 20,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  plusQuickTxt: {
    fontSize: 14.5,
    fontWeight: '600',
    color: '#f4f4f5',
  },
  plusList: {
    gap: 4,
  },
  plusListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 16,
  },
  plusListRowActive: {
    backgroundColor: 'rgba(59,130,246,0.14)',
  },
  plusListTitle: {
    fontSize: 15.5,
    fontWeight: '600',
    color: '#f4f4f5',
  },
  plusSectionLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: '#71717a',
    paddingHorizontal: 14,
    marginTop: 12,
    marginBottom: 2,
  },

  // Image generation centered percentage loader (borderless)
  imgGenBox: {
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: '#121318',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  imgGenCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    width: '100%',
    paddingHorizontal: 36,
  },
  imgGenRingWrap: {
    width: 94,
    height: 94,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imgGenSpinner: {
    position: 'absolute',
    width: 94,
    height: 94,
    borderRadius: 47,
    borderWidth: 3.5,
    borderColor: 'rgba(255,255,255,0.1)',
    borderTopColor: '#60a5fa',
    borderRightColor: '#93c5fd',
  },
  imgGenPct: {
    fontSize: 22,
    fontWeight: '700',
    color: '#f4f4f5',
    letterSpacing: -0.4,
  },
  imgGenTrack: {
    width: '68%',
    height: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
  },
  imgGenFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#60a5fa',
  },

  // Generated image download buttons
  imgDownloadBtn: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15,15,18,0.78)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  imgDownloadTxt: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#ffffff',
  },
  imgDownloadBadgeSmall: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(15,15,18,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxActions: {
    position: 'absolute',
    top: 52,
    right: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 20,
  },
  lightboxSaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 9,
  },
  lightboxSaveTxt: {
    fontSize: 14,
    fontWeight: '700',
    color: '#000000',
  },

  // Professional Storage Dashboard (borderless)
  storageHeroCard: {
    backgroundColor: '#141416',
    borderRadius: 24,
    padding: 20,
    gap: 12,
    overflow: 'hidden',
  },
  storageBigNum: {
    fontSize: 30,
    fontWeight: '700',
    color: '#f4f4f5',
    letterSpacing: -0.6,
  },
  storageLimitTxt: {
    fontSize: 16,
    fontWeight: '600',
    color: '#9ca3af',
  },
  storageTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
  },
  storageFill: {
    height: '100%',
    borderRadius: 999,
  },
  storageSubTxt: {
    fontSize: 13.5,
    color: '#9ca3af',
  },
  storageUpgradeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingVertical: 15,
  },
  storageUpgradeTxt: {
    fontSize: 15,
    fontWeight: '700',
    color: '#000000',
  },
  storageClearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#1d1214',
    borderRadius: 999,
    paddingVertical: 14,
  },
  storageClearTxt: {
    fontSize: 15,
    fontWeight: '600',
    color: '#f87171',
  },
});
