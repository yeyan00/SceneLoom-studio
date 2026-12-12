# Local PotreeConverter build

Run these commands in PowerShell at the repository root. Start with a fresh upstream checkout; apply the patch once. Use a recent Visual Studio C++ toolchain with C++23 support, Windows SDK and CMake.

```powershell
git clone https://github.com/potree/PotreeConverter.git refs/PotreeConverter
git -C refs/PotreeConverter checkout --detach c2cb61843bf2b901e8e257874b1a6dcf67792fb2
git -C refs/PotreeConverter apply --ignore-space-change --whitespace=nowarn ../../docs/potree-converter.patch
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-potree.ps1
```

The Windows executable embeds a UTF-8 active-code-page manifest so command-line
arguments, filesystem paths and LASzip agree on Chinese filenames. Rebuild and
deploy `laszip.dll` together with `PotreeConverter.exe`; do not mix old and new binaries.

Source curation scans every point to calculate actual bounds instead of trusting
LAS header bounds. Bounds include one source scale step of padding to accommodate
coordinate rescaling. This adds one sequential read of each input and never edits
the source LAS/LAZ. Open failures and point read failures are checked during scanning.
The existing out-of-bounds guard remains enabled.

The script builds the static MSVC runtime into the converter and its LASzip DLL and stages both files and the upstream notices in `tools/PotreeConverter_2.1.5_x64_windows/`. The logging macros retain only source filenames. Run `npm.cmd run build:engine` and `npm.cmd run test:converter` to verify a generated LAS file with a Unicode path.
