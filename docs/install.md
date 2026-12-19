# Installing EduDesk

EduDesk is free and open source (MIT). Download it from the project's [Releases page](https://github.com/NerdNestLab/EduDesk/releases) and pick the file for your computer:

| Computer | File |
| --- | --- |
| Windows 10 or 11 | `EduDesk_<version>_x64-setup.exe` (recommended) or `EduDesk_<version>_x64_en-US.msi` (for schools that deploy MSI packages) |
| Mac (Apple silicon or Intel), **macOS 13.3 Ventura or later** | `EduDesk_<version>_universal.dmg` |
| Linux | `.deb` (Ubuntu, Debian, Mint), `.rpm` (Fedora, openSUSE) or `.AppImage` (most others) |

## Before you open it: the warnings

EduDesk's installers are **not code-signed yet** (ADR 0017 §2). Your computer will warn you the first time. This is expected; it does not mean something is wrong with the file. If you want to be sure the file is the one that was released, check its SHA-256 (below) first.

**Windows.** SmartScreen says "Windows protected your PC". Choose **More info**, then **Run anyway**. Some school computers do not allow this; ask your IT team, and point them to this page.

**Mac.** Open the `.dmg` and drag EduDesk to Applications. The first time you open it, macOS says it cannot check the app for malicious software. Choose **Done**, then open **System Settings → Privacy & Security**, scroll down and choose **Open Anyway** next to EduDesk. You only do this once.

**Older Macs.** EduDesk needs macOS 13.3 or later: its screens use web features that arrived with Safari 16.4, and EduDesk draws its window with the Mac's own Safari engine. On an older Mac, macOS will refuse to open it and say which version it needs. Macs from about 2017–2018 on can update to it with Software Update (in System Preferences on older macOS).

**Linux.** No warning. For the AppImage, make it executable first (`chmod +x EduDesk_*.AppImage`).

### Checking a download

The release page lists a SHA-256 for each file. To compare:

- Windows (PowerShell): `Get-FileHash .\EduDesk_1.0.0_x64-setup.exe`
- Mac: `shasum -a 256 EduDesk_1.0.0_universal.dmg`
- Linux: `sha256sum EduDesk_1.0.0_amd64.deb`

If the value is different, do not install it.

## Where your work is kept

Everything stays on your computer, in EduDesk's data folder:

| Computer | Folder |
| --- | --- |
| Windows | `%APPDATA%\org.edudesk.desktop` |
| Mac | `~/Library/Application Support/org.edudesk.desktop` |
| Linux | `~/.local/share/org.edudesk.desktop` |

Settings → Storage & backups shows the exact folder (Workspace folder). Backups are made automatically in its `backups` folder. To keep a copy somewhere else (another drive, a school share), use **Settings → Storage & backups → Full backup archive → Save archive…**.

## Updating

EduDesk does not check for updates by itself. To update, download the newer installer and run it: your courses, lessons, students and settings stay where they are. The first time the new version starts, it makes a backup and then updates the database. An older version will not open a workspace that a newer version has updated; it says so and changes nothing.

## Uninstalling

Uninstall EduDesk the usual way for your computer (Windows: Settings → Apps; Mac: move it from Applications to the Bin; Linux: your package manager). **Your data folder is not removed** (the Windows uninstaller offers a "Delete the application data" box, which is unticked unless you tick it), so reinstalling brings everything back. To remove your data too, export an archive first if you want one, then delete the data folder above.
