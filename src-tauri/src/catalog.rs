use crate::model::Verdict;
use crate::paths;

#[derive(Clone)]
pub struct RootSpec {
    pub id: String,
    pub title: String,
    pub path: String,
    pub verdict: Verdict,
    pub group: String,
    pub summary: String,
    pub detail: String,
    pub expand: bool,
    pub trashable: bool,
    pub lift_from_parent: bool,
    pub timeout_ms: u64,
    pub child_trash: Option<fn(&str) -> bool>,
}

fn spec(
    id: &str,
    title: &str,
    path: String,
    verdict: Verdict,
    group: &str,
    summary: &str,
    detail: &str,
    expand: bool,
    timeout_ms: u64,
    trashable: Option<bool>,
) -> RootSpec {
    let trashable = trashable.unwrap_or(verdict == Verdict::Clear || verdict == Verdict::Optional);
    RootSpec {
        id: id.to_string(),
        title: title.to_string(),
        path,
        verdict,
        group: group.to_string(),
        summary: summary.to_string(),
        detail: detail.to_string(),
        expand,
        trashable,
        lift_from_parent: false,
        timeout_ms,
        child_trash: None,
    }
}

fn xcode_spec(dir: &str, name: &str) -> RootSpec {
    let lower = name.to_lowercase();
    let full = paths::join(&[dir, name]);
    let mut built = if lower == "deriveddata" || lower.contains("cache") || lower == "index" || lower.contains("compilation") {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Clear,
            "Developer",
            "Build files Xcode recreates. Nothing you wrote lives here.",
            "Indexes, logs, and compiled products. Your source stays in the project. The next build takes longer. Moving this to the Trash is the usual fix when a build goes wrong.",
            true,
            75_000,
            Some(true),
        )
    } else if lower.contains("log") {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Clear,
            "Developer",
            "Xcode or device logs. Useful only while you are debugging.",
            "Logs are not your source and not a device backup. Apps and Xcode write them again.",
            true,
            75_000,
            Some(true),
        )
    } else if lower == "archives" {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Optional,
            "Developer",
            "Old builds kept for App Store uploads. Keep the latest if you still ship that app.",
            "Each archive is one exported build. The source project is elsewhere. You can archive again from the project. You cannot re-upload a build you throw away.",
            true,
            75_000,
            Some(true),
        )
    } else if lower.contains("devicesupport") {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Optional,
            "Developer",
            "Debug symbols for devices you have plugged in. Xcode downloads them again next time.",
            "Folders are named by OS version. They are large and replaceable. They are not a backup of the device.",
            true,
            75_000,
            Some(true),
        )
    } else if lower == "products" {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Optional,
            "Developer",
            "Build products Xcode stored beside DerivedData.",
            "These are compiled outputs. Your source is in the project. The next build can recreate them.",
            true,
            75_000,
            Some(true),
        )
    } else if lower == "userdata" {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Keep,
            "Developer",
            "Xcode window and account state.",
            "Themes, accounts, and IDE state. The Mac does not need this to start. Spaera will not move it.",
            false,
            75_000,
            Some(false),
        )
    } else {
        spec(
            &format!("xcode:{name}"),
            name,
            full,
            Verdict::Optional,
            "Developer",
            "Part of Xcode’s support files. Spaera does not treat it as safe to clear.",
            "It is not required to boot the Mac. Leave it unless you know you can replace it.",
            false,
            75_000,
            Some(false),
        )
    };
    built.lift_from_parent = false;
    let _ = &mut built;
    built
}

pub fn static_roots(home: &str) -> Vec<RootSpec> {
    let h = |parts: &[&str]| {
        let mut all = vec![home];
        all.extend_from_slice(parts);
        paths::join(&all)
    };
    let mut cargo = spec(
        "cargo",
        "Rust toolchain",
        h(&[".cargo"]),
        Verdict::Optional,
        "Developer",
        "The cargo command and downloaded crates.",
        "Spaera will not remove the toolchain. The registry and git checkouts inside can go to the Trash. The next build downloads those crates again.",
        true,
        60_000,
        Some(false),
    );
    cargo.child_trash = Some(|name| name == "registry" || name == "git");

    vec![
        spec("keychains", "Passwords and certificates", h(&["Library/Keychains"]), Verdict::Mandatory, "Account", "Saved passwords and certificates. Your account needs these to sign in.", "Keychain holds credentials for this Mac. Spaera will not move it.", false, 20_000, None),
        spec("preferences", "Settings", h(&["Library/Preferences"]), Verdict::Mandatory, "Account", "Settings apps remember: accounts, windows, and switches.", "Small files. Removing them makes apps forget how you set them up. Spaera will not move them.", false, 30_000, None),
        spec("documents", "Documents", h(&["Documents"]), Verdict::Keep, "Your files", "Your documents. The Mac runs without them. Spaera will not move them.", "Work, exports, and files you saved. They are not mandatory for macOS, and they are not optional clutter.", true, 90_000, None),
        spec("desktop", "Desktop", h(&["Desktop"]), Verdict::Keep, "Your files", "Files sitting on the Desktop. Spaera will not move them.", "Often installers and half-finished work. Look in Large files if one of them is huge. Spaera will not clear the Desktop for you.", true, 60_000, None),
        spec("pictures", "Pictures", h(&["Pictures"]), Verdict::Keep, "Your files", "Photos and images. The Mac starts without them. Spaera will not move them.", "Includes the Photos library when it lives here. That library is your pictures, not a cache.", true, 120_000, None),
        spec("movies", "Movies", h(&["Movies"]), Verdict::Keep, "Your files", "Video on this Mac. Spaera will not move it.", "Personal videos and files apps stored here. The system does not need them.", true, 120_000, None),
        spec("music", "Music", h(&["Music"]), Verdict::Keep, "Your files", "Music and the Apple Music library. Spaera will not move them.", "The Media library can be large. It is your library, not a cache.", true, 120_000, None),
        spec("mail", "Mail", h(&["Library/Mail"]), Verdict::Keep, "Messages and mail", "Mail stored on this Mac. The system runs without it. Spaera will not move it.", "Losing this folder loses mail that is not also on the server. Spaera leaves it alone.", false, 120_000, None),
        spec("messages", "Messages", h(&["Library/Messages"]), Verdict::Keep, "Messages and mail", "iMessage history and attachments on this Mac.", "The Mac does not need Messages to start. Deleting this deletes local conversations. Spaera will not move it.", false, 90_000, None),
        spec("icloud", "iCloud Drive", h(&["Library/Mobile Documents"]), Verdict::Keep, "Cloud", "iCloud Drive files cached on this Mac.", "Some of this may also live in iCloud. Spaera will not evict or delete it. Sizes can include files that are not fully downloaded.", false, 90_000, None),
        spec("app-support", "App data", h(&["Library/Application Support"]), Verdict::Keep, "App data", "Documents and accounts apps stored for you. Spaera will not remove this folder.", "Open an app, such as Cursor, to see each folder inside it. Caches can go to the Trash. Other folders are optional: moving one can make that app forget something, and the app stays installed.", true, 120_000, None),
        spec("applications", "Applications", "/Applications".to_string(), Verdict::Keep, "Applications", "Apps installed for everyone on this Mac. The system starts without the ones you added.", "Spaera will not uninstall an app. If you do not use one, move that app to the Trash from Finder.", true, 120_000, None),
        spec("user-apps", "Your Applications", h(&["Applications"]), Verdict::Keep, "Applications", "Apps installed only for your account.", "The Mac starts without these. Spaera will not uninstall them.", true, 60_000, None),
        spec("caches", "Caches", h(&["Library/Caches"]), Verdict::Clear, "Caches", "App caches. They come back when the app needs them.", "Browsers, package managers, and media apps keep temporary copies here. Your documents are not in this folder. Moving it to the Trash is reversible.", true, 90_000, None),
        spec("logs", "Logs", h(&["Library/Logs"]), Verdict::Clear, "Logs", "Diagnostic logs. Keep them only if something is crashing.", "Apps write these again. They are not your documents. Move them to the Trash when you are not chasing a bug.", true, 45_000, None),
        spec("trash", "Trash", h(&[".Trash"]), Verdict::Clear, "Trash", "Already deleted, and still taking space until you empty the Trash.", "Empty Trash on the left permanently deletes everything in the Trash. There is no way back. Spaera asks before it does that.", true, 45_000, Some(false)),
        spec("npm", "npm cache", h(&[".npm"]), Verdict::Clear, "Developer", "Packages npm already downloaded. Your projects stay.", "The next install fetches what it needs. Clearing this does not remove node_modules inside a project.", true, 60_000, None),
        spec("downloads", "Downloads", h(&["Downloads"]), Verdict::Optional, "Downloads", "Files you saved and may not have filed anywhere else.", "Installers are usually safe once the app is installed. Other files may be the only copy. Open a row before you move it.", true, 60_000, None),
        spec("ios-backups", "iPhone and iPad backups", h(&["Library/Application Support/MobileSync/Backup"]), Verdict::Optional, "Backups", "Local device backups. Keep the one you would restore from.", "If iCloud is not holding this device, the Trash becomes the only copy until you put it back. These are not required to boot the Mac.", false, 90_000, None),
        spec("simulators", "iOS Simulators", h(&["Library/Developer/CoreSimulator"]), Verdict::Optional, "Developer", "Simulator devices. Xcode can create them again.", "Anything you saved only inside a simulator goes with it. Your app’s source code is not in here.", true, 90_000, None),
        spec("docker", "Docker", h(&["Library/Containers/com.docker.docker"]), Verdict::Optional, "Developer", "Docker’s virtual disk. Local images and containers live here.", "Moving this to the Trash deletes local images and containers. It does not uninstall Docker. Docker recreates an empty disk, not your containers.", false, 60_000, None),
        spec("colima", "Colima", h(&[".colima"]), Verdict::Optional, "Developer", "Colima’s Linux virtual machine.", "Moving this deletes that local VM. Colima can create a new one. It will not restore containers you do not have elsewhere.", false, 45_000, None),
        spec("pnpm", "pnpm store", h(&["Library/pnpm"]), Verdict::Optional, "Developer", "pnpm’s shared package store. Projects re-link from it.", "Removing it means the next install downloads packages again. Your project folders stay.", false, 60_000, None),
        spec("pnpm-local", "pnpm store", h(&[".local/share/pnpm"]), Verdict::Optional, "Developer", "Another pnpm store. Projects re-link from it.", "Removing it means the next install downloads packages again. Your project folders stay.", false, 45_000, None),
        cargo,
        spec("go", "Go module cache", h(&["go/pkg"]), Verdict::Optional, "Developer", "Modules Go already downloaded.", "The next build downloads modules again. Your Go projects stay. This is not the Go application itself if you installed Go elsewhere.", false, 60_000, None),
        spec("android", "Android SDK", h(&["Library/Android"]), Verdict::Optional, "Developer", "Android SDK and emulator images.", "Spaera will not remove the toolchain. Large system images show under Large files, and those can be downloaded again from Android Studio.", false, 90_000, Some(false)),
        spec("homebrew", "Homebrew", "/opt/homebrew".to_string(), Verdict::Optional, "Developer", "The Homebrew prefix and the tools you installed with it.", "Spaera shows the size and will not remove it. Use brew cleanup for stale downloads. Those usually live in Caches.", false, 90_000, Some(false)),
        spec("homebrew-intel", "Homebrew Cellar", "/usr/local/Cellar".to_string(), Verdict::Optional, "Developer", "Tools installed with Homebrew under /usr/local.", "Spaera shows the size and will not remove them. Uninstall formulae with brew if you want the space back.", false, 90_000, Some(false)),
        // Downloaded AI models. Each can be downloaded again, but they are large and slow to fetch.
        spec("huggingface", "Hugging Face models", h(&[".cache/huggingface/hub"]), Verdict::Optional, "AI models", "Models and datasets downloaded from Hugging Face.", "Each folder inside is one model. Scripts and apps download a model again the next time they ask for it. Your sign-in token lives beside this folder and stays.", true, 60_000, Some(true)),
        spec("ollama", "Ollama models", h(&[".ollama/models"]), Verdict::Optional, "AI models", "Every model Ollama has pulled.", "Ollama stores models as shared pieces, so this moves all of them together. Use ollama rm to remove one model. ollama pull downloads a model again.", false, 60_000, None),
        spec("lmstudio", "LM Studio models", h(&[".lmstudio/models"]), Verdict::Optional, "AI models", "Models downloaded in LM Studio.", "Each folder inside holds one publisher's models. LM Studio downloads a model again from its Discover tab.", true, 60_000, Some(true)),
        spec("lmstudio-old", "LM Studio models", h(&[".cache/lm-studio/models"]), Verdict::Optional, "AI models", "Models from an older LM Studio.", "LM Studio used this folder before it moved to ~/.lmstudio. It downloads a model again from its Discover tab.", true, 60_000, Some(true)),
        spec("torch", "PyTorch cache", h(&[".cache/torch"]), Verdict::Optional, "AI models", "Weights and models PyTorch downloaded.", "torch.hub and libraries built on it download these again when a script asks.", true, 45_000, Some(true)),
        // Package caches outside ~/Library/Caches.
        spec("gradle", "Gradle caches", h(&[".gradle/caches"]), Verdict::Clear, "Developer", "Dependencies and build pieces Gradle downloaded.", "Projects stay. The next build downloads what it needs again.", false, 60_000, None),
        spec("gradle-wrapper", "Gradle versions", h(&[".gradle/wrapper/dists"]), Verdict::Optional, "Developer", "Each Gradle version a project's wrapper downloaded.", "A project's gradlew downloads its version again on the next build.", true, 45_000, Some(true)),
        spec("maven", "Maven repository", h(&[".m2/repository"]), Verdict::Optional, "Developer", "Libraries Maven downloaded.", "The next build downloads them again. Anything you installed locally with mvn install goes too.", false, 60_000, None),
        spec("bun", "Bun cache", h(&[".bun/install/cache"]), Verdict::Clear, "Developer", "Packages Bun already downloaded.", "Projects and their node_modules stay. The next install downloads what it needs.", false, 45_000, None),
        spec("deno", "Deno cache", h(&["Library/Caches/deno"]), Verdict::Clear, "Developer", "Modules and npm packages Deno downloaded.", "Deno downloads them again when a script needs them.", false, 45_000, None),
        spec("composer", "Composer cache", h(&[".composer/cache"]), Verdict::Clear, "Developer", "PHP packages Composer downloaded.", "Projects and their vendor folders stay. The next install downloads what it needs.", false, 45_000, None),
        spec("composer-mac", "Composer cache", h(&["Library/Caches/composer"]), Verdict::Clear, "Developer", "PHP packages Composer downloaded.", "Projects and their vendor folders stay. The next install downloads what it needs.", false, 45_000, None),
        spec("pub", "Dart and Flutter packages", h(&[".pub-cache/hosted"]), Verdict::Optional, "Developer", "Packages dart pub and flutter pub downloaded.", "The next pub get downloads them again. Global tools you activated live beside this folder and stay.", false, 60_000, None),
        spec("cocoapods", "CocoaPods cache", h(&["Library/Caches/CocoaPods"]), Verdict::Clear, "Developer", "Pods CocoaPods already downloaded.", "Projects and their Pods folders stay. The next pod install downloads what it needs.", false, 45_000, None),
        spec("cocoapods-repos", "CocoaPods spec repos", h(&[".cocoapods/repos"]), Verdict::Optional, "Developer", "Local copies of CocoaPods spec repositories.", "Current CocoaPods reads specs from its CDN. pod repo add or pod setup brings a repository back if a project needs one.", true, 45_000, Some(true)),
        spec("uv", "uv cache", h(&[".cache/uv"]), Verdict::Clear, "Developer", "Python packages and builds uv downloaded.", "Virtual environments link to this cache. The next uv sync downloads what they need again.", false, 45_000, None),
        spec("yarn-berry", "Yarn cache", h(&[".yarn/berry/cache"]), Verdict::Clear, "Developer", "Packages newer Yarn versions downloaded.", "Projects stay. The next install downloads what it needs.", false, 45_000, None),
        // Build caches.
        spec("bazelisk", "Bazel downloads", h(&["Library/Caches/bazelisk"]), Verdict::Clear, "Developer", "Bazel versions bazelisk downloaded.", "bazelisk downloads the version a project asks for again.", false, 30_000, None),
        spec("bazel", "Bazel cache", h(&[".cache/bazel"]), Verdict::Optional, "Developer", "Bazel output and external repositories.", "Stop Bazel with bazel shutdown first. The next build fetches and builds everything again, which can take a long time.", false, 60_000, None),
        spec("ccache", "ccache", h(&["Library/Caches/ccache"]), Verdict::Clear, "Developer", "Compiled C and C++ objects ccache kept.", "Builds are slower until the cache fills again.", false, 45_000, None),
        spec("ccache-home", "ccache", h(&[".ccache"]), Verdict::Clear, "Developer", "Compiled C and C++ objects ccache kept.", "Builds are slower until the cache fills again.", false, 45_000, None),
        spec("sccache", "sccache", h(&["Library/Caches/Mozilla.sccache"]), Verdict::Clear, "Developer", "Compiled objects sccache kept for Rust and C builds.", "Builds are slower until the cache fills again.", false, 45_000, None),
        spec("jetbrains", "JetBrains caches", h(&["Library/Caches/JetBrains"]), Verdict::Clear, "Developer", "Indexes and caches for IntelliJ, PyCharm, WebStorm and other JetBrains IDEs.", "Each folder inside is one IDE version. Projects and settings stay. The IDE indexes again when it opens a project.", true, 60_000, Some(true)),
        spec("vscode-cached", "VS Code cache", h(&["Library/Application Support/Code/CachedData"]), Verdict::Clear, "Developer", "Compiled code VS Code keeps for each version it ran.", "Settings, extensions and workspaces stay. VS Code makes this again on its next start.", false, 30_000, None),
        spec("vscode-vsix", "VS Code extension downloads", h(&["Library/Application Support/Code/CachedExtensionVSIXs"]), Verdict::Clear, "Developer", "Extension packages VS Code downloaded to install.", "Installed extensions stay.", false, 30_000, None),
        spec("cursor-cached", "Cursor cache", h(&["Library/Application Support/Cursor/CachedData"]), Verdict::Clear, "Developer", "Compiled code Cursor keeps for each version it ran.", "Settings, extensions and workspaces stay. Cursor makes this again on its next start.", false, 30_000, None),
        // Browsers that test tools download.
        spec("playwright", "Playwright browsers", h(&["Library/Caches/ms-playwright"]), Verdict::Optional, "Developer", "Chromium, Firefox and WebKit builds Playwright downloaded for tests.", "Each folder inside is one browser build. npx playwright install downloads what your tests need again.", true, 45_000, Some(true)),
        spec("cypress", "Cypress", h(&["Library/Caches/Cypress"]), Verdict::Optional, "Developer", "Each Cypress version your projects installed.", "npx cypress install downloads the version a project needs again.", true, 45_000, Some(true)),
        spec("puppeteer", "Puppeteer browsers", h(&[".cache/puppeteer"]), Verdict::Optional, "Developer", "Chrome builds Puppeteer downloaded.", "Puppeteer downloads its browser again on the next install.", true, 45_000, Some(true)),
    ]
}

pub fn discover_roots(home: &str) -> Vec<RootSpec> {
    let mut specs = static_roots(home);
    let xcode_dir = paths::join(&[home, "Library/Developer/Xcode"]);
    if let Ok(entries) = std::fs::read_dir(&xcode_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name.is_empty() {
                continue;
            }
            specs.push(xcode_spec(&xcode_dir, &name));
        }
    }
    specs
        .into_iter()
        .filter(|spec| match std::fs::metadata(&spec.path) {
            Ok(_) => true,
            Err(error) => error.kind() != std::io::ErrorKind::NotFound,
        })
        .collect()
}

pub fn is_heavy(spec: &RootSpec) -> bool {
    const HEAVY: &[&str] = &[
        "pictures",
        "movies",
        "music",
        "mail",
        "messages",
        "icloud",
        "documents",
        "app-support",
        "applications",
        "caches",
        "simulators",
        "homebrew",
        "homebrew-intel",
        "docker",
        "android",
        "ios-backups",
    ];
    HEAVY.contains(&spec.id.as_str()) || spec.id.starts_with("xcode:")
}
