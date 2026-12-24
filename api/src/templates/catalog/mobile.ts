import { z } from 'zod';
import { scriptName } from '../settings';
import { defineTemplate, missingFiles, type SecretRequirement } from '../template';
import {
  checkout,
  checksWorkflow,
  expression,
  type Job,
  manualRun,
  nodeSetup,
  type Step,
  secret,
  taggedCommit,
  type Workflow,
  workflowFile,
} from '../workflow';

const signingSecrets = [
  'ANDROID_KEYSTORE',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
];

const environment = z.object({ script: scriptName.default('build') });

export const mobileTemplate = defineTemplate({
  id: 'mobile',
  version: 1,
  target: 'mobile',
  reads: ['package.json', 'package-lock.json', 'android/gradlew', 'ios/App/App/Info.plist'],
  settings: z.object({
    ios: z.boolean().default(true),
    environments: z
      .object({ pre: environment.optional(), pro: environment.optional() })
      .refine(({ pre, pro }) => pre || pro),
  }),
  obstacles: (repository) =>
    missingFiles(repository, ['package.json', 'package-lock.json', 'android/gradlew']),
  build({ ios, environments: { pre, pro } }, repository) {
    const withIos = ios && repository.files['ios/App/App/Info.plist'] !== undefined;
    return {
      files: [
        checksWorkflow(repository),
        ...(pre ? [workflowFile('deploy-pre.yml', previewWorkflow(pre.script))] : []),
        ...(pro ? [workflowFile('deploy-prod.yml', releaseWorkflow(pro.script, withIos))] : []),
      ],
      secrets: pro
        ? signingSecrets.map((name): SecretRequirement => ({ name, environment: 'pro' }))
        : [],
      workflows: {
        ...(pre && { pre: { file: 'deploy-pre.yml', input: 'ref', accepts: 'ref' } }),
        ...(pro && { pro: { file: 'deploy-prod.yml', input: 'tag', accepts: 'tag' } }),
      },
    };
  },
});

const webSteps = (ref: string, script: string, platform: 'android' | 'ios'): Step[] => [
  checkout(ref),
  ...nodeSetup,
  { name: 'Compilar web', run: `npm run ${script}` },
  { name: 'Sincronizar Capacitor', run: `npx cap sync ${platform}` },
];

const java: Step = {
  name: 'Preparar Java',
  uses: 'actions/setup-java@v6',
  with: { distribution: 'temurin', 'java-version': 21, cache: 'gradle' },
};

const upload = (name: string, path: string): Step => ({
  name: 'Guardar archivos',
  uses: 'actions/upload-artifact@v7',
  with: { name, path, 'if-no-files-found': 'error' },
});

const previewWorkflow = (script: string): Workflow => ({
  name: 'Desplegar PRE',
  on: manualRun('ref'),
  permissions: { contents: 'read' },
  concurrency: { group: 'deploy-pre', 'cancel-in-progress': false },
  jobs: {
    android: {
      name: 'Android',
      'runs-on': 'ubuntu-latest',
      'timeout-minutes': 30,
      steps: [
        ...webSteps(expression('inputs.ref'), script, 'android'),
        java,
        { name: 'Compilar APK', run: 'cd android && bash ./gradlew assembleDebug' },
        upload('android', 'android/app/build/outputs/apk/debug/*.apk'),
      ],
    },
  },
});

const releaseWorkflow = (script: string, ios: boolean): Workflow => ({
  name: 'Desplegar PRO',
  on: manualRun('tag'),
  permissions: { contents: 'read' },
  concurrency: { group: 'deploy-prod', 'cancel-in-progress': false },
  jobs: {
    android: {
      name: 'Android',
      'runs-on': 'ubuntu-latest',
      'timeout-minutes': 30,
      steps: [
        ...webSteps(taggedCommit, script, 'android'),
        java,
        {
          name: 'Compilar y firmar',
          env: Object.fromEntries(signingSecrets.map((name) => [name, secret(name)])),
          run: signAndroid,
        },
        upload('android', 'android-files/*'),
      ],
    },
    ...(ios && { ios: iosJob(script) }),
    release: {
      name: 'Release',
      needs: ios ? ['android', 'ios'] : 'android',
      'runs-on': 'ubuntu-latest',
      'timeout-minutes': 10,
      permissions: { contents: 'write' },
      steps: [
        {
          name: 'Reunir archivos',
          uses: 'actions/download-artifact@v8',
          with: { path: 'files', 'merge-multiple': true },
        },
        {
          name: 'Publicar release',
          env: {
            GH_TOKEN: secret('GITHUB_TOKEN'),
            GH_REPO: expression('github.repository'),
            TAG: expression('inputs.tag'),
          },
          run: publishRelease,
        },
      ],
    },
  },
});

const iosJob = (script: string): Job => ({
  name: 'iOS',
  'runs-on': 'macos-26',
  'timeout-minutes': 45,
  steps: [
    ...webSteps(taggedCommit, script, 'ios'),
    { name: 'Compilar sin firmar', run: archiveIos },
    upload('ios', 'ios/build/App.ipa'),
  ],
});

const signAndroid = `for name in ${signingSecrets.join(' ')}; do
  if [ -z "\${!name}" ]; then
    echo "::error::Falta el secreto $name"
    exit 1
  fi
done
keystore="$RUNNER_TEMP/release.keystore"
trap 'rm -f "$keystore"' EXIT
(umask 077 && printf '%s' "$ANDROID_KEYSTORE" | base64 --decode > "$keystore")

(cd android && bash ./gradlew assembleRelease bundleRelease \\
  "-Pandroid.injected.signing.store.file=$keystore" \\
  "-Pandroid.injected.signing.store.password=$ANDROID_KEYSTORE_PASSWORD" \\
  "-Pandroid.injected.signing.key.alias=$ANDROID_KEY_ALIAS" \\
  "-Pandroid.injected.signing.key.password=$ANDROID_KEY_PASSWORD")

mkdir android-files
cp android/app/build/outputs/apk/release/app-release.apk android-files/
cp android/app/build/outputs/bundle/release/app-release.aab android-files/
`;

const archiveIos = `if [ -d ios/App/App.xcworkspace ]; then
  source=(-workspace ios/App/App.xcworkspace)
else
  source=(-project ios/App/App.xcodeproj)
fi
xcodebuild "\${source[@]}" -scheme App -configuration Release \\
  -destination 'generic/platform=iOS' -archivePath ios/build/App.xcarchive \\
  CODE_SIGNING_ALLOWED=NO archive
mkdir -p ios/build/Payload
cp -R ios/build/App.xcarchive/Products/Applications/App.app ios/build/Payload/
cd ios/build
zip -qry App.ipa Payload
`;

const publishRelease = `if gh release view "$TAG" > /dev/null 2>&1; then
  gh release upload "$TAG" files/* --clobber
  gh release edit "$TAG" --latest
else
  gh release create "$TAG" files/* --verify-tag --generate-notes --latest
fi
`;
