fn known_cache(name: &str) -> Option<&'static str> {
    Some(match name {
        "Google" => "Chrome and other Google caches. They come back as you browse. Bookmarks are not in here.",
        "Homebrew" => "Old Homebrew downloads. The next install fetches what it needs. Installed tools stay.",
        "pip" => "Python package downloads. pip fetches them again when a project asks.",
        "Yarn" => "Yarn’s package cache. Your projects keep their own files.",
        "com.apple.Safari" => "Safari’s cache. History and bookmarks live elsewhere.",
        "com.apple.Music" => "Apple Music’s cache. Your library is in the Music folder.",
        "com.spotify.client" => "Spotify’s cache. Playlists stay. Songs may stream again.",
        "com.tinyspeck.slackmacgap" => "Slack’s cache. Your messages stay.",
        "Cursor" => "Cursor’s cache. Projects and settings stay.",
        "typescript" => "TypeScript’s cache. The next compile rebuilds it.",
        "node-gyp" => "Native-module build cache. The next rebuild recreates it.",
        "com.apple.dt.Xcode" => "Xcode’s cache. The next build recreates it.",
        _ => return None,
    })
}

fn download_copy(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.ends_with(".dmg") || lower.ends_with(".pkg") || lower.ends_with(".iso") {
        "An installer. If the app is already installed, this is usually safe to clear."
    } else if lower.ends_with(".zip") || lower.ends_with(".gz") || lower.ends_with(".tar") || lower.ends_with(".tgz") {
        "An archive. Keep it if you have not unpacked it somewhere you still use."
    } else {
        "A download. Keep it if you have not filed it somewhere else."
    }
}

pub fn describe_child(spec_id: &str, name: &str) -> String {
    if name.ends_with(".photoslibrary") {
        return "Your photo library. The Mac starts without it, and Spaera will not move it.".to_string();
    }
    if spec_id == "caches" {
        if let Some(known) = known_cache(name) {
            return known.to_string();
        }
        if let Some(rest) = name.strip_prefix("com.apple.") {
            return format!("Apple cache for {rest}. The app rebuilds it.");
        }
        return "An app cache. The app rebuilds it if it still needs it. Documents are not stored here.".to_string();
    }
    if spec_id == "logs" {
        if name == "DiagnosticReports" {
            return "Crash reports. Useful only while you are chasing a bug.".to_string();
        }
        return "Log files. Safe to clear unless you are diagnosing a problem right now.".to_string();
    }
    if spec_id == "downloads" {
        return download_copy(name).to_string();
    }
    if spec_id == "trash" {
        return "Already in the Trash. Empty Trash on the left when you are sure. That step is permanent.".to_string();
    }
    if spec_id == "applications" || spec_id == "user-apps" {
        return "An installed app. Spaera will not uninstall it. Move it to the Trash from Finder if you no longer use it.".to_string();
    }
    if spec_id == "app-support" {
        return format!("Files {name} stored. Open it to see each folder, then decide what can go.");
    }
    if spec_id == "pictures" {
        return "Something in Pictures. Spaera will not move your photos.".to_string();
    }
    if spec_id == "documents" || spec_id == "desktop" || spec_id == "movies" || spec_id == "music" {
        return "Your files. The Mac does not need them, and Spaera will not move them.".to_string();
    }
    if spec_id == "cargo" {
        if name == "registry" || name == "git" {
            return "Downloaded Rust crates. The next build fetches them again. The cargo command stays.".to_string();
        }
        return "Part of the Rust toolchain. Spaera leaves it in place.".to_string();
    }
    if let Some(_rest) = spec_id.strip_prefix("xcode:") {
        let lower = name.to_lowercase();
        if lower.contains("devicesupport") {
            return "Symbols for one device. Xcode downloads them again when you connect it.".to_string();
        }
        if name.ends_with(".xcarchive") {
            return "One archived build. Keep it if you still need to upload that version.".to_string();
        }
        return "A folder inside this Xcode support directory.".to_string();
    }
    if spec_id == "simulators" {
        return "One simulator device. You can add it again from Xcode. Data saved only inside it goes too.".to_string();
    }
    match spec_id {
        "huggingface" => {
            return match name.strip_prefix("models--").or_else(|| name.strip_prefix("datasets--")) {
                Some(rest) => format!("Downloaded from Hugging Face as {}. It downloads again when a script asks.", rest.replace("--", "/")),
                None => "Part of the Hugging Face download cache.".to_string(),
            };
        }
        "lmstudio" | "lmstudio-old" => return "Models from one publisher. LM Studio downloads them again from Discover.".to_string(),
        "torch" => return "Weights PyTorch downloaded. They download again when a script asks.".to_string(),
        "gradle-wrapper" => return "One Gradle version. A project's wrapper downloads it again when it needs it.".to_string(),
        "jetbrains" => return "Caches for one JetBrains IDE version. It indexes again on the next open.".to_string(),
        "playwright" => return "One browser build for Playwright tests. npx playwright install fetches it again.".to_string(),
        "cypress" => return "One Cypress version. npx cypress install fetches it again.".to_string(),
        "puppeteer" => return "A browser Puppeteer downloaded. The next install fetches it again.".to_string(),
        "cocoapods-repos" => return "One spec repository. CocoaPods can add it again.".to_string(),
        _ => {}
    }
    "A folder inside this one.".to_string()
}

/// What a folder is, judged by the names directly inside it. Project markers win over a folder that is mostly one kind of file.
pub fn folder_kind(names: &[String]) -> Option<String> {
    let has = |marker: &str| names.iter().any(|name| name == marker);
    let ends = |suffix: &str| names.iter().any(|name| name.ends_with(suffix));
    let project = if ends(".xcodeproj") || ends(".xcworkspace") {
        Some("Xcode project")
    } else if has("Package.swift") {
        Some("Swift package")
    } else if has("pubspec.yaml") {
        Some("Flutter project")
    } else if has("Cargo.toml") {
        Some("Rust project")
    } else if has("go.mod") {
        Some("Go project")
    } else if has("package.json") {
        Some("JavaScript project")
    } else if has("pyproject.toml") || has("requirements.txt") || has("setup.py") || has("Pipfile") {
        Some("Python project")
    } else if has("Gemfile") {
        Some("Ruby project")
    } else if has("pom.xml") || has("build.gradle") || has("build.gradle.kts") {
        Some("Java project")
    } else if has("composer.json") {
        Some("PHP project")
    } else if has("CMakeLists.txt") {
        Some("C or C++ project")
    } else if has(".git") {
        Some("Git repository")
    } else {
        None
    };
    if let Some(project) = project {
        return Some(project.to_string());
    }
    mostly(names).map(str::to_string)
}

/// What a file is, from its extension.
pub fn file_kind(name: &str) -> Option<String> {
    if let Some(category) = category(name) {
        return Some(category.single.to_string());
    }
    let (stem, extension) = name.rsplit_once('.')?;
    if stem.is_empty() || extension.is_empty() || extension.len() > 8 || !extension.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    Some(format!("{} file", extension.to_uppercase()))
}

struct Category {
    single: &'static str,
    many: &'static str,
    extensions: &'static [&'static str],
}

const CATEGORIES: &[Category] = &[
    Category { single: "Video", many: "Videos", extensions: &["mov", "mp4", "m4v", "mkv", "avi", "webm"] },
    Category { single: "Image", many: "Images", extensions: &["jpg", "jpeg", "png", "heic", "gif", "tiff", "tif", "webp", "raw", "cr2", "nef", "dng", "psd"] },
    Category { single: "Audio", many: "Audio files", extensions: &["mp3", "m4a", "wav", "aiff", "aif", "flac", "aac"] },
    Category { single: "Disk image", many: "Disk images", extensions: &["dmg", "iso", "img"] },
    Category { single: "Installer", many: "Installers", extensions: &["pkg", "mpkg"] },
    Category { single: "Archive", many: "Archives", extensions: &["zip", "gz", "tgz", "tar", "rar", "7z", "xz", "bz2"] },
    Category { single: "PDF", many: "PDFs", extensions: &["pdf"] },
    Category {
        single: "Document",
        many: "Documents",
        extensions: &["doc", "docx", "pages", "txt", "md", "rtf", "key", "ppt", "pptx", "xls", "xlsx", "numbers", "csv"],
    },
];

fn category(name: &str) -> Option<&'static Category> {
    let (_, extension) = name.rsplit_once('.')?;
    let extension = extension.to_lowercase();
    CATEGORIES.iter().find(|category| category.extensions.contains(&extension.as_str()))
}

// A folder where at least two thirds of five or more items share one kind of file.
fn mostly(names: &[String]) -> Option<&'static str> {
    let shown: Vec<&String> = names.iter().filter(|name| !name.starts_with('.')).collect();
    if shown.len() < 5 {
        return None;
    }
    CATEGORIES
        .iter()
        .map(|wanted| (wanted, shown.iter().filter(|name| category(name).is_some_and(|found| std::ptr::eq(found, wanted))).count()))
        .filter(|(_, count)| *count * 3 >= shown.len() * 2)
        .max_by_key(|(_, count)| *count)
        .map(|(category, _)| category.many)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| (*name).to_string()).collect()
    }

    #[test]
    fn recognises_projects_by_their_markers() {
        assert_eq!(folder_kind(&names(&[".git", "package.json", "node_modules", "src"])).as_deref(), Some("JavaScript project"));
        assert_eq!(folder_kind(&names(&["Cargo.toml", "src", "target"])).as_deref(), Some("Rust project"));
        assert_eq!(folder_kind(&names(&["Stow.xcodeproj", "Sources"])).as_deref(), Some("Xcode project"));
        assert_eq!(folder_kind(&names(&[".git", "notes"])).as_deref(), Some("Git repository"));
        assert_eq!(folder_kind(&names(&["notes", "drafts"])), None);
    }

    #[test]
    fn names_a_folder_that_is_mostly_one_kind_of_file() {
        assert_eq!(folder_kind(&names(&["a.mov", "b.MP4", "c.mov", "d.mov", "notes.txt", ".DS_Store"])).as_deref(), Some("Videos"));
        assert_eq!(folder_kind(&names(&["a.mov", "b.jpg", "c.pdf", "d.zip", "e.txt"])), None);
        assert_eq!(folder_kind(&names(&["a.mov", "b.mov"])), None);
    }

    #[test]
    fn names_files_by_extension() {
        assert_eq!(file_kind("trip.MOV").as_deref(), Some("Video"));
        assert_eq!(file_kind("Figma.dmg").as_deref(), Some("Disk image"));
        assert_eq!(file_kind("model.safetensors"), None);
        assert_eq!(file_kind("data.sqlite").as_deref(), Some("SQLITE file"));
        assert_eq!(file_kind(".zshrc"), None);
        assert_eq!(file_kind("README"), None);
    }
}
