import React from 'react';
import { Pressable, StyleSheet, Text, TouchableOpacity, View, type ViewStyle, type ImageRequireSource, type StyleProp, type TextStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { RestaurantResult } from '@fitsy/shared';
import { EDITORIAL } from '@/lib/brand';
import { BlurFallback } from '@/lib/BlurFallback';
import { hasUsedPreviewSample, routeToPaywall } from '@/lib/teaserGate';
import { trackRestaurantTapped } from '@/lib/analytics';
import { RestaurantPhoto } from './RestaurantPhoto';
import { PreviewDishName } from './PreviewDishName';
import { ConfidenceBadge } from './ConfidenceBadge';
import { s, hero, dc } from './DiscoveryScreen.styles';
import { formatDishPrice } from '@/lib/priceLimit';

const DIETARY_BADGE_LABELS: Record<string, string> = {
  has_vegan: 'VEGAN',
  has_vegetarian: 'VEG',
  'has_gluten-free': 'GF',
  has_keto: 'KETO',
  'has_dairy-free': 'DF',
};

function DietaryBadges({ options }: { options?: string[] }) {
  if (!options || options.length === 0) return null;
  const badges = options.map((o) => DIETARY_BADGE_LABELS[o]).filter(Boolean) as string[];
  if (badges.length === 0) return null;
  return (
    <View style={hero.badgeRow}>
      {badges.slice(0, 2).map((b) => (
        <View key={b} style={hero.badge}>
          <Text style={hero.badgeText}>{b}</Text>
        </View>
      ))}
    </View>
  );
}

// ─── Locked dish teaser ───────────────────────────────────────────────────────

// Shown in place of the real dish name/macros when the caller isn't
// entitled (`meta.locked`). The API never sends the real bestMatch in that
// case, so this is greeked placeholder content under a blur, not real data -
// the lock is enforced server-side, this is just the visual for it.
function LockedDishTeaser({ variant }: { variant: 'hero' | 'card' }) {
  const wrap = variant === 'hero' ? hero.lockedWrap : dc.lockedWrap;
  const barWide = variant === 'hero' ? hero.lockedBarWide : dc.lockedBarWide;
  const barNarrow = variant === 'hero' ? hero.lockedBarNarrow : dc.lockedBarNarrow;
  return (
    <View style={wrap}>
      <View style={barWide} />
      <View style={barNarrow} />
      <BlurFallback
        tint="light"
        intensity={35}
        fallbackColor="rgba(253,251,247,0.4)"
        style={StyleSheet.absoluteFillObject as ViewStyle}
      />
    </View>
  );
}

// Top-3 rows stay tappable while locked, but the free detail look is once
// per onboarding pass: once it's spent, a tap goes to the paywall instead of
// opening another (truncated) menu. Unlocked rows always just navigate.
// `opening` guards a fast double-tap from pushing two detail screens while
// the (cached, usually instant) flag read is still a microtask away.
let opening = false;
export async function openRestaurantOrPaywall(
  locked: boolean,
  navigate: () => void,
  unlocking?: () => void,
): Promise<void> {
  if (opening) return;
  opening = true;
  try {
    if (locked && unlocking) {
      // Entitled but the rows are still locked (server row lagging a
      // purchase): the paywall is the wrong place, re-sync instead.
      unlocking();
      return;
    }
    if (locked && (await hasUsedPreviewSample())) {
      await routeToPaywall();
      return;
    }
    navigate();
  } finally {
    opening = false;
  }
}

// ─── Hero card (#01) ──────────────────────────────────────────────────────────

// Search and map previews share the API's actual meal, including its locked
// and missing-match states. Layout changes must not invent nutrition content.
export function mealAccessibilitySummary(result: RestaurantResult, locked: boolean, paywallPreview = false): string {
  const bm = result.bestMatch;
  if (locked || !bm) return '';
  const published = bm.nutritionBasis === 'published';
  const values = !paywallPreview || published ? `, ${published ? '' : 'approximately '}${bm.calories} kcal` : '';
  const price = paywallPreview ? undefined : formatDishPrice(bm.price);
  return `, best match: ${bm.name}, ${published ? 'Published' : 'Estimated'} nutrition, ${bm.confidence.toLowerCase()} confidence${values}${price ? `, ${price}` : ''}`;
}

export function HeroMealContent({ result, locked, paywallPreview = false, hideDishName = false, nameStyle, dishStyle }: {
  result: RestaurantResult; locked: boolean; paywallPreview?: boolean; hideDishName?: boolean;
  nameStyle?: StyleProp<TextStyle>; dishStyle?: StyleProp<TextStyle>;
}) {
  const bm = result.bestMatch;
  const price = paywallPreview ? undefined : formatDishPrice(bm?.price);
  return <>
    <Text style={[hero.restName, paywallPreview && paywallCard.name, nameStyle]} numberOfLines={1} testID={paywallPreview ? 'paywall-restaurant-name' : undefined}>{result.name}</Text>
    {locked && <LockedDishTeaser variant="hero" />}
    {!locked && bm && (hideDishName ? <PreviewDishName restaurantId={result.id} /> : <Text style={[hero.dishName, paywallPreview && paywallCard.dish, dishStyle]} numberOfLines={1}>{bm.name}</Text>)}
    {!locked && bm && (!paywallPreview || bm.nutritionBasis === 'published') && (
      <View style={hero.macroRow}>
        <Text style={hero.macroText}>P {bm.proteinG}g</Text>
        <Text style={hero.dot}>·</Text>
        <Text style={hero.macroText}>C {bm.carbsG}g</Text>
        <Text style={hero.dot}>·</Text>
        <Text style={hero.macroText}>F {bm.fatG}g</Text>
        <Text style={hero.dot}>·</Text>
        {price && <><Text style={hero.calText}>{price}</Text><Text style={hero.dot}>·</Text></>}
        <Text style={hero.calText}>{bm.calories} kcal</Text>
      </View>
    )}
    {!locked && bm && (paywallPreview
      ? <Text style={hero.macroText}>{bm.nutritionBasis === 'published' ? 'Published nutrition' : 'Estimated nutrition'} · {bm.confidence.toLowerCase()} confidence</Text>
      : <View style={meal.provenance}>
          <Text style={hero.macroText}>{bm.nutritionBasis === 'published' ? 'Published nutrition' : 'Estimated nutrition'}</Text>
          <ConfidenceBadge confidence={bm.confidence} photo />
        </View>)}
  </>;
}

export const HeroCard = React.memo(function HeroCard({ result, locked, unlocking, containerRef, onOpen, paywallPreview = false, hideDistance = false, imageSource }: { result: RestaurantResult; locked: boolean; unlocking?: () => void; containerRef?: React.RefObject<View | null>; onOpen?: (result: RestaurantResult) => void; paywallPreview?: boolean; hideDistance?: boolean; imageSource?: ImageRequireSource }) {
  return (
    <View ref={containerRef} collapsable={false} testID={paywallPreview ? 'paywall-restaurant-card' : 'preview-pick-1'}>
    <TouchableOpacity
      activeOpacity={paywallPreview ? 1 : 0.92}
      style={[hero.container, paywallPreview && paywallCard.container]}
      testID={paywallPreview ? 'paywall-search-item-card' : 'discovery-hero'}
      disabled={paywallPreview}
      onPress={() => {
        if (paywallPreview) return;
        trackRestaurantTapped({
          restaurant_id: result.id,
          restaurant_name: result.name,
          position: 0,
          entry_point: 'hero',
          best_match_calories: result.bestMatch?.calories,
        });
        if (onOpen) { onOpen(result); return; }
        void openRestaurantOrPaywall(locked, () => router.push({
          pathname: `/restaurant/${result.id}`,
          params: { address: result.address, distance: result.distanceMiles?.toFixed(1), photoUrl: result.photoUrl, cuisine: result.cuisineTags?.[0] },
        }), unlocking);
      }}
      accessibilityLabel={`${result.name}${mealAccessibilitySummary(result, locked, paywallPreview)}`}
      accessibilityRole={paywallPreview ? 'text' : 'button'}
    >
      <RestaurantPhoto uri={result.photoUrl} source={imageSource} name={result.name} style={hero.image} />
      <LinearGradient
        colors={['transparent', EDITORIAL.heroGrad]}
        style={[hero.gradient, paywallPreview && paywallCard.gradient]}
      />
      <View style={[hero.overlay, paywallPreview && paywallCard.overlay]}>
        <View style={hero.topRow}>
          {!paywallPreview && <View style={hero.indexBadge}>
            <Text style={hero.indexText}>01</Text>
          </View>}
          <DietaryBadges options={result.dietaryOptions} />
          {!hideDistance && Number.isFinite(result.distanceMiles) && <Text style={hero.distText}>{result.distanceMiles.toFixed(1)} mi</Text>}
        </View>
        <HeroMealContent result={result} locked={locked} paywallPreview={paywallPreview} />
        {onOpen && <Text style={hero.macroText}>See full menu with Pro →</Text>}
      </View>
    </TouchableOpacity>
    </View>
  );
});

const paywallCard = StyleSheet.create({
  container: { height: 136, marginHorizontal: 0, marginTop: 0, borderRadius: 17 },
  gradient: { height: 126 },
  overlay: { padding: 11, gap: 1 },
  name: { fontSize: 20, lineHeight: 23 },
  dish: { fontSize: 14, lineHeight: 17 },
});

const meal = StyleSheet.create({
  provenance: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
});

// ─── Dish carousel card ───────────────────────────────────────────────────────

function DishCard({ result, locked, hideDishName = false, onPress }: { result: RestaurantResult; locked: boolean; hideDishName?: boolean; onPress?: () => void }) {
  const bm = result.bestMatch;
  const price = formatDishPrice(bm?.price);
  return (
    <TouchableOpacity
      activeOpacity={0.88}
      style={dc.container}
      testID={`discovery-dish-${result.id}`}
      onPress={() => {
        if (onPress) {
          onPress();
        } else {
          router.push({
            pathname: `/restaurant/${result.id}`,
            params: { address: result.address, distance: result.distanceMiles?.toFixed(1), photoUrl: result.photoUrl, cuisine: result.cuisineTags?.[0] },
          });
        }
      }}
      accessibilityLabel={hideDishName ? previewRowLabel(result) : result.bestMatch ? `${result.bestMatch.name} at ${result.name}` : result.name}
      accessibilityRole="button"
    >
      <RestaurantPhoto uri={result.photoUrl} name={result.name} style={dc.image} />
      <LinearGradient colors={['transparent', EDITORIAL.cardGrad]} style={dc.gradient} />
      <View style={dc.info}>
        {locked && <LockedDishTeaser variant="card" />}
        {!locked && bm && (hideDishName ? <PreviewDishName restaurantId={result.id} /> : <Text style={dc.dishName} numberOfLines={2}>{bm.name}</Text>)}
        {!locked && bm && <Text style={dc.cal}>{price && <><Text style={dc.price}>{price}</Text> · </>}{bm.calories} kcal · P {bm.proteinG}g · C {bm.carbsG}g · F {bm.fatG}g</Text>}
      </View>
    </TouchableOpacity>
  );
}

// ─── Numbered restaurant section (#02+) ──────────────────────────────────────

export const RestaurantSection = React.memo(function RestaurantSection({ result, index, locked, hideDishName = false, unlocking, onOpen }: { result: RestaurantResult; index: number; locked: boolean; hideDishName?: boolean; unlocking?: () => void; onOpen?: (result: RestaurantResult) => void }) {
  const indexStr = String(index + 2).padStart(2, '0');
  const position = index + 1;

  function navigateToRestaurant() {
    if (onOpen) { onOpen(result); return; }
    void openRestaurantOrPaywall(locked, () => router.push({
      pathname: `/restaurant/${result.id}`,
      params: { address: result.address, distance: result.distanceMiles?.toFixed(1), photoUrl: result.photoUrl, cuisine: result.cuisineTags?.[0] },
    }), unlocking);
  }

  function handleSectionPress() {
    trackRestaurantTapped({
      restaurant_id: result.id,
      restaurant_name: result.name,
      position,
      entry_point: 'section',
      best_match_calories: result.bestMatch?.calories,
    });
    navigateToRestaurant();
  }

  function handleDishCardPress() {
    trackRestaurantTapped({
      restaurant_id: result.id,
      restaurant_name: result.name,
      position,
      entry_point: 'dish_card',
      best_match_calories: result.bestMatch?.calories,
    });
    navigateToRestaurant();
  }

  return (
    <TouchableOpacity
      style={s.restSection}
      testID={`preview-pick-${index + 2}`}
      activeOpacity={0.85}
      onPress={handleSectionPress}
      accessibilityLabel={hideDishName ? previewRowLabel(result) : `${result.name}, ${onOpen ? 'see full menu with Pro' : 'view full menu'}`}
      accessibilityRole="button"
    >
      <View style={s.sectionHeader}>
        <Text style={s.sectionIndex}>{indexStr}</Text>
        <View style={s.sectionTitleBlock}>
          <Text style={s.sectionRestName} numberOfLines={1}>{result.name}</Text>
          <Text style={s.sectionSub}>
            {result.distanceMiles?.toFixed(1)} mi
            {result.priceLevel ? ` · ${result.priceLevel}` : ''}
            {result.rating ? ` · ★${result.rating.toFixed(1)}` : ''}
          </Text>
        </View>
      </View>
      <DishCard result={result} locked={locked} hideDishName={hideDishName} onPress={handleDishCardPress} />
      {!locked && result.bestMatch && (
        <Text style={s.viewMenu}>{hideDishName ? 'Unlock meal name and full menu →' : onOpen ? 'See full menu with Pro →' : 'View full menu →'}</Text>
      )}
    </TouchableOpacity>
  );
});


export function previewRowLabel(result: RestaurantResult): string {
  const m = result.bestMatch;
  const published = m?.nutritionBasis === 'published';
  return `${result.name}${m ? `, ${published ? 'Published' : 'Estimated'} nutrition, ${m.confidence.toLowerCase()} confidence, ${published ? '' : 'approximately '}${m.calories} kcal, protein ${m.proteinG}g, carbs ${m.carbsG}g, fat ${m.fatG}g` : ''}. Unlock meal name and full menu with Pro.`;
}

// The help slot keeps its width while results load, so the guide copy never
// re-wraps and the search field below it does not jump under a tap.
export function PreviewTourButton({ ready, onPress }: { ready: boolean; onPress: () => void }) {
  if (!ready) return <View style={s.previewTourButton} testID="preview-show-tour-slot" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
  return <Pressable onPress={onPress} style={s.previewTourButton} accessibilityRole="button" accessibilityLabel="Show me how Fitsy works" accessibilityHint="Replay the five preview tips" testID="preview-show-tour">
    <Ionicons name="help-circle-outline" size={20} color={EDITORIAL.green} />
  </Pressable>;
}
