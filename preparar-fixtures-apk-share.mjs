import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root = path.dirname(fileURLToPath(import.meta.url));
const apkc = process.env.APKC;
const jar = process.env.ANDROID_JAR;
const key = process.env.APKC_TEST_KEYSTORE;
const out = process.env.APK_SHARE_FIXTURE_DIR;
if (![apkc, jar, key, out].every(Boolean)) throw new Error('APKC, ANDROID_JAR, APKC_TEST_KEYSTORE y APK_SHARE_FIXTURE_DIR son obligatorios');
const source = path.join(root, 'fixtures', 'apk-share');
await rm(out, {recursive:true, force:true});
await mkdir(out, {recursive:true});
const apps = [
  {package:'org.apkc.synthetic.alpha', short:'alpha'},
  {package:'org.apkc.synthetic.beta', short:'beta'},
];
for (const app of apps) {
  const project = path.join(out, 'project-' + app.short);
  await cp(source, project, {recursive:true});
  const packagePath = app.package.replaceAll('.', '/');
  const files = ['AndroidManifest.xml','src/@PACKAGE_PATH@/MainActivity.java'];
  for (const relative of files) {
    const destination = relative.includes('@PACKAGE_PATH@')
      ? path.join(project, 'src', packagePath, 'MainActivity.java')
      : path.join(project, relative);
    const originalPath = path.join(project, relative);
    let content = await readFile(originalPath, 'utf8');
    content = content.replaceAll('@PACKAGE@', app.package)
      .replaceAll('@PACKAGE_PATH@', packagePath).replaceAll('@SHORT@', app.short);
    if (/@(?:PACKAGE|PACKAGE_PATH|SHORT)@/.test(content)) throw new Error(`unexpanded fixture token in ${destination}`);
    await mkdir(path.dirname(destination), {recursive:true});
    await writeFile(destination, content);
    if (destination !== originalPath) await rm(originalPath);
  }
  const args = ['build', '--linker', 'go', '--compiler', 'go', '--signer', 'go',
    '--android-jar', jar, '--sdk-version', '34', '--codename', '14', '--keystore', key,
    '--storepass', 'android', '--keyalias', 'androiddebugkey'];
  const build = spawnSync(apkc, args, {cwd:project, encoding:'utf8', timeout:180000});
  if (build.error || build.status !== 0) throw new Error(`${app.short} fixture build failed (${build.status ?? 'spawn'}):\n${build.stdout}\n${build.stderr}`);
  const apk = path.join(project, 'build', 'app.apk');
  const verify = spawnSync(apkc, ['verify', apk], {cwd:project, encoding:'utf8', timeout:60000});
  if (verify.error || verify.status !== 0) throw new Error(`${app.short} fixture verification failed (${verify.status ?? 'spawn'}):\n${verify.stdout}\n${verify.stderr}`);
  const bytes = await readFile(apk);
  if (bytes.length < 4096) throw new Error(`${app.short} fixture unexpectedly small: ${bytes.length}`);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const target = path.join(out, app.short + '.apk');
  await writeFile(target, bytes);
  console.log(`SYNTHETIC_APK ${app.package} label="Synthetic APK Share" bytes=${bytes.length} sha256=${digest} verified=APKC`);
}
