// electron-builder afterPack hook: set the app icon and version info on the
// Windows .exe with resedit (pure JavaScript), because signAndEditExecutable is
// off (that path needs rcedit through Wine on Linux). The exe is NOT code-signed.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const { NtExecutable, NtExecutableResource, Resource, Data } = await import('resedit');
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const ico = path.join(ctx.packager.info.projectDir, 'build', 'icon.ico');
  const version = ctx.packager.appInfo.version;
  const nums = version.split(/[.-]/).slice(0, 3).map((n) => Number(n) || 0);
  const pe = NtExecutable.from(fs.readFileSync(exe));
  const res = NtExecutableResource.from(pe);
  const icon = Data.IconFile.from(fs.readFileSync(ico));
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((i) => i.data));
  const [vi] = Resource.VersionInfo.fromEntries(res.entries);
  if (vi) {
    vi.setFileVersion(nums[0], nums[1], nums[2], 0, 1033);
    vi.setProductVersion(nums[0], nums[1], nums[2], 0, 1033);
    vi.setStringValues({ lang: 1033, codepage: 1200 }, {
      FileDescription: 'Nexus AI Studio',
      ProductName: 'Nexus AI Studio',
      CompanyName: 'Nexus AI Studio',
      LegalCopyright: 'MIT License',
      OriginalFilename: 'Nexus AI Studio.exe',
      InternalName: 'Nexus AI Studio',
      FileVersion: version,
      ProductVersion: version,
    });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(pe);
  fs.writeFileSync(exe, Buffer.from(pe.generate()));
  console.log(`  • afterPack: icon and version ${version} set on ${path.basename(exe)} (unsigned)`);
};
