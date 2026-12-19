import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const modulePath = resolve(__dirname, 'native-identity.mjs');
const profilePath = resolve(__dirname, 'build-profile.mjs');
const productFlowPath = resolve(__dirname, 'product-flow.mjs');
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const runCase = (body: string) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
  `import {nativeIdentity,nativeBuildDecision,reusableNativeReceipt,profileIdentity,sealReceipt,identityHash,buildInputDrift,establishPreparationBaseline} from ${JSON.stringify(modulePath)};
   import {embeddedBundleCompatibility} from ${JSON.stringify(profilePath)};
   import {archiveActiveReceipt,preserveRetainedArtifacts} from ${JSON.stringify(productFlowPath)};
   import {writeFileSync,readFileSync,mkdirSync,readdirSync} from 'node:fs';
   import {createHash} from 'node:crypto';
   const root=process.env.FITSY_FIXTURE_ROOT;
   const fixture=()=>JSON.parse(readFileSync(root+'/fixture.json'));
   const execute=(cmd,args)=>{
     if(cmd==='git') return 'apps/mobile/app.config.ts\\0apps/mobile/eas.json\\0apps/mobile/lib/screen.tsx\\0apps/mobile/lib/screen.test.tsx\\0apps/mobile/ios/Native.swift\\0apps/mobile/android/Native.kt\\0apps/mobile/plugins/widget/README.md\\0apps/mobile/plugins/widget/Widget.swift\\0';
     if(args.includes('introspect')) return JSON.stringify(fixture().expo);
     if(args.includes('resolve')) return JSON.stringify(fixture().expoGraph);
     if(args.includes('react-native-config')) return JSON.stringify(fixture().rnGraph);
     if(cmd==='xcodebuild') return fixture().toolchain;
     if(cmd==='xcrun') return '26.0';
     if(cmd==='xcode-select') return '/Applications/Xcode.app/Contents/Developer';
     if(cmd==='pod') return '1.16.2';
     throw Error(cmd+' '+args.join(' '));
   };
   ${body}`], { encoding: 'utf8', env: { ...cleanEnv(), FITSY_FIXTURE_ROOT: fixtureRoot } }));

let fixtureRoot: string;
beforeEach(() => {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'fitsy-native-identity-'));
  mkdirSync(join(fixtureRoot, 'apps/mobile/ios'), { recursive: true });
  mkdirSync(join(fixtureRoot, 'apps/mobile/android'), { recursive: true });
  mkdirSync(join(fixtureRoot, 'apps/mobile/lib'), { recursive: true });
  writeFileSync(join(fixtureRoot, 'apps/mobile/app.config.ts'), 'export default {}');
  writeFileSync(join(fixtureRoot, 'apps/mobile/eas.json'), JSON.stringify({ submit: { production: { ios: { ascApiKeyId: 'before' } } } }));
  writeFileSync(join(fixtureRoot, 'apps/mobile/lib/screen.tsx'), 'original JS');
  writeFileSync(join(fixtureRoot, 'apps/mobile/lib/screen.test.tsx'), 'original test');
  writeFileSync(join(fixtureRoot, 'apps/mobile/ios/Native.swift'), 'native source');
  writeFileSync(join(fixtureRoot, 'apps/mobile/android/Native.kt'), 'android source');
  writeFileSync(join(fixtureRoot, 'package-lock.json'), JSON.stringify({ packages: {
    'node_modules/expo': { version: '54.0.0' }, 'node_modules/react-native': { version: '0.81.0' },
    'node_modules/native-module': { version: '1.0.0' }, 'node_modules/js-only': { version: '1.0.0' },
  } }));
  writeFileSync(join(fixtureRoot, 'fixture.json'), JSON.stringify({
    expo: { name: 'Fitsy', slug: 'fitsy', ios: { infoPlist: { NSLocationWhenInUseUsageDescription: 'Location' } },
      _internal: { modResults: { ios: { infoPlist: { NSLocationWhenInUseUsageDescription: 'Location' } } } }, extra: { apiBaseUrl: 'old' } },
    expoGraph: { modules: [{ packageName: 'native-module', packageVersion: '1.0.0' }] },
    rnGraph: { dependencies: {} }, toolchain: 'Xcode 26.0',
  }));
});
afterEach(() => rmSync(fixtureRoot, { recursive: true, force: true }));

test('test-only, JS and JS-only lock changes reuse the verified native binary', () => {
  const result = runCase(`
    const before=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Debug',storeMode:'test-store',buildMode:'owned-metro-test-store'}, {os:'iOS 26.0'}, {}, execute);
    const receipt=sealReceipt({nativeIdentity:before,profileIdentity:profile});
    writeFileSync(root+'/apps/mobile/lib/screen.test.tsx','split test');
    const testChange=nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true});
    writeFileSync(root+'/apps/mobile/lib/screen.tsx','changed UI');
    const jsChange=nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true});
    writeFileSync(root+'/apps/mobile/android/Native.kt','changed Android-only source');
    const androidChange=nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true});
    writeFileSync(root+'/apps/mobile/eas.json',JSON.stringify({submit:{production:{ios:{ascApiKeyId:'after'}}}}));
    const submissionChange=nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true});
    const lock=JSON.parse(readFileSync(root+'/package-lock.json'));lock.packages['node_modules/js-only'].version='2.0.0';
    writeFileSync(root+'/package-lock.json',JSON.stringify(lock));
    const jsDependency=nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true});
    const fixtureData=fixture();fixtureData.expo.extra.apiBaseUrl='new JS-only URL';
    writeFileSync(root+'/fixture.json',JSON.stringify(fixtureData));
    const publicEnv=nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true});
    process.stdout.write(JSON.stringify({testChange,jsChange,androidChange,submissionChange,jsDependency,publicEnv}));`);
  expect(result).toEqual({ testChange: { rebuild: false, reasons: [] }, jsChange: { rebuild: false, reasons: [] },
    androidChange: { rebuild: false, reasons: [] }, jsDependency: { rebuild: false, reasons: [] },
    submissionChange: { rebuild: false, reasons: [] },
    publicEnv: { rebuild: false, reasons: [] } });
});

test('native module, permission, profile and tampered artifact each give a specific reason', () => {
  const result = runCase(`
    const before=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Debug',storeMode:'test-store',buildMode:'owned-metro-test-store'}, {os:'iOS 26.0'}, {}, execute);
    const receipt=sealReceipt({nativeIdentity:before,profileIdentity:profile});
    const decision=(p=profile,intact=true)=>nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile:p,appIntact:intact});
    writeFileSync(root+'/apps/mobile/ios/Native.swift','changed native source');const nativeSource=decision();
    writeFileSync(root+'/apps/mobile/ios/Native.swift','native source');
    writeFileSync(root+'/apps/mobile/ios/Generated.swift','changed ignored generated native source');const generatedSource=decision();
    const {unlinkSync}=await import('node:fs');unlinkSync(root+'/apps/mobile/ios/Generated.swift');
    const lock=JSON.parse(readFileSync(root+'/package-lock.json'));lock.packages['node_modules/native-module'].version='2.0.0';
    writeFileSync(root+'/package-lock.json',JSON.stringify(lock));const moduleChange=decision();
    writeFileSync(root+'/package-lock.json',JSON.stringify({...lock,packages:{...lock.packages,'node_modules/native-module':{version:'1.0.0'}}}));
    const changedFixture=JSON.parse(readFileSync(root+'/fixture.json'));changedFixture.expo.ios.infoPlist.NSLocationWhenInUseUsageDescription='Precise location';
    changedFixture.expo._internal.modResults.ios.infoPlist.NSLocationWhenInUseUsageDescription='Precise location';
    writeFileSync(root+'/fixture.json',JSON.stringify(changedFixture));const permission=decision();
    writeFileSync(root+'/fixture.json',JSON.stringify({...changedFixture,expo:{...changedFixture.expo,ios:{infoPlist:{NSLocationWhenInUseUsageDescription:'Location'}},_internal:{modResults:{ios:{infoPlist:{NSLocationWhenInUseUsageDescription:'Location'}}}}}}));
    const release=profileIdentity({configuration:'Release',storeMode:'unconfigured',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    const wrongPort=profileIdentity({configuration:'Debug',storeMode:'test-store',buildMode:'owned-metro-test-store',metroPort:8100}, {os:'iOS 26.0'}, {}, execute);
    const recipe={inputs:{prepareNative:'first'},hash:identityHash({prepareNative:'first'})};
    const recipeReceipt=sealReceipt({nativeIdentity:before,profileIdentity:profile,recipeIdentity:recipe});
    const changedRecipe={inputs:{prepareNative:'second'},hash:identityHash({prepareNative:'second'})};
    const recipeChange=nativeBuildDecision({receipt:recipeReceipt,native:before,profile,recipe:changedRecipe,appIntact:true});
    process.stdout.write(JSON.stringify({nativeSource,generatedSource,moduleChange,permission,profile:decision(release),wrongPort:decision(wrongPort),recipeChange,tampered:decision(profile,false),
      tamperedReceipt:nativeBuildDecision({receipt:{...receipt,appHash:'forged'},native:before,profile,appIntact:true}),
      missing:nativeBuildDecision({receipt:null,native:before,profile,appIntact:false})}));`);
  for (const [key, pattern] of Object.entries({ nativeSource: /Native.swift/, generatedSource: /Generated.swift/,
    moduleChange: /native-module/,
    permission: /NSLocationWhenInUseUsageDescription/, profile: /configuration/, tampered: /artifact missing or changed/,
    wrongPort: /metroPort/,
    recipeChange: /native build recipe changed: prepareNative/,
    tamperedReceipt: /receipt changed/,
    missing: /initial build/ })) {
    const decision = result[key as keyof typeof result] as {rebuild: boolean; reasons: string[]};
    expect(decision.rebuild).toBe(true);
    expect(decision.reasons.join(' ')).toMatch(pattern);
  }
});

test('Release public store-key presence changes JS configuration without changing native capability', () => {
  const result = runCase(`
    const keyless=profileIdentity({configuration:'Release',storeMode:'unconfigured',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    const configured=profileIdentity({configuration:'Release',storeMode:'apple-simulator',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    process.stdout.write(JSON.stringify({same:keyless.hash===configured.hash,capability:configured.inputs.storeCapability}));`);
  expect(result).toEqual({ same: true, capability: 'apple-native' });
});

test('Debug, Release, Debug selects the retained intact binary without another compile', () => {
  const result = runCase(`
    const debug=profileIdentity({configuration:'Debug',storeMode:'test-store',buildMode:'owned-metro-test-store'}, {os:'iOS 26.0'}, {}, execute);
    const release=profileIdentity({configuration:'Release',storeMode:'unconfigured',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    const recipe={inputs:{prepareNative:'same'},hash:identityHash({prepareNative:'same'})};
    writeFileSync(root+'/apps/mobile/ios/Generated.swift','Debug generated');
    const debugReceipt=sealReceipt({nativeIdentity:nativeIdentity(root,{},execute),profileIdentity:debug,recipeIdentity:recipe,app:'Debug.app'});
    writeFileSync(root+'/apps/mobile/ios/Generated.swift','Release generated');
    const current=nativeIdentity(root,{},execute);
    const releaseReceipt=sealReceipt({nativeIdentity:current,profileIdentity:release,recipeIdentity:recipe,app:'Release.app'});
    const receipts=[releaseReceipt,debugReceipt];
    const chosen=reusableNativeReceipt(receipts,current,debug,recipe,()=>true);
    writeFileSync(root+'/apps/mobile/ios/Generated.swift','manual native edit');
    const edited=reusableNativeReceipt(receipts,nativeIdentity(root,{},execute),debug,recipe,()=>true);
    const tampered=reusableNativeReceipt([releaseReceipt,{...debugReceipt,app:'forged'}],current,debug,recipe,()=>true);
    process.stdout.write(JSON.stringify({chosen:chosen?.app,edited:edited?.app||null,tampered:tampered?.app||null}));`);
  expect(result).toEqual({ chosen: 'Debug.app', edited: null, tampered: null });
});

test('a prior intact Release artifact with current embedded JavaScript is selected', () => {
  const result = runCase(`
    const native=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Release',storeMode:'unconfigured',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    const recipe={inputs:{prepareNative:'same'},hash:identityHash({prepareNative:'same'})};
    const stale=sealReceipt({nativeIdentity:native,profileIdentity:profile,recipeIdentity:recipe,app:'newer.app',buildMode:'embedded-release',jsHash:'newer',configHash:'same'});
    const current=sealReceipt({nativeIdentity:native,profileIdentity:profile,recipeIdentity:recipe,app:'older.app',buildMode:'embedded-release',jsHash:'current',configHash:'same'});
    const matching=[stale,current].filter(r=>embeddedBundleCompatibility(r,'current','same').compatible);
    process.stdout.write(JSON.stringify({selected:reusableNativeReceipt(matching,native,profile,recipe,()=>true)?.app}));`);
  expect(result).toEqual({ selected: 'older.app' });
});

test('a Release refresh preserves the overwritten app for a later JavaScript revert', () => {
  const result = runCase(`
    const build=root+'/product-build',resume=root+'/resume';
    const app=build+'/Build/Products/Release-iphonesimulator/Fitsy.app';
    mkdirSync(app,{recursive:true});mkdirSync(resume,{recursive:true});
    writeFileSync(app+'/main.jsbundle','v1');
    const hash=value=>createHash('sha256').update('main.jsbundle\\0').update(value).digest('hex');
    const native=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Release',storeMode:'unconfigured',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    const recipe={inputs:{prepareNative:'same'},hash:identityHash({prepareNative:'same'})};
    writeFileSync(build+'/receipt.json',JSON.stringify(sealReceipt({nativeIdentity:native,profileIdentity:profile,
      recipeIdentity:recipe,app,appHash:hash('v1'),buildMode:'embedded-release',jsHash:'v1',configHash:'same'})));
    const original=readFileSync(build+'/receipt.json','utf8');
    archiveActiveReceipt(app,build,resume);
    writeFileSync(app+'/main.jsbundle','v2');
    const files=readdirSync(resume).map(name=>readFileSync(resume+'/'+name,'utf8'));
    const archived=files.map(value=>JSON.parse(value)).find(value=>value.app!==app);
    const chosen=reusableNativeReceipt([archived],native,profile,recipe,
      receipt=>receipt.appHash===hash(readFileSync(receipt.app+'/main.jsbundle')));
    process.stdout.write(JSON.stringify({preserved:readFileSync(archived.app+'/main.jsbundle','utf8'),
      current:readFileSync(app+'/main.jsbundle','utf8'),selected:chosen?.app===archived.app,
      raw:files.includes(original)}));`);
  expect(result).toEqual({ preserved: 'v1', current: 'v2', selected: true, raw: true });
});

test('v1, v2, v1, v3, v2 preserves an inactive Release artifact before output overwrite', () => {
  const result = runCase(`
    const build=root+'/product-build',resume=root+'/resume';
    const app=build+'/Build/Products/Release-iphonesimulator/Fitsy.app';
    mkdirSync(app,{recursive:true});mkdirSync(resume,{recursive:true});
    const hash=value=>createHash('sha256').update('main.jsbundle\\0').update(value).digest('hex');
    const native=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Release',storeMode:'unconfigured',buildMode:'embedded-release'}, {os:'iOS 26.0'}, {}, execute);
    const recipe={inputs:{prepareNative:'same'},hash:identityHash({prepareNative:'same'})};
    const write=(version,path=app)=>{writeFileSync(path+'/main.jsbundle',version);
      writeFileSync(build+'/receipt.json',JSON.stringify(sealReceipt({nativeIdentity:native,profileIdentity:profile,
        recipeIdentity:recipe,app:path,appHash:hash(version),buildMode:'embedded-release',jsHash:version,configHash:'same'})));};
    write('v1');archiveActiveReceipt(app,build,resume);
    write('v2');
    const v1=readdirSync(resume).map(name=>JSON.parse(readFileSync(resume+'/'+name))).find(value=>value.app!==app);
    archiveActiveReceipt(null,build,resume);
    writeFileSync(build+'/receipt.json',JSON.stringify(v1));
    writeFileSync(resume+'/native-receipt-superseded-1.json',JSON.stringify({...v1,app:42}));
    preserveRetainedArtifacts(app,build,resume);archiveActiveReceipt(app,build,resume);
    write('v3');
    const retained=readdirSync(resume).map(name=>JSON.parse(readFileSync(resume+'/'+name)));
    const selected=reusableNativeReceipt(retained.filter(r=>r.jsHash==='v2'),native,profile,recipe,
      receipt=>receipt.appHash===hash(readFileSync(receipt.app+'/main.jsbundle')));
    process.stdout.write(JSON.stringify({reusedV2:!!selected,preservedBundle:selected&&readFileSync(selected.app+'/main.jsbundle','utf8'),
      rawV2:retained.some(r=>r.jsHash==='v2'&&r.app===app)}));`);
  expect(result).toEqual({ reusedV2: true, preservedBundle: 'v2', rawV2: true });
});

test('editing an Expo plugin native sound resource requires a rebuild with its path', () => {
  mkdirSync(join(fixtureRoot, 'apps/mobile/assets'), { recursive: true });
  writeFileSync(join(fixtureRoot, 'apps/mobile/assets/alert.wav'), 'first sound');
  const result = runCase(`
    const data=fixture();data.expo.plugins=[['expo-notifications',{sounds:['./assets/alert.wav']}]];
    writeFileSync(root+'/fixture.json',JSON.stringify(data));
    const native=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Debug',storeMode:'test-store',buildMode:'owned-metro-test-store'}, {os:'iOS 26.0'}, {}, execute);
    const receipt=sealReceipt({nativeIdentity:native,profileIdentity:profile});
    writeFileSync(root+'/apps/mobile/assets/alert.wav','changed sound');
    process.stdout.write(JSON.stringify(nativeBuildDecision({receipt,native:nativeIdentity(root,{},execute),profile,appIntact:true})));`);
  expect(result.rebuild).toBe(true);
  expect(result.reasons.join(' ')).toContain('apps/mobile/assets/alert.wav');
});

// FIT-73: a README under a native plugin folder changed the key of every checkout that had it; markdown never reaches the compile.
test('a docs-only README under a native plugin folder keeps the native key, while a plugin source edit still rebuilds', () => {
  mkdirSync(join(fixtureRoot, 'apps/mobile/plugins/widget'), { recursive: true });
  writeFileSync(join(fixtureRoot, 'apps/mobile/plugins/widget/README.md'), 'first docs');
  writeFileSync(join(fixtureRoot, 'apps/mobile/plugins/widget/Widget.swift'), 'first native');
  const result = runCase(`
    const native=nativeIdentity(root,{},execute);
    const profile=profileIdentity({configuration:'Debug',storeMode:'test-store',buildMode:'owned-metro-test-store'}, {os:'iOS 26.0'}, {}, execute);
    const receipt=sealReceipt({nativeIdentity:native,profileIdentity:profile});
    writeFileSync(root+'/apps/mobile/plugins/widget/README.md','second docs');
    const afterDocs=nativeIdentity(root,{},execute);
    writeFileSync(root+'/apps/mobile/plugins/widget/Widget.swift','second native');
    const afterNative=nativeIdentity(root,{},execute);
    process.stdout.write(JSON.stringify({sameKey:afterDocs.hash===native.hash,
      docsRebuild:nativeBuildDecision({receipt,native:afterDocs,profile,appIntact:true}).rebuild,
      nativeReasons:nativeBuildDecision({receipt,native:afterNative,profile,appIntact:true}).reasons}));`);
  expect(result.sameKey).toBe(true);
  expect(result.docsRebuild).toBe(false);
  expect(result.nativeReasons.join(' ')).toContain('apps/mobile/plugins/widget/Widget.swift');
});

test('a source edit during preparation or compilation cannot be certified by the completed receipt', () => {
  const result = runCase(`
    const native=nativeIdentity(root,{},execute),recipe={hash:'recipe'};
    const before={native,jsHash:'initial',configHash:'config',recipe};
    writeFileSync(root+'/apps/mobile/lib/screen.tsx','changed while Xcode was bundling');
    const afterJs={...before,jsHash:'changed'};
    writeFileSync(root+'/apps/mobile/ios/Generated.swift','changed generated source during compilation');
    const afterNative={...before,native:nativeIdentity(root,{},execute)};
    process.stdout.write(JSON.stringify({js:buildInputDrift(before,afterJs,true),native:buildInputDrift(before,afterNative,true)}));`);
  expect(result.js).toContain('JavaScript');
  expect(result.native).toContain('native source or resolved graph');
});

// #1088: `expo config --type introspect` reads the generated apps/mobile/ios when it exists, so a fresh worktree's identity before
// prebuild can never equal the identity after it. The baseline must be taken after the project is generated.
const dependentExecute = `
  const dependent=(cmd,args)=>{
    const generated=existsSync(root+'/apps/mobile/ios/Fitsy');
    if(args.includes('introspect')){ const expo=fixture().expo; return JSON.stringify({...expo,ios:{...expo.ios,infoPlist:{...expo.ios.infoPlist,UIRequiredDeviceCapabilities:generated?['arm64']:['armv7']}}}); }
    return execute(cmd,args);
  };
  const generate=()=>{ mkdirSync(root+'/apps/mobile/ios/Fitsy',{recursive:true}); writeFileSync(root+'/apps/mobile/ios/Fitsy/Info.plist','generated'); calls.push('generate'); };
  const calls=[];
  const inputs=native=>({native,jsHash:'js',configHash:'cfg',recipe:{hash:'recipe'}});
  const freshRoot=()=>rmSync(root+'/apps/mobile/ios',{recursive:true,force:true});`;

test('a fresh worktree passes native preparation: the baseline is taken after generating the project (#1088)', () => {
  const result = runCase(`
    import {existsSync,rmSync} from 'node:fs';
    ${dependentExecute}
    freshRoot();
    const early=nativeIdentity(root,{},dependent);
    generate();
    const naive=buildInputDrift(inputs(early),inputs(nativeIdentity(root,{},dependent)));
    calls.length=0; freshRoot();
    const baseline=establishPreparationBaseline({root,early,generate,identity:()=>nativeIdentity(root,{},dependent)});
    const afterPrepare=nativeIdentity(root,{},dependent); // a second, idempotent prebuild changes nothing
    process.stdout.write(JSON.stringify({naive,generated:baseline.generated,calls:[...calls],
      drift:buildInputDrift(inputs(baseline.native),inputs(afterPrepare))}));`);
  expect(result.naive).toEqual(['native source or resolved graph']);
  expect(result.generated).toBe(true);
  expect(result.calls).toEqual(['generate']);
  expect(result.drift).toEqual([]);
});

test('an existing generated project keeps its identity as the baseline and generates nothing (#1088)', () => {
  const result = runCase(`
    import {existsSync,rmSync} from 'node:fs';
    ${dependentExecute}
    generate(); calls.length=0;
    const early=nativeIdentity(root,{},dependent);
    const baseline=establishPreparationBaseline({root,early,generate,identity:()=>nativeIdentity(root,{},dependent)});
    process.stdout.write(JSON.stringify({generated:baseline.generated,calls,same:baseline.native.hash===early.hash}));`);
  expect(result).toEqual({ generated: false, calls: [], same: true });
});

test('the guard stays strict: a native source change while generating the baseline is still refused (#1088)', () => {
  const result = runCase(`
    import {existsSync,rmSync} from 'node:fs';
    ${dependentExecute}
    freshRoot();
    const early=nativeIdentity(root,{},dependent);
    let message='';
    try { establishPreparationBaseline({root,early,generate:()=>{generate(); const f=fixture(); f.expoGraph.modules.push({packageName:'js-only',packageVersion:'1.0.0'}); writeFileSync(root+'/fixture.json',JSON.stringify(f));},
      identity:()=>nativeIdentity(root,{},dependent)}); } catch(error){ message=error.message; }
    process.stdout.write(JSON.stringify({message}));`);
  expect(result.message).toMatch(/Inputs changed while generating the native project baseline/);
});

describe('native identity child failures (#1135)', () => {
  it('reports exit code, stderr and stdout tail when a child fails', () => {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e',
      `import {command} from ${JSON.stringify(modulePath)};
       try { command(process.execPath, ['-e', 'process.stdout.write("out-line"); process.stderr.write("err-line"); process.exit(3)'], process.cwd(), process.env); }
       catch (error) { process.stdout.write(error.message); }`], { encoding: 'utf8' });
    expect(output).toContain('exit=3');
    expect(output).toContain('stderr: err-line');
    expect(output).toContain('stdout tail: out-line');
  });
});
