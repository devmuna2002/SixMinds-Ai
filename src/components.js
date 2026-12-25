import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Easing, Image as RNImage, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather, Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';

// Pure-black modern palette matching the target mobile UI screenshots:
// pitch black canvas, subtle elevated dark surfaces, deep blue bottom glow.
export const COLORS = {
  ink: '#ffffff',
  inkSoft: '#c9cdd6',
  inkFaint: '#8b909a',
  purple: '#4f7cff',
  violet: '#3b82f6',
  pink: '#60a5fa',
  magenta: '#2563eb',
  blueGlowTop: '#000000',
  blueGlowMid: '#070e28',
  blueGlowBot: '#132563',
  voiceBlue: '#1f3b8f',
  lavenderTop: '#000000',
  lavenderMid: '#000000',
  lavenderBottom: '#000000',
  card: '#141416',
  cardElevated: '#1c1c1f',
  black: '#000000',
  hairline: 'rgba(255,255,255,0.09)',
  threadLine: '#27272a',
  bubble: '#17171a',
  green: '#4ade80',
  amber: '#fbbf24',
  red: '#f87171',
};

// Official SixMinds animated wireframe logo (uses assets/6minds-logo.png)
// with a smooth, subtle breathing scale + glow pulse.
const SIXMINDS_LOGO_SRC = require('../assets/6minds-logo.png');

export function SixMindsLogo({ size = 56, animate = true }) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!animate) return undefined;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 2200, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [animate, pulse]);

  const scale = useMemo(
    () => pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] }),
    [pulse]
  );
  const opacity = useMemo(
    () => pulse.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }),
    [pulse]
  );

  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale }],
        opacity,
      }}
    >
      <RNImage
        source={SIXMINDS_LOGO_SRC}
        style={{ width: size, height: size }}
        resizeMode="contain"
      />
    </Animated.View>
  );
}

// Keep LixSpark alias for backwards compatibility
export const LixSpark = SixMindsLogo;

const DOODLE_ICONS = ['chatbubble-outline', 'sparkles-outline', 'bulb-outline', 'code-slash-outline', 'document-text-outline'];
const DOODLE_ROTATIONS = ['-18deg', '14deg', '-10deg', '22deg', '-24deg', '12deg', '-14deg'];

export const ChatDoodleBackground = React.memo(function ChatDoodleBackground({ light = false }) {
  const tint = light ? '#1e293b' : '#cbd5e1';
  const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const cols = [0, 1, 2, 3, 4, 5, 6];
  return (
    <View style={[StyleSheet.absoluteFill, { overflow: 'hidden', opacity: light ? 0.07 : 0.075 }]} pointerEvents="none">
      {rows.map((r) => (
        <View
          key={r}
          style={{
            flex: 1,
            flexDirection: 'row',
            justifyContent: 'space-around',
            alignItems: 'center',
            transform: [{ translateX: r % 2 === 0 ? -10 : 12 }],
          }}
        >
          {cols.map((c) => {
            const idx = r * cols.length + c;
            const rot = DOODLE_ROTATIONS[idx % DOODLE_ROTATIONS.length];
            const isLogo = idx % 3 !== 2;
            const size = 18 + (idx % 3) * 4;
            return (
              <View key={c} style={{ transform: [{ rotate: rot }], padding: 2 }}>
                {isLogo ? (
                  <RNImage
                    source={SIXMINDS_LOGO_SRC}
                    style={{ width: size, height: size, tintColor: tint }}
                    resizeMode="contain"
                  />
                ) : (
                  <Ionicons
                    name={DOODLE_ICONS[(idx >> 1) % DOODLE_ICONS.length]}
                    size={size - 2}
                    color={tint}
                  />
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
});

export function AvatarDot({ size = 30 }) {
  return (
    <LinearGradient
      colors={['#4285f4', '#34a853', '#fbbc04', '#ea4335']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ width: size, height: size, borderRadius: size / 2 }}
    />
  );
}

// Animated "Speaking to LIX" orb — deep blue/indigo/cyan glow.
export function Orb({ active = false, size = 230 }) {
  const pulse = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: active ? 900 : 1800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: active ? 900 : 1800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulse]);

  useEffect(() => {
    spin.setValue(0);
    const rot = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: active ? 9000 : 22000, easing: Easing.linear, useNativeDriver: true })
    );
    rot.start();
    return () => rot.stop();
  }, [active, spin]);

  const scale = useMemo(
    () => pulse.interpolate({ inputRange: [0, 1], outputRange: [1, active ? 1.16 : 1.08] }),
    [pulse, active]
  );
  const rotate = useMemo(
    () => spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
    [spin]
  );
  const r = size / 2;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ width: size, height: size, transform: [{ scale }, { rotate }] }}>
        <LinearGradient
          colors={['#1d4ed8', '#3b82f6', '#60a5fa']}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={[styles.orbBall, { width: size * 0.82, height: size * 0.82, borderRadius: r, top: size * 0.02, left: size * 0.09, opacity: 0.95 }]}
        />
        <LinearGradient
          colors={['#38bdf8', '#818cf8']}
          start={{ x: 0, y: 1 }}
          end={{ x: 1, y: 0 }}
          style={[styles.orbBall, { width: size * 0.62, height: size * 0.62, borderRadius: r, top: size * 0.3, left: size * 0.04, opacity: 0.55 }]}
        />
        <LinearGradient
          colors={['#1e3a8a', '#6366f1']}
          start={{ x: 1, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={[styles.orbBall, { width: size * 0.58, height: size * 0.58, borderRadius: r, top: size * 0.06, left: size * 0.4, opacity: 0.65 }]}
        />
        <LinearGradient
          colors={['#93c5fd', '#c7d2fe']}
          start={{ x: 0.3, y: 0 }}
          end={{ x: 0.7, y: 1 }}
          style={[styles.orbBall, { width: size * 0.5, height: size * 0.5, borderRadius: r, top: size * 0.48, left: size * 0.26, opacity: 0.45 }]}
        />
      </Animated.View>
    </View>
  );
}

function seededHeights(seedStr, count) {
  let h = 2166136261;
  const s = String(seedStr || 'lix');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const out = [];
  let x = h >>> 0;
  for (let i = 0; i < count; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const v = (x % 1000) / 1000;
    out.push(4 + Math.round(Math.abs(Math.sin(i * 0.9) * 10) + v * 12));
  }
  return out;
}

export function WaveBubble({ text, seedKey }) {
  const [playing, setPlaying] = useState(false);
  const [tick, setTick] = useState(0);
  const playingRef = useRef(false);
  const heights = seededHeights(seedKey || text, 30);

  useEffect(() => {
    playingRef.current = playing;
    if (!playing) return undefined;
    const t = setInterval(() => setTick((v) => v + 1), 140);
    return () => clearInterval(t);
  }, [playing]);

  useEffect(() => () => { if (playingRef.current) { try { Speech.stop(); } catch (e) {} } }, []);

  const toggle = () => {
    if (playing) {
      try { Speech.stop(); } catch (e) {}
      setPlaying(false);
      return;
    }
    setPlaying(true);
    try {
      Speech.speak(String(text).replace(/[#*>`]/g, '').slice(0, 1200), {
        onDone: () => setPlaying(false),
        onStopped: () => setPlaying(false),
        onError: () => setPlaying(false),
      });
    } catch (e) { setPlaying(false); }
  };

  return (
    <Pressable onPress={toggle} style={styles.wave} accessibilityLabel={playing ? 'Stop reading aloud' : 'Listen to this reply'}>
      <View style={styles.wavePlay}>
        <Ionicons name={playing ? 'pause' : 'play'} size={18} color="#000" style={{ marginLeft: playing ? 0 : 2 }} />
      </View>
      <View style={styles.waveBars}>
        {heights.map((hgt, i) => {
          const lit = playing && (i % 30) === (tick % 30);
          const bh = lit ? Math.min(24, hgt + 6) : hgt;
          return <View key={i} style={[styles.bar, { height: bh, opacity: playing ? (lit ? 1 : 0.55) : 0.85 }]} />;
        })}
      </View>
    </Pressable>
  );
}

export function ChatIcon({ size = 32, animate = false }) {
  const dot = Math.max(3, size * 0.17);
  const gap = size * 0.13;
  const driver = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!animate) return undefined;
    driver.setValue(0);
    const loop = Animated.loop(
      Animated.timing(driver, { toValue: 1, duration: 1150, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => { loop.stop(); driver.setValue(0); };
  }, [animate, driver]);

  const pulses = useMemo(
    () =>
      [0, 1, 2].map((i) => {
        const s = i / 3;
        const e = (i + 1) / 3;
        const mid = (s + e) / 2;
        return {
          scale: driver.interpolate({ inputRange: [s, mid, e], outputRange: [0.72, 1.4, 0.72], extrapolate: 'clamp' }),
          opacity: driver.interpolate({ inputRange: [s, mid, e], outputRange: [0.35, 1, 0.35], extrapolate: 'clamp' }),
        };
      }),
    [driver]
  );
  const dotColors = ['#60a5fa', '#93c5fd', '#ffffff'];

  return (
    <View style={{ width: size, height: size * 0.74, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: size,
          height: size * 0.64,
          borderRadius: 999,
          backgroundColor: '#1a2036',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap,
        }}
      >
        {dotColors.map((c, i) => {
          const p = animate ? pulses[i] : null;
          return (
            <Animated.View
              key={i}
              style={{
                width: dot,
                height: dot,
                borderRadius: 999,
                backgroundColor: c,
                opacity: animate ? p.opacity : 1,
                transform: [{ scale: animate ? p.scale : 1 }],
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

// Structured chat renderer matching the screenshots:
// hollow circle bullets, subtle monospace inline code pills, dark rounded
// follow-up suggestion pills with curved return arrow, and clean code blocks.
// Markdown table renderer: header + per-column alignment (left/right/center
// from the separator row), zebra body rows, clean padded cells.
function RichTable({ header, aligns, rows, light = false }) {
  const stripMd = (c) => String(c || '').replace(/\*\*/g, '').replace(/`/g, '').replace(/^\[([^\]]+)\]\([^)]+\)$/, '$1');
  const alignOf = (ci) => (aligns[ci] === 'center' ? 'center' : aligns[ci] === 'right' ? 'right' : 'left');
  return (
    <View style={[rich.tableWrap, light && { backgroundColor: '#f4f4f5' }]}>
      <View style={[rich.tableRow, rich.tableHeadRow]}>
        {header.map((c, ci) => (
          <View key={ci} style={rich.tableCell}>
            <Text style={[rich.tableHeadText, { textAlign: alignOf(ci) }, light && { color: '#1d4ed8' }]}>{stripMd(c)}</Text>
          </View>
        ))}
      </View>
      {rows.map((r, ri) => (
        <View key={ri} style={[rich.tableRow, (ri % 2 === 1) && rich.tableRowAlt]}>
          {header.map((_, ci) => (
            <View key={ci} style={rich.tableCell}>
              <Text style={[rich.tableCellText, { textAlign: alignOf(ci) }, light && { color: '#27272a' }]}>{stripMd(r[ci] || '')}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

export function RichMessage({ text, onEditCode, onPreviewHtml, onSuggestion, light = false }) {
  const source = String(text || '').replace(/\r\n/g, '\n');
  const blocks = source.split(/```/);

  const renderInline = (line, key) => {
    const parts = line.split(/(\[[^\]]+\]\(https?:\/\/[^)]+\)|`[^`]+`|\*\*[^*]+\*\*|__[^_]+__)/g).filter(Boolean);
    return (
      <Text key={key} style={[rich.body, light && { color: '#27272a' }]}>
        {parts.map((part, i) => {
          const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
          if (link) return <Text key={i} style={rich.link} onPress={() => Linking.openURL(link[2])}>{link[1]}</Text>;
          if (part.startsWith('`') && part.endsWith('`')) {
            return <Text key={i} style={[rich.inlineCode, light && { color: '#27272a', backgroundColor: '#e4e4e7' }]}>{` ${part.slice(1, -1)} `}</Text>;
          }
          if ((part.startsWith('**') && part.endsWith('**')) || (part.startsWith('__') && part.endsWith('__'))) {
            return <Text key={i} style={[rich.strong, light && { color: '#111827' }]}>{part.slice(2, -2)}</Text>;
          }
          return <Text key={i}>{part.replace(/\*/g, '')}</Text>;
        })}
      </Text>
    );
  };

  const renderPlain = (chunk, chunkIndex) => {
    let suggestionMode = false;
    const lines = chunk.split('\n');
    const isTableSep = (s) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(String(s || '')) && String(s || '').includes('-');
    const splitTableRow = (s) => String(s || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const tableAt = (idx) => {
      if (!(lines[idx] || '').includes('|') || idx + 1 >= lines.length || !isTableSep(lines[idx + 1])) return null;
      const aligns = splitTableRow(lines[idx + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'));
      const rows = [];
      for (let j = idx + 2; j < lines.length && lines[j].trim().includes('|') && lines[j].trim(); j++) rows.push(splitTableRow(lines[j]));
      return { header: splitTableRow(lines[idx]), aligns, rows, end: idx + 1 + rows.length };
    };
    const inTable = (idx) => {
      for (let h = idx - 2; h >= 0; h--) {
        const tt = tableAt(h);
        if (tt && idx > h && idx <= tt.end) return true;
        if (!(lines[h] || '').includes('|')) break;
      }
      return false;
    };
    return lines.map((line, i) => {
      const tbl = tableAt(i);
      if (tbl) return <RichTable key={`${chunkIndex}-${i}`} header={tbl.header} aligns={tbl.aligns} rows={tbl.rows} light={light} />;
      if (inTable(i)) return null;
      const trimmed = line.trim();
      if (!trimmed) return <View key={`${chunkIndex}-${i}`} style={{ height: 8 }} />;
      if (/^#{1,3}\s+/.test(trimmed)) {
        const heading = trimmed.replace(/^#{1,3}\s+/, '').replace(/\*/g, '');
        suggestionMode = /next steps?|suggestions?|what you can do|try these|try next|recommended next|want a |want to |take this further|go further|explore next|follow-?ups?|tailored/i.test(heading);
        return <Text key={`${chunkIndex}-${i}`} style={[rich.heading, light && { color: '#111827' }]}>{heading}</Text>;
      }
      if (/^[-•○]\s+/.test(trimmed)) {
        const content = trimmed.replace(/^[-•○]\s+/, '');
        if (suggestionMode) {
          const clean = content.replace(/\*\*/g, '');
          return (
            <Pressable key={`${chunkIndex}-${i}`} onPress={() => onSuggestion && onSuggestion(clean)} style={rich.suggestion}>
              <Text style={rich.suggestionText} numberOfLines={2}>{clean}</Text>
              <Ionicons name="return-down-back-outline" size={16} color="#d4d4d8" />
            </Pressable>
          );
        }
        return (
          <View key={`${chunkIndex}-${i}`} style={rich.listRow}>
            <View style={rich.hollowBullet} />
            <View style={{ flex: 1 }}>{renderInline(content, `${chunkIndex}-${i}-t`)}</View>
          </View>
        );
      }
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const number = trimmed.match(/^\d+/)[0];
        const content = trimmed.replace(/^\d+[.)]\s+/, '');
        return (
          <View key={`${chunkIndex}-${i}`} style={rich.stepRow}>
            <View style={rich.stepNumber}><Text style={rich.stepNumberText}>{number}</Text></View>
            <View style={rich.stepContent}>{renderInline(content, `${chunkIndex}-${i}-t`)}</View>
          </View>
        );
      }
      if (/^>\s?/.test(trimmed)) {
        return <View key={`${chunkIndex}-${i}`} style={rich.quote}>{renderInline(trimmed.replace(/^>\s?/, ''), `${chunkIndex}-${i}-t`)}</View>;
      }
      if (/^([-*_])\1\1+$/.test(trimmed)) return <View key={`${chunkIndex}-${i}`} style={rich.rule} />;
      const fileLink = trimmed.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+\.(?:zip|pdf|docx?|xlsx?|pptx?|html|js|py|css|png|jpe?g)(?:\?[^)]*)?)\)$/i);
      if (fileLink) {
        return (
          <Pressable key={`${chunkIndex}-${i}`} onPress={() => Linking.openURL(fileLink[2])} style={rich.fileCard}>
            <View style={rich.fileIcon}><Ionicons name="document-text-outline" size={19} color="#93c5fd" /></View>
            <View style={rich.fileInfo}>
              <Text style={rich.fileTitle} numberOfLines={1}>{fileLink[1]}</Text>
              <Text style={rich.fileMeta}>FILE · TAP TO OPEN OR DOWNLOAD</Text>
            </View>
            <Ionicons name="download" size={18} color="#d4d4d8" />
          </Pressable>
        );
      }
      return <View key={`${chunkIndex}-${i}`}>{renderInline(line, `${chunkIndex}-${i}-t`)}</View>;
    });
  };

  return (
    <View style={rich.container}>
      {blocks.map((block, index) => {
        if (index % 2 === 0) return <View key={index}>{renderPlain(block, index)}</View>;
        const rows = block.replace(/^\n/, '').replace(/\n$/, '').split('\n');
        const first = rows[0] || '';
        const meta = first.trim().split(/\s+/).filter(Boolean);
        const language = meta[0] || 'code';
        const fileName = meta.length > 1 ? meta.slice(1).join(' ') : '';
        const code = rows.slice(1).join('\n');
        return <CodeBlockView key={index} language={language} fileName={fileName} code={code} onEdit={() => onEditCode && onEditCode(code)} onPreviewHtml={onPreviewHtml} />;
      })}
    </View>
  );
}

// ChatGPT-style writing animation for assistant replies:
//  • smooth continuous reveal of streamed text (bursts are eased out so the
//    words flow instead of jumping),
//  • a blinking block cursor at the caret while the reply is being presented.
// While waiting for the first token the chat shows the classic loader
// spinner instead. Historical / finished messages render full text at once.
export function StreamRichMessage({ text, streaming, onEditCode, onPreviewHtml, onSuggestion, light = false }) {
  const full = String(text || '');
  const target = full.length;
  const [shown, setShown] = useState(streaming ? 0 : target);
  const [cursorOn, setCursorOn] = useState(true);
  const shownRef = useRef(streaming ? 0 : target);
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);

  // Ease the visible text toward whatever has streamed in so far.
  useEffect(() => {
    if (!streaming) {
      cancelAnimationFrame(rafRef.current);
      shownRef.current = target;
      setShown(target);
      return;
    }
    lastTsRef.current = 0;
    const step = (ts) => {
      if (!lastTsRef.current) lastTsRef.current = ts;
      const dt = Math.min(64, ts - lastTsRef.current);
      lastTsRef.current = ts;
      const diff = target - shownRef.current;
      if (diff > 0) {
        // Exponential catch-up: quick for small deltas, smooth for big bursts.
        const inc = Math.max(1, Math.ceil(diff * (dt / 120)));
        shownRef.current = Math.min(target, shownRef.current + inc);
        setShown(shownRef.current);
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [streaming, target]);

  // Blink the caret like ChatGPT while generating.
  useEffect(() => {
    if (!streaming) { setCursorOn(true); return; }
    const id = setInterval(() => setCursorOn((v) => !v), 500);
    return () => clearInterval(id);
  }, [streaming]);

  const visible = streaming ? full.slice(0, shown) : full;
  // Caret only while answer text is actually being presented. Before the
  // first token arrives the chat shows the classic WorkingLoader spinner
  // instead (restored behaviour), so the two indicators never stack.
  const cursor = streaming && visible.length > 0 ? (cursorOn ? '▍' : '​') : '';
  return <RichMessage text={visible + cursor} onEditCode={onEditCode} onPreviewHtml={onPreviewHtml} onSuggestion={onSuggestion} light={light} />;
}

function CodeBlockView({ language, fileName, code, onEdit, onPreviewHtml }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      const Clipboard = require('expo-clipboard');
      await Clipboard.setStringAsync(String(code || ''));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (_) { Alert.alert('Copy unavailable', 'Clipboard access is not available.'); }
  };

  const langLabel = String(language || 'code').toLowerCase();
  const canPreview = typeof onPreviewHtml === 'function' && (langLabel === 'html' || langLabel === 'htm' || langLabel === 'svg');
  const lines = String(code || '').split('\n');

  return (
    <View style={rich.codeBox}>
      <View style={rich.codeHeader}>
        <Text style={rich.codeLang}>{langLabel}{fileName ? `  ${fileName}` : ''}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {canPreview && (
            <Pressable
              onPress={() => onPreviewHtml(langLabel === 'svg'
                ? `<!doctype html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#09090b">${code}</body></html>`
                : code, fileName || `${langLabel.toUpperCase()} preview`)}
              hitSlop={10}
              accessibilityLabel="Preview HTML"
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(59,130,246,0.18)', borderWidth: 1, borderColor: 'rgba(96,165,250,0.4)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}
            >
              <Ionicons name="play-outline" size={14} color="#93c5fd" />
              <Text style={{ color: '#93c5fd', fontSize: 12, fontWeight: '700' }}>Preview</Text>
            </Pressable>
          )}
          <Pressable onPress={copy} hitSlop={12} accessibilityLabel="Copy code" style={rich.codeCopyBtn}>
            <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={20} color={copied ? '#4ade80' : '#f4f4f5'} />
          </Pressable>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={rich.codeScroll}>
        <View>
          {lines.map((ln, li) => (
            <Text key={li} style={rich.codeLine}>
              {ln.length ? syntaxLine(ln) : ' '}
            </Text>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function syntaxLine(line) {
  const tokenRe = /(\/\/.*$|#.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\`(?:[^\`\\]|\\.)*\`|\b(?:import|from|export|default|type|interface|const|let|var|function|return|if|else|async|await|class|new|true|false|null|undefined|throw|try|catch|public|private|static|void|string|number|boolean|int|bool)\b|\.[A-Za-z_][A-Za-z0-9_]*|\b[A-Z][A-Za-z0-9_]*\b|\b[a-zA-Z_][A-Za-z0-9_]*(?=\s*\()|\b\d+(?:\.\d+)?\b)/g;
  const out = [];
  let last = 0, m, n = 0;
  const keywordRe = /^(?:import|from|export|default|type|interface|const|let|var|function|return|if|else|async|await|class|new|true|false|null|undefined|throw|try|catch|public|private|static|void|string|number|boolean|int|bool)$/;
  while ((m = tokenRe.exec(line))) {
    if (m.index > last) out.push(<Text key={n++} style={rich.codeText}>{line.slice(last, m.index)}</Text>);
    const v = m[0];
    let color = '#e5e7eb';
    if (/^(\/\/|#)/.test(v)) color = '#6272a4';
    else if (/^['"\`]/.test(v)) color = '#9ece6a';
    else if (keywordRe.test(v)) color = '#7aa2f7';
    else if (/^\d/.test(v)) color = '#ff9e64';
    else if (/^\./.test(v)) color = '#e0af68';
    else color = '#e0af68'; // Types & function calls
    out.push(<Text key={n++} style={{ color }}>{v}</Text>);
    last = m.index + v.length;
  }
  if (last < line.length) out.push(<Text key={n++} style={rich.codeText}>{line.slice(last)}</Text>);
  return out;
}

// Animated equalizer shown on the read-aloud button while TTS is speaking.
export function SpeakingBars({ color = '#60a5fa' }) {
  const wave = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(wave, { toValue: 3, duration: 720, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [wave]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2.5, height: 18 }}>
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          style={{
            width: 3.5,
            height: 14,
            borderRadius: 2,
            backgroundColor: color,
            transform: [{
              scaleY: wave.interpolate({ inputRange: [i - 0.8, i, i + 0.8], outputRange: [0.3, 1, 0.3], extrapolate: 'clamp' }),
            }],
          }}
        />
      ))}
    </View>
  );
}

// Crisp Feather icon action bar with real working actions, press highlights,
// active pill states, speechRate support, and a full More (...) menu.
export function MessageActions({ text, onEdit, onRegenerate, speechRate = 1.0, compactUser = false, onFeedback, onTeach, onCorrect }) {
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [reaction, setReaction] = useState(null); // 'up' | 'down' | null

  const copy = async () => {
    try {
      const Clipboard = require('expo-clipboard');
      await Clipboard.setStringAsync(String(text || ''));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (_) {
      Alert.alert('Copy unavailable', 'Clipboard access is not available.');
    }
  };

  const shareMsg = async () => {
    try {
      await Share.share({ message: String(text || '') });
    } catch (_) {
      Alert.alert('Share unavailable', 'Could not open the share sheet on this device.');
    }
  };

  const toggleSpeak = () => {
    if (speaking) {
      try { Speech.stop(); } catch (_) {}
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    try {
      Speech.speak(String(text || '').replace(/[#*>`]/g, '').slice(0, 1800), {
        rate: Number(speechRate) || 1.0,
        onDone: () => setSpeaking(false),
        onStopped: () => setSpeaking(false),
        onError: () => setSpeaking(false),
      });
    } catch (_) {
      setSpeaking(false);
      Alert.alert('Voice unavailable', 'Text-to-speech is not available on this device.');
    }
  };

  const openMore = () => {
    Alert.alert(
      'Message actions',
      undefined,
      [
        onRegenerate ? { text: 'Regenerate response', onPress: onRegenerate } : null,
        onEdit ? { text: 'Edit in composer', onPress: onEdit } : null,
        onCorrect ? { text: 'Correct this answer', onPress: onCorrect } : null,
        onTeach ? { text: 'Teach SixMinds', onPress: onTeach } : null,
        { text: speaking ? 'Stop reading' : 'Read aloud', onPress: toggleSpeak },
        { text: 'Copy text', onPress: copy },
        { text: 'Share', onPress: shareMsg },
        { text: 'Cancel', style: 'cancel' },
      ].filter(Boolean)
    );
  };

  if (compactUser) return null;

  const btnStyle = (active, tint) => [
    styles.actionBtn,
    active && { backgroundColor: tint },
  ];

  return (
    <View style={styles.actions}>
      <Pressable
        onPress={copy}
        hitSlop={8}
        accessibilityLabel="Copy message"
        style={({ pressed }) => [btnStyle(copied, 'rgba(74,222,128,0.16)'), pressed && styles.actionPressed]}
      >
        <Feather name={copied ? 'check' : 'copy'} size={18} color={copied ? '#4ade80' : '#d4d4d8'} />
      </Pressable>

      <Pressable
        onPress={shareMsg}
        hitSlop={8}
        accessibilityLabel="Share message"
        style={({ pressed }) => [styles.actionBtn, pressed && styles.actionPressed]}
      >
        <Feather name="share" size={18} color="#d4d4d8" />
      </Pressable>

      <Pressable
        onPress={toggleSpeak}
        hitSlop={8}
        accessibilityLabel={speaking ? 'Stop reading aloud' : 'Read aloud'}
        style={({ pressed }) => [btnStyle(speaking, 'rgba(96,165,250,0.18)'), pressed && styles.actionPressed]}
      >
        {speaking ? <SpeakingBars /> : <Feather name="volume-2" size={19} color="#d4d4d8" />}
      </Pressable>

      <Pressable
        onPress={() => { const next = reaction === 'up' ? null : 'up'; setReaction(next); if (onFeedback) onFeedback(next === 'up' ? 1 : 0); }}
        hitSlop={8}
        accessibilityLabel="Like response"
        style={({ pressed }) => [btnStyle(reaction === 'up', 'rgba(96,165,250,0.18)'), pressed && styles.actionPressed]}
      >
        <Feather name="thumbs-up" size={18} color={reaction === 'up' ? '#60a5fa' : '#d4d4d8'} />
      </Pressable>

      <Pressable
        onPress={() => { const next = reaction === 'down' ? null : 'down'; setReaction(next); if (onFeedback) onFeedback(next === 'down' ? -1 : 0); }}
        hitSlop={8}
        accessibilityLabel="Dislike response"
        style={({ pressed }) => [btnStyle(reaction === 'down', 'rgba(248,113,113,0.18)'), pressed && styles.actionPressed]}
      >
        <Feather name="thumbs-down" size={18} color={reaction === 'down' ? '#f87171' : '#d4d4d8'} />
      </Pressable>

      <Pressable
        onPress={openMore}
        hitSlop={8}
        accessibilityLabel="More actions"
        style={({ pressed }) => [styles.actionBtn, pressed && styles.actionPressed]}
      >
        <Feather name="more-horizontal" size={20} color="#d4d4d8" />
      </Pressable>
    </View>
  );
}

const rich = StyleSheet.create({
  container: { gap: 4 },
  body: { fontSize: 16, lineHeight: 24, color: '#f4f4f5', fontWeight: '400' },
  strong: { fontWeight: '700', color: '#ffffff' },
  heading: { fontSize: 18, fontWeight: '700', color: '#ffffff', marginTop: 14, marginBottom: 6 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginVertical: 4, paddingLeft: 4 },
  hollowBullet: { width: 7, height: 7, borderRadius: 99, borderWidth: 1.5, borderColor: '#d4d4d8', marginTop: 9 },
  inlineCode: { fontFamily: 'monospace', fontSize: 14, color: '#e4e4e7', backgroundColor: '#222226', borderRadius: 6 },
  codeBox: { marginVertical: 12, borderRadius: 24, overflow: 'hidden', backgroundColor: '#0e0f12', borderWidth: 0, paddingTop: 18, paddingBottom: 20 },
  codeHeader: { paddingHorizontal: 22, paddingBottom: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  codeCopyBtn: { padding: 2 },
  codeLang: { fontSize: 15, fontWeight: '700', color: '#f4f4f5', letterSpacing: 0.2 },
  codeScroll: { paddingHorizontal: 22 },
  codeLine: { fontFamily: 'monospace', fontSize: 14.5, lineHeight: 23, color: '#e5e7eb' },
  codeText: { color: '#e5e7eb' },
  codeActions: { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)', paddingHorizontal: 14, paddingVertical: 9, flexDirection: 'row', gap: 18 },
  codeAction: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  codeActionText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, color: '#d1d5db' },
  link: { color: '#60a5fa', textDecorationLine: 'underline' },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginVertical: 5, padding: 12, borderWidth: 0, borderRadius: 14, backgroundColor: '#141416' },
  stepNumber: { width: 24, height: 24, borderRadius: 8, backgroundColor: '#1d2b53', alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { fontSize: 12, fontWeight: '800', color: '#93c5fd' },
  stepContent: { flex: 1, paddingTop: 1 },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 15,
    marginVertical: 4,
    borderRadius: 999,
    borderWidth: 0,
    backgroundColor: '#141416',
  },
  suggestionText: { flex: 1, fontSize: 14.5, fontWeight: '500', color: '#f4f4f5' },
  quote: { borderLeftWidth: 3, borderLeftColor: '#3b82f6', paddingLeft: 12, marginVertical: 6 },
  rule: { height: 1, backgroundColor: 'rgba(255,255,255,0.1)', marginVertical: 10 },
  fileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, marginVertical: 6, borderWidth: 0, borderRadius: 16, backgroundColor: '#141416' },
  fileIcon: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#1d2b53', alignItems: 'center', justifyContent: 'center' },
  fileInfo: { flex: 1 },
  fileTitle: { fontSize: 14, fontWeight: '700', color: '#f4f4f5' },
  fileMeta: { fontSize: 10, color: '#9ca3af', letterSpacing: 0.6, marginTop: 2 },
  tableWrap: { marginVertical: 10, borderRadius: 16, overflow: 'hidden', backgroundColor: '#141416' },
  tableRow: { flexDirection: 'row' },
  tableHeadRow: { backgroundColor: 'rgba(59,130,246,0.16)' },
  tableRowAlt: { backgroundColor: 'rgba(255,255,255,0.04)' },
  tableCell: { flex: 1, paddingHorizontal: 10, paddingVertical: 9 },
  tableHeadText: { fontSize: 13, fontWeight: '800', color: '#93c5fd', lineHeight: 18 },
  tableCellText: { fontSize: 13.5, lineHeight: 19, color: '#e4e4e7' },
});

const styles = StyleSheet.create({
  orbBall: { position: 'absolute' },
  wave: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181b',
    borderRadius: 999,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignSelf: 'flex-start',
    maxWidth: '92%',
  },
  wavePlay: {
    width: 34, height: 34, borderRadius: 999,
    backgroundColor: '#ffffff',
    alignItems: 'center', justifyContent: 'center',
    marginRight: 10,
  },
  waveBars: { flexDirection: 'row', alignItems: 'center', height: 26 },
  bar: { width: 3, borderRadius: 2, backgroundColor: '#f2f2f2', marginRight: 3 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, marginBottom: 8, marginLeft: -6 },
  actionBtn: { width: 38, height: 38, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  actionPressed: { backgroundColor: 'rgba(255,255,255,0.1)' },
});

// Collapsible long user message bubble matching IMG_0182.png:
// truncates long prompts with a smooth dark bottom fade and bottom-right chevron pill.
export function UserMessageBubble({ text, attachmentUri, renderImage, onLongPress, light = false }) {
  const str = String(text || '');
  const isLong = str.length > 150 || str.split('\n').length > 4;
  const [expanded, setExpanded] = useState(false);

  return (
    <Pressable
      onPress={isLong ? () => setExpanded((v) => !v) : undefined}
      onLongPress={onLongPress ? () => onLongPress() : undefined}
      delayLongPress={320}
      style={({ pressed }) => [
        ubStyles.bubble,
        light && { backgroundColor: '#e8e8ec' },
        pressed && onLongPress ? { opacity: 0.78 } : null,
      ]}
      accessibilityRole={isLong ? 'button' : undefined}
      accessibilityLabel={isLong ? (expanded ? 'Collapse message' : 'Expand message') : undefined}
    >
      {!!attachmentUri && renderImage ? renderImage(attachmentUri) : null}
      {!!str && (
        <View style={isLong && !expanded ? ubStyles.collapsedWrap : undefined}>
          <Text
            style={[ubStyles.txt, light && { color: '#111827' }]}
            numberOfLines={isLong && !expanded ? 5 : undefined}
          >
            {str}
          </Text>
          {isLong && !expanded && (
            <LinearGradient
              colors={light
                ? ['rgba(232,232,236,0)', 'rgba(232,232,236,0.92)', '#e8e8ec']
                : ['rgba(23,23,26,0)', 'rgba(23,23,26,0.92)', '#17171a']}
              style={ubStyles.fade}
              pointerEvents="none"
            />
          )}
        </View>
      )}
      {isLong && (
        <View style={ubStyles.chevronRow}>
          <View style={ubStyles.chevronPill}>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={15} color={light ? '#27272a' : '#f4f4f5'} />
          </View>
        </View>
      )}
    </Pressable>
  );
}

const ubStyles = StyleSheet.create({
  bubble: {
    backgroundColor: '#17171a',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 12,
    maxWidth: '86%',
    overflow: 'hidden',
  },
  collapsedWrap: {
    maxHeight: 118,
    overflow: 'hidden',
  },
  txt: {
    fontSize: 16,
    lineHeight: 22.5,
    color: '#ffffff',
    fontWeight: '500',
  },
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 44,
  },
  chevronRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  chevronPill: {
    width: 32,
    height: 22,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// Animated matte-dark thought bubble (matching user's custom SixMinds thinking icon)
// with sweeping 3-dot wave, two trailing tail dots, and ChatGPT-style live progress.
const PROGRESS_STEPS = {
  chat: ['Understanding your request', 'Checking the conversation', 'Writing the response', 'Checking the answer'],
  think: ['Understanding requirements', 'Designing approach', 'Working through the steps', 'Verifying the result'],
  image: ['Reading your image brief', 'Planning the composition', 'Generating the image', 'Finishing the details'],
  edit: ['Reading the image', 'Planning the changes', 'Applying the edits', 'Checking the result'],
};

// Full-screen generation loader motif: dotted orbit rings (outer ring
// rotating one way, inner ring counter-rotating) like the reference.
export function DotOrbitLoader({ size = 170 }) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 2600, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const rotateRev = spin.interpolate({ inputRange: [0, 1], outputRange: ['360deg', '0deg'] });
  const blues = ['#3b82f6', '#60a5fa', '#93c5fd', '#60a5fa', '#3b82f6'];
  const ring = (count, radius, dot) =>
    Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2;
      const fade = 0.35 + 0.65 * (((i * 7) % count) / count);
      return (
        <View
          key={i}
          style={{
            position: 'absolute',
            width: dot,
            height: dot,
            borderRadius: 99,
            backgroundColor: blues[i % blues.length],
            opacity: fade,
            left: size / 2 + radius * Math.cos(a) - dot / 2,
            top: size / 2 + radius * Math.sin(a) - dot / 2,
          }}
        />
      );
    });
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={{ position: 'absolute', width: size, height: size, transform: [{ rotateZ: rotate }] }}>
        {ring(14, size * 0.38, 11)}
      </Animated.View>
      <Animated.View style={{ position: 'absolute', width: size, height: size, transform: [{ rotateZ: rotateRev }] }}>
        {ring(10, size * 0.22, 6)}
      </Animated.View>
      <View
        style={{
          position: 'absolute',
          width: 5,
          height: 5,
          borderRadius: 99,
          backgroundColor: '#60a5fa',
          left: size / 2 - 2.5,
          top: size / 2 - 2.5,
        }}
      />
    </View>
  );
}

// Dotted infinity (lemniscate) loader shown while an image is generating,
// with a bright pulse travelling around the loop and the "loading" label.
export function InfinityLoader({ width = 190, light = false, showLabel = false }) {
  const wave = useRef(new Animated.Value(0)).current;
  const COUNT = 34;
  const height = Math.round(width * 0.36);
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(wave, {
      toValue: COUNT,
      duration: 2400,
      easing: Easing.linear,
      useNativeDriver: true,
    }));
    loop.start();
    return () => loop.stop();
  }, [wave]);
  const dots = useMemo(() => {
    const color = light ? '#3f3f46' : '#f4f4f5';
    return Array.from({ length: COUNT }, (_, i) => {
      const t = (i / COUNT) * Math.PI * 2;
      const x = Math.cos(t);
      const y = Math.sin(t) * Math.cos(t);
      const sizeVar = 0.65 + 0.35 * Math.abs(Math.sin(t));
      const d = Math.max(2, width * 0.02 * sizeVar);
      return {
        d,
        color,
        left: width / 2 + x * (width / 2 - 4) - d / 2,
        top: height / 2 - y * height * 0.9 - d / 2,
        opacity: wave.interpolate({
          inputRange: [i - 1.4, i, i + 1.4],
          outputRange: [0.32, 1, 0.32],
          extrapolate: 'clamp',
        }),
        scale: wave.interpolate({
          inputRange: [i - 1.4, i, i + 1.4],
          outputRange: [0.75, 1.45, 0.75],
          extrapolate: 'clamp',
        }),
      };
    });
  }, [wave, width, height, light]);
  const box = (
    <View style={{ width, height }}>
      {dots.map((dot, i) => (
        <Animated.View key={i} style={{
          position: 'absolute',
          left: dot.left,
          top: dot.top,
          width: dot.d,
          height: dot.d,
          borderRadius: dot.d,
          backgroundColor: dot.color,
          opacity: dot.opacity,
          transform: [{ scale: dot.scale }],
        }} />
      ))}
    </View>
  );
  if (!showLabel) return box;
  return (
    <View style={{ alignItems: 'center' }}>
      {box}
      <Text style={{ marginTop: 16, fontSize: 13, fontWeight: '500', color: light ? '#909098' : '#77777f' }}>
        loading
      </Text>
    </View>
  );
}

// Small dots-morphing-into-bars working loader (three rising dots growing
// into two vertical pills), used as the compact corner working indicator.
export function WorkingLoader({ light = false, size = 28 }) {
  const wave = useRef(new Animated.Value(0)).current;
  const u = size / 30;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(wave, {
      toValue: 5,
      duration: 1350,
      easing: Easing.linear,
      useNativeDriver: false,
    }));
    loop.start();
    return () => loop.stop();
  }, [wave]);
  const specs = [
    { w: 6, rest: 6, peak: 9, off: 9 },
    { w: 7, rest: 7, peak: 12, off: 6 },
    { w: 7, rest: 8, peak: 17, off: 3 },
    { w: 7, rest: 9, peak: 30, off: 0 },
    { w: 7, rest: 8, peak: 19, off: 5 },
  ];
  const color = light ? '#27272a' : '#f4f4f5';
  return (
    <View style={{
      height: Math.round(30 * u),
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: Math.round(4 * u),
    }}>
      {specs.map((s, i) => (
        <Animated.View key={i} style={{
          width: Math.round(s.w * u),
          height: wave.interpolate({
            inputRange: [i - 0.9, i, i + 0.9],
            outputRange: [s.rest * u, s.peak * u, s.rest * u],
            extrapolate: 'clamp',
          }),
          marginBottom: Math.round(s.off * u),
          borderRadius: 99,
          backgroundColor: color,
          opacity: wave.interpolate({
            inputRange: [i - 0.9, i, i + 0.9],
            outputRange: [0.45, 1, 0.45],
            extrapolate: 'clamp',
          }),
        }} />
      ))}
    </View>
  );
}

export function ThoughtLoader({ light = false, size = 56 }) {
  const wave = useRef(new Animated.Value(0)).current;
  const sixMindsColors = light
    ? ['#3159c9', '#168c7d', '#7046bd', '#b86b13', '#bd397e', '#454b59']
    : ['#79a2ff', '#53dfc9', '#b69aff', '#ffc27a', '#ff83bd', '#e6edff'];
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(wave, {
      toValue: 3,
      duration: 1050,
      easing: Easing.linear,
      useNativeDriver: true,
    }));
    loop.start();
    return () => loop.stop();
  }, [wave]);
  const dots = useMemo(() => Array.from({ length: 6 }, (_, i) => ({
    opacity: wave.interpolate({
      inputRange: [i - 0.65, i, i + 0.65],
      outputRange: [0.38, 1, 0.38],
      extrapolate: 'clamp',
    }),
  })), [wave]);
  const bubbleColor = light ? '#ececf0' : '#1b1b1a';
  const borderColor = light ? '#d4d4d8' : '#343432';
  const dot = Math.max(4, Math.round(size * 0.095));
  return (
    <View style={{ width: size, height: Math.round(size * 0.72), justifyContent: 'center' }}>
      <View style={{
        width: size,
        height: Math.round(size * 0.56),
        borderRadius: size,
        borderWidth: 1,
        borderColor,
        backgroundColor: bubbleColor,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: Math.max(2, Math.round(size * 0.035)),
      }}>
        {dots.map((d, i) => (
          <Animated.View key={i} style={{
            width: dot,
            height: dot,
            borderRadius: dot,
            backgroundColor: sixMindsColors[i],
            opacity: d.opacity,
          }} />
        ))}
      </View>
      <View style={{
        position: 'absolute',
        left: size * 0.12,
        bottom: 0,
        width: size * 0.2,
        height: size * 0.2,
        borderRadius: size,
        backgroundColor: bubbleColor,
        borderWidth: 1,
        borderColor,
      }} />
    </View>
  );
}

export function GenerationCapsule({ label = 'Working…', light = false }) {
  const generating = /image|png|jpg|creating|generate_image|render|edit/i.test(label);
  return (
    <View style={{
      alignSelf: 'flex-end',
      height: 38,
      maxWidth: '90%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingLeft: 11,
      paddingRight: 13,
      marginTop: 2,
      marginBottom: 5,
      marginRight: 16,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: light ? '#dedee3' : '#303034',
      backgroundColor: light ? '#ffffff' : '#111113',
    }}>
      <WorkingLoader light={light} size={26} />
      <Text style={{ fontSize: 11.5, fontWeight: '700', color: light ? '#34343a' : '#ececf0' }}>
        SixMinds · {generating ? 'Generating' : 'Working'}…
      </Text>
    </View>
  );
}

export function ThinkingTimeline({ label = 'Thinking…', light = false }) {
  const kind = /think/i.test(label)
    ? 'think'
    : /edit/i.test(label)
    ? 'edit'
    : /image|png|jpg|creating|generate_image|render/i.test(label)
      ? 'image'
      : 'chat';
  const steps = PROGRESS_STEPS[kind];
  const [stepIdx, setStepIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    setStepIdx(0);
    setElapsedSec(0);
    const stepTimer = setInterval(() => setStepIdx((current) => Math.min(current + 1, steps.length - 1)), 2600);
    const elapsedTimer = setInterval(() => setElapsedSec((current) => current + 1), 1000);
    return () => {
      clearInterval(stepTimer);
      clearInterval(elapsedTimer);
    };
  }, [kind, steps.length]);
  const title = kind === 'think' ? 'LIX Think' : kind === 'image' ? 'Creating your image' : kind === 'edit' ? 'Updating your image' : 'Working on your answer';
  const card = light ? '#ffffff' : '#171719';
  const foreground = light ? '#17171b' : '#f4f4f5';
  const muted = light ? '#71717a' : '#a1a1aa';
  const completed = light ? '#60754a' : '#a5b486';
  return (
    <View
      style={[ttStyles.progressCard, { backgroundColor: card, borderColor: light ? '#e1e1e6' : '#2b2b2f' }]}
      accessibilityLabel={`${title}. Step ${stepIdx + 1} of ${steps.length}.`}
      accessibilityLiveRegion="polite"
    >
      <View style={[
        ttStyles.progressMark,
        kind === 'image' && { width: 132 },
        { backgroundColor: light ? '#111113' : '#050506' },
      ]}>
        {kind === 'image' ? <InfinityLoader width={106} /> : <WorkingLoader size={28} />}
      </View>
      <Text style={[ttStyles.progressTitle, { color: foreground }]}>{steps[stepIdx]}</Text>
      <Text style={[ttStyles.progressMeta, { color: muted }]}>
        Step {stepIdx + 1} of {steps.length} · {elapsedSec}s
      </Text>
      <View style={ttStyles.progressTrack}>
        {steps.map((step, i) => (
          <View key={step} style={[
            ttStyles.progressSegment,
            { backgroundColor: i < stepIdx ? foreground : light ? '#e5e5e8' : '#343438' },
            i === stepIdx && { opacity: 0.55 },
          ]} />
        ))}
      </View>
      <View style={ttStyles.progressSteps}>
        {steps.map((step, i) => {
          const done = i < stepIdx;
          const current = i === stepIdx;
          return (
            <View key={step} style={ttStyles.progressStepRow}>
              <Ionicons
                name={done ? 'checkmark-circle' : 'ellipse-outline'}
                size={15}
                color={done ? completed : current ? foreground : muted}
              />
              <Text style={{
                flex: 1,
                fontSize: 12.5,
                fontWeight: current ? '700' : '500',
                color: current ? foreground : muted,
              }}>{step}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const ttStyles = StyleSheet.create({
  progressCard: {
    alignSelf: 'center',
    width: '94%',
    borderWidth: 1,
    borderRadius: 25,
    paddingHorizontal: 17,
    paddingVertical: 20,
    alignItems: 'center',
    gap: 9,
    marginTop: 8,
    marginBottom: 18,
  },
  progressMark: {
    width: 56,
    height: 42,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTitle: { fontSize: 16, fontWeight: '750', textAlign: 'center', marginTop: 5 },
  progressMeta: { fontSize: 11.5, fontWeight: '500' },
  progressTrack: { flexDirection: 'row', alignSelf: 'stretch', gap: 5, marginVertical: 12 },
  progressSegment: { height: 5, flex: 1, borderRadius: 99 },
  progressSteps: { alignSelf: 'stretch', gap: 10, paddingHorizontal: 5 },
  progressStepRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  wrap: { paddingHorizontal: 4, paddingTop: 10, paddingBottom: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  bubbleOuter: { position: 'relative', marginLeft: 10, marginBottom: 8 },
  bubble: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5.5,
    paddingHorizontal: 15,
    paddingVertical: 11,
    borderRadius: 24,
    backgroundColor: '#1f1f1d',
    borderWidth: 1,
    borderColor: '#3a3a37',
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 99,
    backgroundColor: '#a6a69e',
  },
  tailMd: {
    position: 'absolute',
    left: -2,
    bottom: -3,
    width: 11,
    height: 11,
    borderRadius: 99,
    backgroundColor: '#1f1f1d',
    borderWidth: 1,
    borderColor: '#3a3a37',
  },
  tailSm: {
    position: 'absolute',
    left: -10,
    bottom: -9,
    width: 6.5,
    height: 6.5,
    borderRadius: 99,
    backgroundColor: '#1f1f1d',
    borderWidth: 1,
    borderColor: '#3a3a37',
  },
  meta: { flex: 1, gap: 2 },
  statusText: { fontSize: 14.5, fontWeight: '600', color: '#e4e4e7' },
  timerText: { fontSize: 12, color: '#8e8e93', fontVariant: ['tabular-nums'] },
  stepTrack: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 10, maxWidth: 210 },
  progressSeg: { flex: 1, height: 3, borderRadius: 99, backgroundColor: '#2a2a28' },
  progressSegDone: { backgroundColor: '#6b6b66' },
  progressSegActive: { backgroundColor: '#b5b5ae' },
});
