#!/usr/bin/env node
// usage: node scripts/reels/dish-candidates.mjs <lat> <lng> <miles> <absolute output folder>
// The kept wrapper runs plain node and Node 20 cannot load TypeScript, so load tsx, as node --import tsx would, before the lister and its guard.
import 'tsx';

await import('./dish-candidates.ts');
