# 构建与验证

以下命令从仓库根目录执行。持续集成在 Linux 上完成测试和打包，再在 Windows 上解压 ZIP，运行内置的 WebView2 启动与建议自检。CI 的 APK 仅用临时测试密钥签名。

## 测试

Node.js 22 或更新版本可直接执行规则和对局测试。界面与识牌测试另需 Playwright 和 Chromium。可设置 CHROMIUM 指向已有的 Chrome 或 Chromium。

```bash
node --test tests/*.test.js
npm install --ignore-scripts --no-save --no-package-lock playwright@1.58.2
npx playwright install chromium
node tests/ui.browser.cjs
node tests/scan.browser.cjs
node tests/live.browser.cjs
```

识牌测试使用合成的 JPEG 画面，覆盖红黑点数、多种字号、大小王、重新框选、修正记忆和取消授权。实时模式另测两次复核、遮挡、换牌、框选、授权中断和手动校正。不同游戏和设备需要单独核对。

Android 14 模拟器测试使用 `tests/hand` 单独构建的合成牌桌。通过系统共享提示后，将六张牌切换成三张，检查小窗建议是否在同一次授权中更新，再验证停止共享、移动和缩放。模拟牌桌仅用于测试，不包含在发布包内。

## Android

准备 JDK 17 或 21、Android SDK Platform 35、Build Tools 35.0.0，另需 Bash 和 zip。设置 ANDROID_HOME 指向 SDK 根目录。第一次自行打包时，在仓库外创建并备份自己的签名文件。密钥和密钥库使用相同密码。

```bash
export GV_KEYSTORE=/path/outside/repo/gameviewer.p12
read -r -s -p 'Signing password ' GV_STORE_PASS
export GV_STORE_PASS
# 仅首次创建自有密钥时执行下一条
keytool -genkeypair -storetype PKCS12 -keystore "$GV_KEYSTORE" -alias gameviewer \
  -keyalg RSA -keysize 4096 -validity 10950 -dname 'CN=Gameviewer' -storepass:env GV_STORE_PASS
bash android/build.sh
unset GV_STORE_PASS
```

产物位于 `dist/Gameviewer-Android.apk`。脚本依次执行 AAPT2、javac、D8、zipalign 和 apksigner，并验证签名及对齐。应用包名为 `com.morandi.gameviewer`，最低 API 26，目标 API 35。升级安装需沿用原签名，并提高 AndroidManifest.xml 的 versionCode。不要将签名文件和密码提交到仓库或发布附件。

## Windows x64

在 Linux x64 上准备 Bash、curl、tar、unzip、Python 3，运行以下命令。

```bash
bash windows/build.sh
```

脚本从 Microsoft 和 NuGet 下载固定版本的编译器、运行时、引用程序集与 WebView2 SDK，验证摘要后放入构建缓存。所有 web 资源嵌入程序。输出 `dist/Gameviewer-Windows-x64.zip`，包含程序、配置、SDK 依赖、第三方声明和中文说明。Windows 需提前具备 WebView2 Runtime，程序不会自动安装。发布的 EXE 未做 Authenticode 签名。

在 Windows PowerShell 中进入完整解压目录，执行启动测试。

```powershell
$process = Start-Process -FilePath .\Gameviewer.exe -ArgumentList --smoke-test -Wait -PassThru
$process.ExitCode
```

返回 0 表示 WebView2 已完成初始化、界面就绪且对 3 可用对 4 跟牌。失败时查看同目录的 smoke-error.txt。
