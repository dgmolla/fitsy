import React, { useCallback, useState } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ScreenBackground } from '@/components/ScreenBackground';
import { SavedItemResponse } from '@fitsy/shared';
import { getSavedItems, unsaveItem } from '@/lib/apiClient';
import { FitsyLoader, MenuItemCard } from '@/components';
import { TabTitleHeader } from '@/components/TabTitleHeader';
import { trackItemSaved, trackRestaurantTapped, trackSaveFailed } from '@/lib/analytics';
import { EDITORIAL, FONTS, RADII } from '@/lib/brand';
import { useFloatingNavClearance } from '@/lib/floatingNav';
import { getDiscoveryMacroTargets } from '@/lib/macroStorage';
import type { MacroValues } from '@/lib/macroPresets';
import { computeMatchPct } from '@/lib/matchPct';

type Section = {
  title: string;
  restaurantId: string;
  itemCount: number;
  data: SavedItemResponse[];
};

function buildSections(items: SavedItemResponse[]): Section[] {
  const restaurantMap = new Map<string, { name: string; items: SavedItemResponse[] }>();
  for (const item of items) {
    const restaurantId = item.menuItem?.restaurant.id ?? 'unknown';
    const restaurantName = item.menuItem?.restaurant.name ?? 'Unknown Restaurant';
    const bucket = restaurantMap.get(restaurantId) ?? { name: restaurantName, items: [] };
    bucket.items.push(item);
    restaurantMap.set(restaurantId, bucket);
  }
  return Array.from(restaurantMap.entries()).map(([restaurantId, { name, items }]) => ({
    title: name,
    restaurantId,
    itemCount: items.length,
    data: items,
  }));
}

export default function SavedScreen() {
  const tabBarClearance = useFloatingNavClearance();
  const [savedItems, setSavedItems] = useState<SavedItemResponse[]>([]);
  const [targets, setTargets] = useState<MacroValues | null>(null);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      async function load() {
        setLoading(true);
        const [result, macroTargets] = await Promise.all([getSavedItems(), getDiscoveryMacroTargets()]);
        if (!cancelled) {
          setSavedItems(result?.data ?? []);
          setTargets(macroTargets);
          setLoading(false);
        }
      }
      void load();
      return () => { cancelled = true; };
    }, [])
  );

  const handleUnsave = useCallback(async (savedItemId: string) => {
    const target = savedItems.find((item) => item.id === savedItemId);
    const success = await unsaveItem(savedItemId);
    if (success) {
      setSavedItems((prev) => prev.filter((item) => item.id !== savedItemId));
      if (target?.menuItemId) {
        trackItemSaved({
          menu_item_id: target.menuItemId,
          restaurant_id: target.menuItem?.restaurant.id ?? '',
          action: 'unsave',
          entry_point: 'saved_screen',
        });
      }
    } else if (target?.menuItemId) {
      // Pairs with `item_saved` — when the API request fails the success
      // event never fires, so `save_failed` is the only signal we get.
      trackSaveFailed({
        menu_item_id: target.menuItemId,
        restaurant_id: target.menuItem?.restaurant.id ?? '',
        action: 'unsave',
        entry_point: 'saved_screen',
      });
    }
  }, [savedItems]);

  const openRestaurant = useCallback((section: Section, position: number, selectedItemId?: string) => {
    trackRestaurantTapped({
      restaurant_id: section.restaurantId,
      restaurant_name: section.title,
      position,
      entry_point: 'saved_screen',
    });
    router.push({
      pathname: `/restaurant/${section.restaurantId}`,
      params: selectedItemId ? { selectedItemId } : {},
    });
  }, []);

  const sections = buildSections(savedItems);
  const subtitle = savedItems.length === 0
    ? undefined
    : `${savedItems.length} meal${savedItems.length === 1 ? '' : 's'} · ${sections.length} restaurant${sections.length === 1 ? '' : 's'}`;

  let body: React.ReactNode;
  if (loading) {
    body = (
      <View testID="saved-loading" style={[styles.centered, { paddingBottom: tabBarClearance }]}>
        <FitsyLoader size="md" />
      </View>
    );
  } else if (savedItems.length === 0) {
    body = (
      <View testID="saved-content" style={[styles.centered, { paddingBottom: tabBarClearance + 40 }]}>
        <View style={styles.emptyIcon}>
          <Ionicons name="bookmark-outline" size={22} color={EDITORIAL.greenAccent} />
        </View>
        <Text style={styles.emptyTitle}>Save meals for later</Text>
        <Text style={styles.emptyText}>Tap the bookmark on any dish to keep it here.</Text>
        <Pressable
          testID="saved-find-meals"
          style={styles.emptyButton}
          onPress={() => router.navigate('/(tabs)/search')}
          accessibilityRole="button"
        >
          <Text style={styles.emptyButtonText}>Find meals</Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <SectionList
        testID="saved-content"
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => {
          const position = sections.findIndex((s) => s.restaurantId === section.restaurantId);
          return (
            <Pressable
              testID={`saved-restaurant-${section.restaurantId}`}
              style={styles.groupHead}
              onPress={() => openRestaurant(section, position)}
              accessibilityRole="button"
              accessibilityLabel={`Open ${section.title} menu`}
            >
              <Text style={styles.groupTitle} numberOfLines={1}>{section.title}</Text>
              <Text style={styles.groupLink}>Menu</Text>
              <Ionicons name="chevron-forward" size={13} color={EDITORIAL.greenAccent} />
            </Pressable>
          );
        }}
        renderItem={({ item, section }) => {
          if (!item.menuItem) return null;
          const position = sections.findIndex((s) => s.restaurantId === section.restaurantId);
          return (
            <MenuItemCard
              item={item.menuItem}
              pct={computeMatchPct(item.menuItem, targets)}
              isTopPick={false}
              isSaved
              onPress={() => openRestaurant(section, position, item.menuItemId)}
              onToggleSave={() => void handleUnsave(item.id)}
            />
          );
        }}
        contentContainerStyle={[styles.listContent, { paddingBottom: 32 + tabBarClearance }]}
        scrollIndicatorInsets={{ bottom: tabBarClearance }}
      />
    );
  }

  return (
    <ScreenBackground>
      <TabTitleHeader title="Saved" subtitle={subtitle} />
      {body}
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 },
  emptyIcon: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: EDITORIAL.creamCard,
    alignItems: 'center', justifyContent: 'center', marginBottom: 16,
  },
  emptyTitle: { fontFamily: FONTS.frauncesDisplay, fontSize: 24, letterSpacing: -0.5, color: EDITORIAL.text, textAlign: 'center' },
  emptyText: { fontFamily: FONTS.nunitoSans, fontSize: 15, lineHeight: 22, color: EDITORIAL.textMid, textAlign: 'center', marginTop: 8 },
  emptyButton: { marginTop: 20, backgroundColor: EDITORIAL.green, borderRadius: RADII.pill, paddingHorizontal: 22, paddingVertical: 12 },
  emptyButtonText: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 15, fontWeight: '700', color: EDITORIAL.cream },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 2 },
  groupTitle: { flex: 1, fontFamily: FONTS.frauncesDisplay, fontSize: 19, letterSpacing: -0.4, color: EDITORIAL.text },
  groupLink: { fontFamily: FONTS.nunitoSansSemiBold, fontSize: 13, fontWeight: '600', color: EDITORIAL.greenAccent },
  listContent: { flexGrow: 1 },
});
