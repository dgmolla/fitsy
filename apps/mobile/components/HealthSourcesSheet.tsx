import React from 'react';
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { EDITORIAL, FONTS, TEXT } from '@/lib/brand';
import {
  DISH_ESTIMATE_NOTE,
  HEALTH_SOURCES,
  MEDICAL_DISCLAIMER,
  type HealthSource,
} from '@/lib/healthSources';

type Props = {
  visible: boolean;
  onClose: () => void;
  includeDisclaimer?: boolean;
  testID?: string;
};

function SourceRow({ source, index, testID }: { source: HealthSource; index: number; testID: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${source.label}: open source`}
      testID={`${testID}-link-${source.id}`}
      onPress={() => { void Linking.openURL(source.url); }}
      style={s.row}
    >
      <Text style={s.rowIndex}>{index + 1}</Text>
      <View style={s.rowCopy}>
        <Text style={s.rowLabel}>{source.label}</Text>
        <Text style={s.rowSupports}>{source.supports}</Text>
        <Text style={s.rowCitation}>{source.citation}</Text>
        <Text style={s.rowUrl}>{source.url}</Text>
      </View>
    </Pressable>
  );
}

/** In-app sheet listing calorie/macro calculation sources with tappable links. */
export function HealthSourcesSheet({
  visible,
  onClose,
  includeDisclaimer = false,
  testID = 'health-sources-sheet',
}: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close sources"
          testID={`${testID}-backdrop`}
        />
        <View style={s.card} testID={testID}>
          <Text style={s.title}>Sources</Text>
          <Text style={s.subtitle}>
            How Fitsy estimates meal calorie and macro targets. Tap a source to open it.
          </Text>
          <ScrollView
            style={s.list}
            contentContainerStyle={s.listContent}
            bounces={false}
            showsVerticalScrollIndicator={false}
          >
            {HEALTH_SOURCES.map((source, index) => (
              <SourceRow key={source.id} source={source} index={index} testID={testID} />
            ))}
            {includeDisclaimer && (
              <View style={s.disclaimerBlock} testID={`${testID}-disclaimer`}>
                <Text style={s.disclaimer}>{MEDICAL_DISCLAIMER}</Text>
                <Text style={s.disclaimer}>{DISH_ESTIMATE_NOTE}</Text>
              </View>
            )}
          </ScrollView>
          <Pressable
            style={s.doneBtn}
            accessibilityRole="button"
            accessibilityLabel="Done"
            testID={`${testID}-done`}
            onPress={onClose}
          >
            <Text style={s.doneText}>Done</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  card: {
    width: '100%',
    maxWidth: 380,
    maxHeight: '88%',
    borderRadius: 24,
    backgroundColor: EDITORIAL.cream,
    borderWidth: 1,
    borderColor: EDITORIAL.border,
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 16,
  },
  title: {
    fontFamily: FONTS.frauncesMedium,
    fontSize: 22,
    color: EDITORIAL.green,
    letterSpacing: -0.3,
  },
  subtitle: {
    ...TEXT.bodySmall,
    fontSize: 13,
    lineHeight: 18,
    color: EDITORIAL.textMid,
    marginTop: 6,
    marginBottom: 12,
  },
  list: { flexGrow: 0 },
  listContent: { gap: 12, paddingBottom: 8 },
  row: { flexDirection: 'row', gap: 10, paddingVertical: 4 },
  rowIndex: {
    fontFamily: FONTS.nunitoSansSemiBold,
    fontSize: 12,
    color: EDITORIAL.textSoft,
    width: 16,
    marginTop: 2,
  },
  rowCopy: { flex: 1, gap: 2 },
  rowLabel: {
    fontFamily: FONTS.nunitoSansSemiBold,
    fontSize: 14,
    fontWeight: '700',
    color: EDITORIAL.greenAccent,
    textDecorationLine: 'underline',
  },
  rowSupports: { ...TEXT.bodySmall, fontSize: 12, lineHeight: 17, color: EDITORIAL.textMid },
  rowCitation: { ...TEXT.bodySmall, fontSize: 11, lineHeight: 15, color: EDITORIAL.textSoft, marginTop: 2 },
  rowUrl: { ...TEXT.bodySmall, fontSize: 10, lineHeight: 14, color: EDITORIAL.greenAccent, marginTop: 2 },
  disclaimerBlock: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: EDITORIAL.border,
    gap: 8,
  },
  disclaimer: { ...TEXT.bodySmall, fontSize: 12, lineHeight: 17, color: EDITORIAL.textSoft },
  doneBtn: {
    marginTop: 12,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: EDITORIAL.green,
  },
  doneText: {
    fontFamily: FONTS.nunitoSansSemiBold,
    fontSize: 15,
    fontWeight: '700',
    color: EDITORIAL.cream,
  },
});
