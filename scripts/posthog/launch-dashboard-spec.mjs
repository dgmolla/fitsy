// The launch dashboard's definition: its name, the five tiles and the query each tile sends to PostHog.
// Kept apart from the wrapper so the shape can be tested without a PostHog key.
export const DASHBOARD_NAME = 'Fitsy launch';
export const INSIGHT_PREFIX = 'Launch: ';

// Each tile counts events the mobile app sends (docs/engineering/architecture/analytics-events.md).
// The people tile breaks down by the person's test flag, so real users show up once the release fix lands.
export const INSIGHTS = [
  {
    name: `${INSIGHT_PREFIX}people per day, test vs real`,
    series: [{ kind: 'EventsNode', math: 'dau', name: 'People with any event' }],
    breakdownFilter: { breakdown: '$internal_or_test_user', breakdown_type: 'person' },
  },
  {
    name: `${INSIGHT_PREFIX}searches per day`,
    series: [{ kind: 'EventsNode', event: 'search_performed', math: 'total', name: 'Searches' }],
  },
  {
    name: `${INSIGHT_PREFIX}restaurant views per day`,
    series: [{ kind: 'EventsNode', event: 'restaurant_detail_viewed', math: 'total', name: 'Restaurant views' }],
  },
  {
    name: `${INSIGHT_PREFIX}onboardings completed per day`,
    series: [{ kind: 'EventsNode', event: 'onboarding_completed', math: 'total', name: 'Onboardings completed' }],
  },
  {
    name: `${INSIGHT_PREFIX}failures per day`,
    series: [
      { kind: 'EventsNode', event: 'search_failed', math: 'total', name: 'Search failed' },
      { kind: 'EventsNode', event: 'restaurant_detail_failed', math: 'total', name: 'Restaurant detail failed' },
    ],
  },
];

export function trendsQuery(spec) {
  return {
    kind: 'InsightVizNode',
    source: {
      kind: 'TrendsQuery',
      series: spec.series,
      interval: 'day',
      dateRange: { date_from: '-14d' },
      ...(spec.breakdownFilter ? { breakdownFilter: spec.breakdownFilter } : {}),
    },
  };
}
