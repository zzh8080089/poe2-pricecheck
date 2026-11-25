// 雷达版：在 Mac 上打 Windows 包时，electron-builder 要用 wine 跑 rcedit 才能写 exe 的图标和版本信息，
// 没有 wine 就打不出包。这里改用 electron-builder 自带的 resedit（纯 JS）来写，不需要 wine。
// 配合 electron-builder.yml 里的 win.signAndEditExecutable: false（跳过 rcedit）使用。
const fs = require("fs");
const path = require("path");

function loadResedit() {
  // resedit 是 electron-builder（app-builder-lib）自己的依赖，跟着它装进来
  const base = path.dirname(require.resolve("app-builder-lib/package.json"));
  return require(require.resolve("resedit", { paths: [base] }));
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const ResEdit = loadResedit();
  const packager = context.packager;
  const appInfo = packager.appInfo;
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`);

  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath));
  const res = ResEdit.NtExecutableResource.from(exe);

  // 图标：换掉 exe 里原来的 Electron 图标
  const iconPath = await packager.getIconPath();
  if (iconPath) {
    const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(iconPath));
    const icons = iconFile.icons.map((item) => item.data);
    for (const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
      ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons);
    }
  }

  // 版本信息：任务管理器、文件属性里显示的名字和版本
  const versionInfos = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (versionInfos.length !== 1) throw new Error(`exe 里的版本信息不是一份：${exePath}`);
  const vi = versionInfos[0];
  const [a, b, c, d] = appInfo.getVersionInWeirdWindowsForm().split(".").map((n) => parseInt(n, 10) || 0);
  for (const lang of vi.getAllLanguagesForStringValues()) {
    vi.setFileVersion(a, b, c, d, lang.lang);
    vi.setProductVersion(a, b, c, d, lang.lang);
    vi.setStringValues(lang, {
      FileDescription: appInfo.productName,
      ProductName: appInfo.productName,
      InternalName: appInfo.productName,
      OriginalFilename: `${appInfo.productFilename}.exe`,
      CompanyName: appInfo.companyName || "",
      LegalCopyright: appInfo.copyright,
      FileVersion: appInfo.version,
      ProductVersion: appInfo.version,
    });
  }
  vi.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • 雷达版：已写入图标和版本信息  file=${path.basename(exePath)}`);
};
