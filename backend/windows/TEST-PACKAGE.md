# PrivacyGuard test package for Windows 11

Use Windows 11 x64 with Ubuntu 24.04 on WSL2. The ZIP includes the React workspace, Linux binaries, and two registered synthetic PDF examples. You can run it without installing Node.js or Rust. A fresh Windows installation still needs to be verified.

## 1. Install Ubuntu 24.04 on WSL2

In PowerShell as administrator, run:

```powershell
wsl --install -d Ubuntu-24.04
```

Restart if prompted. Open **Ubuntu 24.04** and create your Linux username and password when prompted. In PowerShell, run `wsl -l -v` and check that `Ubuntu-24.04` shows version `2`. [Microsoft WSL installation guide](https://learn.microsoft.com/en-us/windows/wsl/install)

## 2. Download and verify the package

Sign into GitHub and download `privacyguard-windows-wsl2-test.zip` and `SHA256SUMS` from the private [PrivacyGuard test release](https://github.com/Gerafftes/PrivacyGuard/releases). In Ubuntu, run `cd ~` and `explorer.exe .`. Copy both downloads to the Ubuntu home folder that opens in File Explorer. [Microsoft file system guide](https://learn.microsoft.com/en-us/windows/wsl/filesystems)

In Ubuntu, install the required packages, then verify and extract the ZIP:

```bash
sudo apt update
sudo apt install unzip curl libgomp1
sha256sum -c SHA256SUMS && unzip privacyguard-windows-wsl2-test.zip
```

## 3. Start PrivacyGuard

```bash
cd ~/privacyguard-windows-wsl2-test
bash start-test.sh
```

Leave that Ubuntu terminal open. Open the exact printed URL, `http://127.0.0.1:18765`, in your Windows browser. In a second Ubuntu terminal, run `cat` with the path printed after `Zugangscode-Datei`, then enter the displayed code in the browser. Select **EN** for English. For this test, continue without saving the vault and close the introduction. [Microsoft WSL networking guide](https://learn.microsoft.com/en-us/windows/wsl/networking)

Press `Ctrl+C` in the startup terminal to stop the app. The package includes the WSL MCP adapter and prints the daemon’s allocated MCP port. Native Windows MCP integration requires a separate adapter.

## 4. Try a built-in PDF job

Open **PDF & AcroForm**. Under **Documents**, choose **Start job** next to **Mietvertrag · D2-36**. Use **Refresh** if the job is still running. When it shows **Completed**, select **Download verified PDF** and open the downloaded file to inspect the redactions.

## 5. Optional local model for new PDFs

Stop the app with `Ctrl+C`. From the package directory, run the following commands. The first downloads and verifies the pinned S1 model and runtime, about 1.3 GB in total.

```bash
bash setup-model.sh
bash start-test.sh --s1
```

Sign in with the new access code. Under **PDF & AcroForm**, choose **Redact Text PDF** or **Fill AcroForm PDF**. Use `text-pdf.pdf` or `acroform.pdf` from the package’s `apps/pdf-app/fixtures/model/` folder. You can open that folder in Windows File Explorer by running `explorer.exe .` from it in Ubuntu. Select **Inspect file**, then **Register for local inference**. Under **Documents**, start the job and review any proposed changes before downloading the verified result. This mode starts with the bundled synthetic vault.
