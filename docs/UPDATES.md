# Updates via GitHub Releases (0.8)

Checking for updates is **disabled by default**. Enabled in “Settings → Network → Check for updates.” While disabled, Kovrelon does not make any requests to GitHub for updates.

## How it works
1. “Settings → Updates → Check” requests a list of repository releases from the `updateRepo` setting (default `tsyeyeywy-jpg/kovrelon-studio`). Channel `beta` also shows pre-releases, `stable` - only regular ones. Drafts are not shown.
2. If the repository is private, you need to log in via GitHub to Kovrelon. The token is used only by the Kovrelon server and does not go into the interface, logs or model.
3. "Download" downloads the file `.exe` or `.zip` from the release to `data\updates\`. Before loading, a backup copy of the database is created.
4. **Integrity check.** The expected SHA-256 is taken from the `digest` file on GitHub or from the `SHA256SUMS.txt` file of the same release. If neither is available, the download is rejected. If the amount does not match, the file is deleted.
5. In the application, the “Run Installer” button asks for confirmation and launches only `.exe` from `data\updates\`. Kovrelon closes, the installer puts a new version on top; the data in `data\` is saved.

## Unsigned installer
The Kovrelon installer is not signed with a developer certificate. Windows SmartScreen will show "Windows has protected your PC": Click "More details" → "Run anyway" only if the file was downloaded from your repository and the SHA-256 sum matches. Kovrelon does not bypass or disable SmartScreen.

## For release
For each release, attach `SHA256SUMS.txt` (format `sha256sum`: `<checksum>  <filename>`). Build 0.8 creates it next to zip, portable and installer.

## Rollback
The previous version can be installed using the installer from the old release. Backup copies of the database are located in `data\backups\`; recovery - “Settings → Backups”.
