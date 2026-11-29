const { withDangerousMod } = require('expo/config-plugins');
const { readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

// react-native-maps 1.20.1 inserts a child at the index Fabric's legacy interop hands it, with no bounds check.
// When the native child array is shorter than Fabric's tree, NSMutableArray aborts the app (SIGABRT in
// -[AIRMap insertReactSubview:atIndex:], TestFlight crashes Nov 11 and Nov 29, #1115). Clamp to the array count.
const unsafe = '[_reactSubviews insertObject:(UIView *)subview atIndex:(NSUInteger) atIndex];';
const clamped = '[_reactSubviews insertObject:(UIView *)subview atIndex:MIN((NSUInteger) atIndex, _reactSubviews.count)];';

function clampInsert(source) {
  if (source.includes(clamped)) return source;
  // Fail the prebuild loudly when a library upgrade moves the line, instead of shipping the crash again.
  if (!source.includes(unsafe)) throw new Error('react-native-maps AIRMap.m changed: update plugins/withMapsIndexClamp.cjs (#1115)');
  return source.replace(unsafe, clamped);
}

function patchAirMap(path) {
  writeFileSync(path, clampInsert(readFileSync(path, 'utf8')));
}

module.exports = config => withDangerousMod(config, ['ios', async modConfig => {
  patchAirMap(join(dirname(require.resolve('react-native-maps/package.json')), 'ios/AirMaps/AIRMap.m'));
  return modConfig;
}]);
module.exports.clampInsert = clampInsert;
