import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { RestaurantResult } from '@fitsy/shared';
import type { useDiscoveryState } from '@/lib/useDiscoveryState';
import { EDITORIAL } from '@/lib/brand';
import { hasMapCoordinate, mapRestaurantLabel } from '@/lib/discoveryMap';
import { trackRestaurantTapped } from '@/lib/analytics';
import { FrostedSearchSurface } from './DiscoveryChrome';
import { openRestaurantOrPaywall } from './DiscoveryCards';
import { DiscoveryMapCard } from './DiscoveryMapCard';
import { EmptyStateBadge } from './EmptyStateBadge';
import { ShuffleButton } from './ShuffleButton';
import { PriceFilterButton } from './PriceFilter';
import { priceLimitLabel, setPriceLimit } from '@/lib/priceLimit';
import { s } from './DiscoveryMap.styles';
import { useFloatingNavClearance } from '@/lib/floatingNav';

type Discovery = ReturnType<typeof useDiscoveryState>;
const DELTA = { latitudeDelta: 0.09, longitudeDelta: 0.09 };

// The native MapView child list must never change length or order while mounted: on Expo 54
// react-native-maps runs through RN's legacy interop, where AIRMap keeps its own subview array and
// inserts at the index Fabric hands it. Adding, removing or reordering <Marker> children desyncs the
// two (crash in -[AIRMap insertReactSubview:atIndex:], and pins that vanish; #1075). So the map
// renders a constant pool of slots keyed by slot index, updated in place; an unused slot is a
// transparent, inert marker. Carousel infinite scroll (#1081) can load more results than slots, so the
// pool shows a window of pins centred on the selected card, again updated in place (never resized).
const MAP_SLOTS = 60;
const RestaurantMarker = React.memo(function RestaurantMarker({ result, position, selected, onSelect, slot, lat, lng }: {
  result?: RestaurantResult; position: number; selected: boolean; onSelect: (result: RestaurantResult) => void;
  slot: number; lat: number; lng: number;
}) {
  const [tracking, setTracking] = useState(true);
  useEffect(() => {
    // A deselected pin needs no re-snapshot; it reverts to an already-correct look.
    setTracking(selected);
    if (!selected) return;
    const timer = setTimeout(() => setTracking(false), 250);
    return () => clearTimeout(timer);
  }, [selected]);
  return <Marker identifier={`slot-${slot}`} coordinate={result ? { latitude: result.lat, longitude: result.lng } : { latitude: lat, longitude: lng }}
    anchor={{ x: 0.5, y: 0.5 }} stopPropagation tracksViewChanges={!!result && tracking} opacity={result ? 1 : 0}
    zIndex={selected ? 1000 : 100 - position} testID={result ? `map-pin-${position}` : undefined}
    accessibilityRole="button" accessibilityLabel={result && mapRestaurantLabel(result)}
    accessibilityHint="Select restaurant card" accessibilityState={{ selected }} onPress={() => result && onSelect(result)}>
    <View style={[s.pin, s.emojiPin, selected && s.selectedPin]} collapsable={false}>
      <Text style={s.pinEmoji}>🍴</Text>
    </View>
  </Marker>;
});

// Loaded only when the iOS Discovery map is selected.
export default function DiscoveryMap({ discovery: d, onShowList, previewHeader, onTourLayoutChange, active = true }: {
  discovery: Discovery; onShowList: () => void; previewHeader?: React.ReactNode; onTourLayoutChange?: () => void; active?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const tabBarClearance = useFloatingNavClearance();
  const bottomClearance = d.isOnboardingPreview ? insets.bottom : tabBarClearance;
  const { width, height } = useWindowDimensions();
  const map = useRef<MapView>(null);
  const carousel = useRef<ScrollView>(null);
  const [mapRevision, setMapRevision] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  // iOS fires onMomentumScrollEnd when the carousel re-lays out after the map was
  // hidden; only a real drag may select a card from scroll position (#921).
  const userDragged = useRef(false);
  const [trayHeight, setTrayHeight] = useState(220);
  const [topHeight, setTopHeight] = useState(104);
  const [layoutHeight, setLayoutHeight] = useState(height);
  const panning = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | undefined>(undefined);
  const [pendingArea, setPendingArea] = useState<{ lat: number; lng: number } | null>(null);
  const cardWidth = width - 56;
  const stride = cardWidth + 12;
  const compact = height < 740;
  const controlsBottom = insets.top + 8 + topHeight;
  const maxTrayHeight = Math.max(160, layoutHeight - controlsBottom - bottomClearance - 96);
  // Match the list's free-result boundary and preserve rows without coordinates.
  // The preview appends one real, locked card teasing the paid tier, when the
  // area has a fourth nearby restaurant to show (lockedTeaser is null otherwise).
  const cards = useMemo(() => d.canSearch && !d.loading
    ? (d.isOnboardingPreview ? (d.lockedTeaser ? [...d.results.slice(0, 3), d.lockedTeaser] : d.results.slice(0, 3))
      : d.locked ? d.results.slice(0, 3) : d.results) : [],
    [d.canSearch, d.loading, d.locked, d.isOnboardingPreview, d.results, d.lockedTeaser]);
  const pins = useMemo(() => cards.filter(hasMapCoordinate), [cards]);
  const index = cards.findIndex(result => result.id === selectedId);
  // First pin shown in the slot pool: keeps the selected card's pin inside the window.
  const windowStart = Math.min(Math.max(0, pins.length - MAP_SLOTS), Math.max(0, index - MAP_SLOTS / 2));
  const fallback = !d.location.loading && d.location.source.startsWith('fallback-');
  const { lat, lng } = d.location;
  useEffect(() => { setPendingArea(null); panning.current = false; }, [lat, lng]);
  const firstId = cards[0]?.id;
  // Camera fits the results of a search, not every appended page: a page loaded by scrolling must not move the map.
  // The map stays mounted behind the ordinary list. Coming back to it starts
  // the carousel at the first current result again, as before the dual mount.
  useEffect(() => {
    if (!active) return;
    userDragged.current = false;
    setSelectedId(undefined);
    carousel.current?.scrollTo({ x: 0, animated: false });
  }, [firstId, lat, lng, d.tourVisible, active]);
  useEffect(() => {
    if (!mapRevision || d.location.loading || pendingArea) return;
    // One camera writer, after measured layout. Do not also set mapPadding:
    // Apple Maps applies those layout margins in addition to this fitted inset.
    const frame = requestAnimationFrame(() => {
      // A touch may finish without a native region event. A later intentional
      // fit supersedes that gesture and must not be mistaken for an area pick.
      panning.current = false;
      if (!pins.length) {
        map.current?.animateToRegion({ latitude: lat, longitude: lng, ...DELTA }, 0);
        return;
      }
      const coordinates = pins.length === 1
        ? [{ latitude: pins[0].lat - 0.004, longitude: pins[0].lng - 0.004 },
          { latitude: pins[0].lat + 0.004, longitude: pins[0].lng + 0.004 }]
        : pins.map(result => ({ latitude: result.lat, longitude: result.lng }));
      map.current?.fitToCoordinates(coordinates, { edgePadding: {
        top: controlsBottom + 28, bottom: trayHeight + bottomClearance + 28, left: 32, right: 32,
      }, animated: false });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pins intentionally omitted: appended pages must not refit the camera
  }, [mapRevision, firstId, controlsBottom, trayHeight, bottomClearance, layoutHeight, lat, lng, d.location.loading, pendingArea]);
  const restoreCarousel = useCallback(() => {
    // Refresh/error states unmount this view while retaining the selected row.
    carousel.current?.scrollTo({ x: Math.max(0, index) * stride, animated: false });
  }, [index, stride]);
  // Stable identity keeps the memoized markers from re-rendering on every state change.
  const select = useCallback((result: RestaurantResult, scroll = true) => {
    setSelectedId(result.id);
    if (scroll) carousel.current?.scrollTo({ x: cards.findIndex(card => card.id === result.id) * stride, animated: true });
  }, [cards, stride]);
  function open(result: RestaurantResult) {
    trackRestaurantTapped({ restaurant_id: result.id, restaurant_name: result.name,
      position: cards.findIndex(card => card.id === result.id), entry_point: 'section' });
    if (d.isOnboardingPreview) { void d.unlockPreview(result); return; }
    void openRestaurantOrPaywall(d.locked === true, () => router.push({
      pathname: `/restaurant/${result.id}`,
      params: { address: result.address, distance: result.distanceMiles?.toFixed(1), photoUrl: result.photoUrl, cuisine: result.cuisineTags?.[0] },
    }), d.onLockedTap);
  }
  const showRestaurants = cards.length > 0 && !d.loading && !d.refreshing && !d.location.loading && !d.error && !d.outOfArea;
  // Coverage confirmed (meals exist nearby) yet nothing passed the filters: the targets are the lever (#1004).
  const macrosMismatch = !d.hasQuery && (d.nearbyDishCount ?? 0) > 0;
  const emptyTitle = !d.canSearch ? 'Find your next meal' : d.hasQuery ? 'No matches for this search' : 'No meals with nutrition nearby';
  // Infinite scroll, like the list: near the end of the carousel the next cursor page loads; a failed page retries on the next scroll.
  const paged = !d.locked && !d.isOnboardingPreview && !d.loading;
  const more = d.loadingMore || !!d.nextCursor;
  const loadMoreNearEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!paged) return;
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (contentOffset.x + layoutMeasurement.width >= contentSize.width - stride * 2) void d.handleEndReached();
  };
  return <View style={s.root} testID="discovery-map" onLayout={event => setLayoutHeight(event.nativeEvent.layout.height)}>
    {/* Always mounted, even while location is loading (it has a fallback
        coordinate from first render) - tearing the native MapView down and
        rebuilding it is what let a stale Fabric legacy-interop mounting
        transaction apply a marker-insert batch sized for the old instance
        against the fresh one's near-empty child array (crash #832). */}
    <MapView ref={map} style={s.map} testID="discovery-map-surface"
      initialRegion={{ latitude: lat, longitude: lng, ...DELTA }} onMapReady={() => setMapRevision(value => value + 1)}
      onLayout={() => setMapRevision(value => value + 1)}
      onTouchStart={event => { panning.current = false; touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY }; }}
      onTouchCancel={() => { touchStart.current = undefined; }}
      onPanDrag={() => { panning.current = true; }}
      onTouchEnd={event => {
        // MapKit scrolling can omit onPanDrag/onTouchMove while still delivering
        // touch endpoints before region completion. A tap must not arm a search.
        const start = touchStart.current;
        touchStart.current = undefined;
        if (start && Math.hypot(event.nativeEvent.pageX - start.x, event.nativeEvent.pageY - start.y) > 8) {
          panning.current = true;
        }
      }}
      onRegionChangeComplete={region => {
        // MapKit also reports programmatic fits; only a real pan offers a search.
        if (!panning.current) return;
        panning.current = false;
        const { latitude, longitude } = region;
        if (Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)
          setPendingArea({ lat: latitude, lng: longitude });
      }}
      legalLabelInsets={{ top: 0, right: 0, bottom: trayHeight + bottomClearance + 8, left: 12 }}
      showsUserLocation={d.location.source === 'gps'} showsMyLocationButton={false}
      showsCompass={false} showsPointsOfInterest={false} scrollEnabled rotateEnabled={false}>
      {Array.from({ length: MAP_SLOTS }, (_, slot) => {
        const result = pins[windowStart + slot];
        return <RestaurantMarker key={`slot-${slot}`} slot={slot} lat={lat} lng={lng} result={result}
          position={cards.indexOf(result as RestaurantResult)} selected={!!result && result.id === selectedId} onSelect={select} />;
      })}
    </MapView>
    {pendingArea && <View pointerEvents="none" style={s.areaCenter} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Ionicons name="add" size={28} color={EDITORIAL.green} />
    </View>}
    <View testID="map-controls" pointerEvents="box-none" style={[s.top, { top: insets.top + 8 }]}
      onLayout={event => { setTopHeight(event.nativeEvent.layout.height); onTourLayoutChange?.(); }}>
      {previewHeader && <View style={s.previewHeader}>{previewHeader}</View>}
      <View style={s.searchRow}>
        <View style={s.searchShadow}>
        <Pressable ref={active ? d.tourSearchRef : undefined} collapsable={false} style={s.searchEntry} testID="map-search-entry" onPress={onShowList}
          accessibilityRole="button" accessibilityLabel={d.query ? `Search: ${d.query}` : 'Search restaurants or dishes'}
          accessibilityHint="Open the list with search and macro editing">
          <FrostedSearchSurface />
          <Ionicons name="search" size={19} color={EDITORIAL.green} />
          <Text style={s.searchText} numberOfLines={1}>{d.query || 'Search restaurants or dishes'}</Text>
        </Pressable>
        </View>
      </View>
      <View style={s.topRow} pointerEvents="box-none" testID="map-toolbar">
        <Pressable ref={active ? d.tourLocationRef : undefined} collapsable={false} style={s.location} testID="discovery-location" onPress={d.handleOpenLocationPicker}
          accessibilityRole="button" accessibilityLabel={`Location: ${d.locationLabel}`} accessibilityHint="Change search area">
          <Ionicons name="location" size={15} color={EDITORIAL.green} />
          <Text style={s.locationText} numberOfLines={1}>{d.locationLabel}</Text>
          <Ionicons name="chevron-down" size={12} color={EDITORIAL.green} />
        </Pressable>
        <Pressable ref={active ? d.tourEditRef : undefined} collapsable={false} style={s.goals} testID="map-goals" onPress={() => d.setFilterVisible(true)}
          accessibilityRole="button" accessibilityLabel="Edit macros">
          <Ionicons name="options-outline" size={16} color={EDITORIAL.green} /><Text style={s.locationText}>Macros</Text>
        </Pressable>
        {!d.isOnboardingPreview && <PriceFilterButton testID="map-price" />}
        {!d.isOnboardingPreview && <ShuffleButton style={s.shuffle} disabled={!d.canShuffle} onPress={d.handleShuffle} />}
      </View>
      {pendingArea && <Pressable style={s.areaSearch} testID="map-search-area" accessibilityRole="button"
        accessibilityLabel="Search this area" accessibilityHint="Search near the center of the map with your current meal targets"
        onPress={() => d.handlePickLocation({ ...pendingArea, name: 'Map area' })}>
        <Ionicons name="search" size={17} color={EDITORIAL.green} /><Text style={s.locationText}>Search this area</Text>
      </Pressable>}
    </View>
    <View style={s.foreground} pointerEvents="box-none">
      <View style={s.spacer} pointerEvents="none" />
      <View testID="map-tray" style={[s.tray, { marginBottom: bottomClearance, maxHeight: maxTrayHeight }]}
        onLayout={event => { setTrayHeight(event.nativeEvent.layout.height); onTourLayoutChange?.(); }}>
        {fallback && <Text style={s.fallback} testID="map-location-fallback">
          {d.location.source === 'fallback-denied' ? 'Location off' : 'Location unavailable'} · Showing {d.locationLabel}. Change area above.
        </Text>}
        {!showRestaurants && <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}
          contentContainerStyle={s.status} keyboardShouldPersistTaps="handled">
          {d.loading || d.refreshing || d.location.loading ? <View accessibilityLiveRegion="polite">
            <ActivityIndicator color={EDITORIAL.green} /><Text style={s.body}>Finding spots…</Text>
          </View> : d.error ? <>
            <Text style={s.body} accessibilityRole="alert">{d.error}</Text>
            <Pressable style={s.action} onPress={() => { void d.handleRefresh(); }} testID="preview-retry" accessibilityRole="button"><Text style={s.link}>Try again</Text></Pressable>
          </> : d.outOfArea ? <View style={s.emptyRow}>
            <EmptyStateBadge kind="range" />
            <View style={s.emptyCopy}>
              <Text style={s.heading}>We're not in your area yet</Text>
              <Text style={s.body}>Fitsy is launching in Los Angeles first - your city is next on the list.</Text>
              {d.isOnboardingPreview ? <Pressable style={s.action} onPress={d.handleJoinWaitlist} testID="discovery-join-waitlist" accessibilityRole="button">
                <Text style={s.link}>Keep me posted</Text>
              </Pressable> : <Text style={s.body} testID="discovery-waitlist-note">We'll let you know</Text>}
            </View>
          </View> : d.priceUnder !== null && d.canSearch ? <View style={s.emptyRow}>
            <View style={s.emptyCopy}>
              <Text style={s.heading}>{`Nothing ${priceLimitLabel(d.priceUnder).toLowerCase()} here`}</Text>
              <Text style={s.body}>{`No meal with a listed price ${priceLimitLabel(d.priceUnder).toLowerCase()} matches this search.`}</Text>
              <Pressable style={s.action} onPress={() => setPriceLimit(null)} testID="discovery-empty-remove-price" accessibilityRole="button"><Text style={s.link}>Remove price limit</Text></Pressable>
              <Pressable style={s.action} onPress={() => d.setFilterVisible(true)} testID="discovery-empty-edit" accessibilityRole="button"><Text style={s.link}>Adjust meal targets</Text></Pressable>
              {d.hasQuery && <Pressable style={s.action} onPress={d.handleClearQuery} testID="discovery-empty-clear" accessibilityRole="button"><Text style={s.link}>Clear search</Text></Pressable>}
            </View>
          </View> : <View style={s.emptyRow}>
            {macrosMismatch && <EmptyStateBadge kind="macros" />}
            <View style={s.emptyCopy}>
              <Text style={s.heading}>{macrosMismatch ? 'Nothing fits your targets here' : emptyTitle}</Text>
              <Text style={s.body}>{macrosMismatch ? 'There are meals nearby, but none match your current meal targets. Loosen them to see more.'
                : 'Try another dish or area, or adjust your meal targets.'}</Text>
              <Pressable style={s.action} onPress={() => d.setFilterVisible(true)} testID="discovery-empty-edit" accessibilityRole="button"><Text style={s.link}>Adjust meal targets</Text></Pressable>
              {d.hasQuery && <Pressable style={s.action} onPress={d.handleClearQuery} testID="discovery-empty-clear" accessibilityRole="button"><Text style={s.link}>Clear search</Text></Pressable>}
            </View>
          </View>}
        </ScrollView>}
        {showRestaurants && <ScrollView ref={carousel} horizontal testID="map-carousel" style={{ height: compact ? 174 : 210, flexGrow: 0 }}
          showsHorizontalScrollIndicator={false} snapToInterval={stride} decelerationRate="fast" disableIntervalMomentum
          contentContainerStyle={s.carousel} keyboardShouldPersistTaps="handled"
          onLayout={() => { restoreCarousel(); onTourLayoutChange?.(); }} onContentSizeChange={() => { if (!userDragged.current) restoreCarousel(); }}
          onScrollBeginDrag={() => { userDragged.current = true; }}
          onScroll={loadMoreNearEnd} scrollEventThrottle={64}
          onMomentumScrollEnd={event => {
            if (!userDragged.current) return;
            userDragged.current = false;
            const result = cards[Math.min(cards.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.x / stride)))];
            if (result) select(result, false);
          }}>
          {cards.map((result, position) => <View key={result.id} style={s.cardShadow} ref={position === 0 && active ? d.tourHeroRef : undefined} collapsable={false} testID={result.id === selectedId ? 'map-preview' : undefined}>
            <DiscoveryMapCard result={result} locked={(d.locked === true && !d.isOnboardingPreview) || result.id === d.lockedTeaser?.id}
              onboardingPreview={d.isOnboardingPreview} hideDishName={d.isOnboardingPreview && position > 0}
              style={{ width: cardWidth, height: compact ? 174 : 210 }}
              testID={result.id === selectedId ? 'map-preview-open' : `map-card-${position}`} onPress={() => open(result)}
              label={`Open ${mapRestaurantLabel(result)}`} page={`${position + 1} / ${cards.length}`}
              pageTestID={position === Math.max(0, index) ? 'map-page' : undefined} />
          </View>)}
          {paged && (more || cards.length > 1) && <View style={s.moreCard}>
            {more ? <ActivityIndicator color={EDITORIAL.green} /> : <Text style={s.link}>That's all nearby</Text>}
          </View>}
        </ScrollView>}
        {d.isOnboardingPreview && !d.loading && !d.refreshing && !d.error && !d.outOfArea &&
          <Pressable ref={active ? d.tourMoreRef : undefined} collapsable={false} style={s.previewUnlock} testID="locked-value-cta"
            onPress={() => { void d.unlockPreview(); }} accessibilityRole="button"
            accessibilityLabel={cards.length ? 'Explore full menus. Explore full menus with Pro.' : 'Keep exploring. Try another dish or area. Explore Pro plans.'}>
            <Text style={s.link}>{cards.length ? 'Explore full menus with Pro →' : 'Explore Pro plans →'}</Text>
          </Pressable>}
      </View>
    </View>
  </View>;
}
