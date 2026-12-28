use crate::model::Verdict;

#[derive(Debug, Clone)]
pub struct ClassifiedFile {
    pub verdict: Verdict,
    pub trashable: bool,
    pub summary: String,
    pub detail: String,
}

fn labelled(verdict: Verdict, trashable: bool, summary: &str, detail: &str) -> ClassifiedFile {
    ClassifiedFile { verdict, trashable, summary: summary.to_string(), detail: detail.to_string() }
}

pub struct ParentClass {
    pub verdict: Verdict,
    pub trashable: bool,
    pub chosen: bool,
}

pub fn classify_large_file(file_path: &str) -> ClassifiedFile {
    let base = crate::paths::basename(file_path);
    let lower = file_path.to_lowercase();

    if lower.contains("/library/keychains/") || lower.contains("/library/preferences/") {
        return labelled(Verdict::Mandatory, false, "Account data. Leave it in place.", "Passwords or settings. Spaera will not move this file.");
    }
    if lower.contains(".photoslibrary") || lower.contains("/pictures/") {
        return labelled(Verdict::Keep, false, "Part of your photos.", "This file is already counted with Pictures. Spaera will not move it.");
    }
    if lower.contains("/documents/")
        || lower.contains("/desktop/")
        || lower.contains("/movies/")
        || lower.contains("/music/")
        || lower.contains("/library/mail/")
        || lower.contains("/library/messages/")
        || lower.contains("/library/mobile documents/")
    {
        return labelled(
            Verdict::Keep,
            false,
            "Your file. The Mac does not need it, and Spaera will not move it.",
            &format!("Already counted inside its folder. {base}"),
        );
    }
    if is_container_disk(&lower) {
        return labelled(
            Verdict::Keep,
            false,
            "Docker's virtual disk. Every image, container and volume lives inside it.",
            "Moving this file wipes all of Docker's data at once, including database volumes. To free space, use Docker under Developer tools, or Docker Desktop's own clean up. Spaera will not move it.",
        );
    }
    if is_virtual_machine(&lower) {
        return labelled(
            Verdict::Keep,
            false,
            "A virtual machine's disk. Everything inside the machine lives here.",
            "Delete the machine from the app that runs it, such as Parallels, UTM or VMware, so nothing is left half removed. Spaera will not move it.",
        );
    }
    if lower.contains("/library/application support/mobilesync/backup/") || lower.contains(".sparsebundle") || lower.contains(".backupbundle") {
        return labelled(
            Verdict::Keep,
            false,
            "A backup. It may be the only copy of what it holds.",
            "Manage iPhone and iPad backups in Finder, and Time Machine backups in Time Machine. Spaera will not move it.",
        );
    }
    if lower.contains("/library/caches/") || lower.contains("/.npm/") || lower.contains("/deriveddata/") || lower.contains("/.trash/") {
        return labelled(
            Verdict::Clear,
            true,
            "A large cache, build leftover, or file already in the Trash.",
            "Clearing it frees space inside the folder that holds it. Apps recreate caches.",
        );
    }
    if lower.ends_with(".dmg") || lower.ends_with(".pkg") || lower.ends_with(".iso") {
        return labelled(
            Verdict::Optional,
            true,
            "A large installer. If the app is already installed, this is usually safe to clear.",
            "Already counted inside its folder.",
        );
    }
    if lower.contains("/node_modules/") {
        return labelled(
            Verdict::Optional,
            true,
            "A large installed dependency. The project stays. Install again if you need it.",
            "Already counted inside its project.",
        );
    }
    if lower.contains("/library/developer/coresimulator/") || lower.contains("devicesupport") {
        return labelled(
            Verdict::Optional,
            true,
            "Simulator or device-support data. Xcode can download or create it again.",
            "Anything that exists only inside a simulator goes with it.",
        );
    }
    if lower.contains("/library/android/") || lower.contains("/sdk/system-images/") {
        return labelled(
            Verdict::Optional,
            true,
            "An Android emulator image or SDK file. Android Studio can download it again.",
            "Spaera will not remove the whole Android toolchain from here.",
        );
    }
    if lower.contains("/applications/") || lower.ends_with(".app") {
        return labelled(Verdict::Keep, false, "Part of an installed app. Spaera will not uninstall it.", "Already counted with Applications.");
    }
    if lower.contains("/downloads/") {
        return labelled(Verdict::Optional, true, "A large download. Keep it if you still need the file.", "Already counted inside Downloads.");
    }
    labelled(
        Verdict::Optional,
        true,
        "A large file outside the usual folders. Open it before you decide.",
        "Already counted inside whatever folder holds it.",
    )
}

fn is_container_disk(lower: &str) -> bool {
    lower.ends_with("/docker.raw")
        || lower.ends_with("/docker.qcow2")
        || lower.contains("/library/containers/com.docker.docker/data/vms/")
        || lower.contains("/.colima/")
        || lower.contains("/.orbstack/")
}

fn is_virtual_machine(lower: &str) -> bool {
    const BUNDLES: &[&str] = &[".pvm/", ".vmwarevm/", ".utm/"];
    const DISKS: &[&str] = &[".vdi", ".vmdk", ".vhd", ".vhdx", ".hdd", ".pvm", ".vmwarevm", ".utm"];
    BUNDLES.iter().any(|bundle| lower.contains(bundle))
        || DISKS.iter().any(|disk| lower.ends_with(disk))
        || lower.contains("/virtualbox vms/")
        || lower.contains("/.lima/")
        || lower.contains("/.tart/vms/")
}

const PERSONAL: &[&str] = &[
    "/documents/",
    "/desktop/",
    "/pictures/",
    "/movies/",
    "/music/",
    "/library/mail/",
    "/library/messages/",
    "/library/mobile documents/",
];

// Where apps keep the extensions they downloaded. Elsewhere the word is as likely to name someone's own project.
const EXTENSION_HOMES: &[&str] = &["/library/", "/.vscode/extensions/", "/.vscode-insiders/extensions/", "/.cursor/extensions/", "/.windsurf/extensions/"];

fn cache_kind(name: &str, lower_path: &str) -> Option<Verdict> {
    let normalized = name.to_lowercase();
    if PERSONAL.iter().any(|fragment| lower_path.contains(fragment)) {
        // Among someone's own files only names that apps alone use count: "Logs" or "Dawn" may well be theirs.
        let app_only = ["cache", "caches", "cacheddata", "gpucache", "code cache", "cachestorage"].contains(&normalized.as_str());
        return app_only.then_some(Verdict::Clear);
    }
    let place = format!("{lower_path}/");
    if normalized.contains("extension") && EXTENSION_HOMES.iter().any(|home| place.contains(home)) {
        return Some(Verdict::Optional);
    }
    if normalized == "cache"
        || normalized == "caches"
        || normalized == "cacheddata"
        || normalized == "gpucache"
        || normalized == "code cache"
        || normalized == "cachestorage"
        || normalized == "blob_storage"
        || normalized == "logs"
        || normalized == "crashpad"
        || normalized.ends_with(" cache")
        || normalized.contains("gpucache")
        || (normalized.starts_with("dawn") && normalized.ends_with("cache"))
    {
        return Some(Verdict::Clear);
    }
    None
}

pub struct EntryClass {
    pub verdict: Verdict,
    pub trashable: bool,
    pub chosen: bool,
    pub summary: &'static str,
    // True when the summary only repeats what the parent folder says, so every row in it would read the same.
    pub generic: bool,
}

pub fn classify_entry(name: &str, full_path: &str, parent: &ParentClass) -> EntryClass {
    let lower_path = full_path.to_lowercase();
    let lower_name = name.to_lowercase();

    if lower_path.contains(".photoslibrary") || lower_name.ends_with(".app") || lower_path.contains(".app/") {
        return EntryClass { generic: false, chosen: false, verdict: Verdict::Keep, trashable: false, summary: "Part of an app or a photo library. Spaera will not move it." };
    }
    if lower_path.contains("/.cargo/") && (lower_name == "registry" || lower_name == "git") {
        return EntryClass { generic: false, chosen: false, verdict: Verdict::Optional, trashable: true, summary: "Downloaded Rust crates. The next build fetches them again." };
    }

    if let Some(cache) = cache_kind(name, &lower_path) {
        if cache == Verdict::Clear {
            return EntryClass { generic: false, chosen: false, verdict: Verdict::Clear, trashable: true, summary: "A cache. The app rebuilds it. Your documents stay." };
        }
        return EntryClass {
            generic: false,
            chosen: false,
            verdict: Verdict::Optional,
            trashable: true,
            summary: "Cached app pieces. They download again if the app still wants them.",
        };
    }
    if lower_name == "node_modules" {
        return EntryClass {
            generic: false,
            chosen: false,
            verdict: Verdict::Optional,
            trashable: true,
            summary: "Installed dependencies. The project stays. Install again if you need them.",
        };
    }
    if (lower_path.contains("/downloads/") || lower_path.contains("/desktop/")) && crate::gathered::is_partial_download(name) {
        return EntryClass { generic: false, chosen: false, verdict: Verdict::Clear, trashable: true, summary: "A download that has not finished. Start it again if you still want the file." };
    }
    if lower_name.ends_with(".dmg") || lower_name.ends_with(".pkg") || lower_name.ends_with(".iso") {
        return EntryClass {
            generic: false,
            chosen: false,
            verdict: Verdict::Optional,
            trashable: true,
            summary: "An installer. If the app is already installed, this is usually safe to clear.",
        };
    }
    if parent.verdict == Verdict::Mandatory {
        return EntryClass { generic: false, chosen: false, verdict: Verdict::Mandatory, trashable: false, summary: "The account needs this. Spaera will not move it." };
    }
    if PERSONAL.iter().any(|fragment| lower_path.contains(fragment)) {
        return EntryClass { generic: true, chosen: false, verdict: Verdict::Keep, trashable: false, summary: "Your files. Spaera will not move them." };
    }
    if parent.verdict == Verdict::Clear {
        return EntryClass {
            generic: true,
            chosen: false,
            verdict: Verdict::Clear,
            trashable: parent.trashable,
            summary: "Inside a folder that is safe to clear. The app can rebuild it.",
        };
    }
    if lower_path.contains("/library/application support/") || lower_path.contains("/library/containers/") {
        return EntryClass {
            generic: true,
            chosen: false,
            verdict: Verdict::Optional,
            trashable: true,
            summary: "Data this app stored. Moving it can make the app forget this part. The app stays installed.",
        };
    }
    if parent.verdict == Verdict::Optional {
        return EntryClass { generic: true, chosen: false, verdict: Verdict::Optional, trashable: parent.trashable, summary: "Inside an optional folder. Look at it before you move it." };
    }
    if parent.chosen {
        return EntryClass {
            generic: true,
            chosen: true,
            verdict: Verdict::Keep,
            trashable: true,
            summary: "Spaera does not recognise this, so check what it is before you move it.",
        };
    }
    EntryClass { generic: true, chosen: false, verdict: Verdict::Keep, trashable: false, summary: "Spaera will not move this. Reveal it in Finder if you want to decide there." }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parent(verdict: Verdict, trashable: bool) -> ParentClass {
        ParentClass { verdict, trashable, chosen: false }
    }

    #[test]
    fn unknown_entries_in_a_chosen_folder_can_move() {
        let chosen = ParentClass { verdict: Verdict::Keep, trashable: true, chosen: true };
        let notes = classify_entry("notes", "/Users/alex/Projects/notes", &chosen);
        assert_eq!(notes.verdict, Verdict::Keep);
        assert!(notes.trashable && notes.chosen);
        assert!(notes.generic);
        let app = classify_entry("Tool.app", "/Users/alex/Projects/Tool.app", &chosen);
        assert!(!app.trashable);
        let personal = classify_entry("tax.pdf", "/Users/alex/Projects/Documents/tax.pdf", &chosen);
        assert!(!personal.trashable);
    }

    #[test]
    fn recognises_caches_dependencies_and_installers() {
        let cache = classify_entry("GPUCache", "/Users/alex/Library/Caches/App/GPUCache", &parent(Verdict::Keep, false));
        assert_eq!(cache.verdict, Verdict::Clear);
        assert!(cache.trashable);

        let modules = classify_entry("node_modules", "/Users/alex/Projects/app/node_modules", &parent(Verdict::Keep, false));
        assert_eq!(modules.verdict, Verdict::Optional);
        assert!(modules.trashable);

        let installer = classify_entry("Figma.dmg", "/Users/alex/Downloads/Figma.dmg", &parent(Verdict::Keep, false));
        assert_eq!(installer.verdict, Verdict::Optional);
        assert!(installer.trashable);

        let partial = classify_entry("movie.mp4.crdownload", "/Users/alex/Desktop/movie.mp4.crdownload", &parent(Verdict::Keep, false));
        assert_eq!(partial.verdict, Verdict::Clear);
        assert!(partial.trashable);
        let elsewhere = classify_entry("Thing.download", "/Users/alex/Projects/Thing.download", &parent(Verdict::Keep, false));
        assert_eq!(elsewhere.verdict, Verdict::Keep);

        let crates = classify_entry("registry", "/Users/alex/.cargo/registry", &parent(Verdict::Optional, false));
        assert_eq!(crates.verdict, Verdict::Optional);
        assert!(crates.trashable);
    }

    #[test]
    fn own_files_are_not_taken_for_app_leftovers() {
        let keep = parent(Verdict::Keep, false);
        for (name, path) in [
            ("Dawn wedding", "/Users/alex/Desktop/Dawn wedding"),
            ("Logs", "/Users/alex/Documents/Logs"),
            ("House extension", "/Users/alex/Documents/House extension"),
            ("tab-extension", "/Users/alex/Projects/tab-extension"),
            ("dawn", "/Users/alex/Projects/dawn"),
        ] {
            let entry = classify_entry(name, path, &keep);
            assert_eq!(entry.verdict, Verdict::Keep, "{path}");
            assert!(!entry.trashable, "{path}");
        }
        for (name, path) in [
            ("DawnWebGPUCache", "/Users/alex/Library/Application Support/App/DawnWebGPUCache"),
            ("CachedExtensionVSIXs", "/Users/alex/Library/Application Support/Code/CachedExtensionVSIXs"),
            ("extensions", "/Users/alex/.vscode/extensions"),
            ("Cache", "/Users/alex/Movies/Editor/Cache"),
        ] {
            assert!(classify_entry(name, path, &keep).trashable, "{path}");
        }
    }

    #[test]
    fn unknown_stays_keep_and_labelled_things_stay_protected() {
        let unknown = classify_entry("notes", "/Users/alex/Projects/notes", &parent(Verdict::Keep, false));
        assert_eq!(unknown.verdict, Verdict::Keep);
        assert!(!unknown.trashable);

        let app = classify_entry("Notes.app", "/Users/alex/Applications/Notes.app", &parent(Verdict::Clear, true));
        assert_eq!(app.verdict, Verdict::Keep);
        assert!(!app.trashable);

        let photos = classify_entry("Library.photoslibrary", "/Users/alex/Pictures/Library.photoslibrary", &parent(Verdict::Clear, true));
        assert_eq!(photos.verdict, Verdict::Keep);

        let personal = classify_entry("tax.pdf", "/Users/alex/Documents/tax.pdf", &parent(Verdict::Optional, true));
        assert_eq!(personal.verdict, Verdict::Keep);
        assert!(!personal.trashable);

        let account = classify_entry("login.keychain-db", "/Users/alex/Library/Keychains/login.keychain-db", &parent(Verdict::Mandatory, false));
        assert_eq!(account.verdict, Verdict::Mandatory);
        assert!(!account.trashable);

        let inside_clear = classify_entry("data", "/Users/alex/Library/Caches/App/data", &parent(Verdict::Clear, true));
        assert_eq!(inside_clear.verdict, Verdict::Clear);
        assert!(inside_clear.trashable);
    }

    #[test]
    fn large_files_follow_the_folder_they_sit_in() {
        let cache = classify_large_file("/Users/alex/Library/Caches/Google/huge.bin");
        assert_eq!(cache.verdict, Verdict::Clear);
        assert!(cache.trashable);
        let photo = classify_large_file("/Users/alex/Pictures/Library.photoslibrary/originals/IMG.mov");
        assert_eq!(photo.verdict, Verdict::Keep);
        assert!(!photo.trashable);
        let docker = classify_large_file("/Users/alex/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw");
        assert_eq!(docker.verdict, Verdict::Keep);
        assert!(!docker.trashable);
        let vm = classify_large_file("/Users/alex/Parallels/Windows 11.pvm/harddisk.hdd");
        assert!(!vm.trashable);
        let backup = classify_large_file("/Users/alex/Library/Application Support/MobileSync/Backup/0001/Manifest.db");
        assert!(!backup.trashable);
        let installer = classify_large_file("/Users/alex/Downloads/Ubuntu.iso");
        assert!(installer.trashable);
        let app = classify_large_file("/Applications/Xcode.app");
        assert_eq!(app.verdict, Verdict::Keep);
        assert!(!app.trashable);
    }
}
