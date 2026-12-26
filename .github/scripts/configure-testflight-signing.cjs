const fs = require('node:fs');
const { createRequire } = require('node:module');

const mobileRequire = createRequire(`${process.cwd()}/package.json`);
const expoRequire = createRequire(mobileRequire.resolve('expo/config-plugins'));
const xcode = expoRequire('xcode');

const [team, bundleId, profile] = process.argv.slice(2);
const projectPath = 'ios/app.xcodeproj/project.pbxproj';
const project = xcode.project(projectPath).parseSync();
const target = project.getFirstTarget();
const objects = project.hash.project.objects;
const release = objects.XCConfigurationList[target.firstTarget.buildConfigurationList]
  .buildConfigurations.map(({ value }) => objects.XCBuildConfiguration[value])
  .find(({ name }) => name === 'Release');

if (
  !release ||
  release.buildSettings.PRODUCT_BUNDLE_IDENTIFIER !== bundleId
) {
  throw new Error('The Expo iOS Release target does not match the signing profile.');
}

Object.assign(release.buildSettings, {
  CODE_SIGN_STYLE: 'Manual',
  CODE_SIGN_IDENTITY: '"Apple Distribution"',
  '"CODE_SIGN_IDENTITY[sdk=iphoneos*]"': '"Apple Distribution"',
  DEVELOPMENT_TEAM: team,
  PROVISIONING_PROFILE_SPECIFIER: profile,
});

const attributes = project.getFirstProject().firstProject.attributes;
attributes.TargetAttributes ??= {};
attributes.TargetAttributes[target.uuid] ??= {};
attributes.TargetAttributes[target.uuid].ProvisioningStyle = 'Manual';

fs.writeFileSync(projectPath, project.writeSync());
