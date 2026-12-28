use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rayon::prelude::*;
use serde::Serialize;

use crate::disk::{browse_pool, Walk};
use crate::exec::{kill_pid, run_command_with, Tracked};
use crate::{guard, paths};

/// Folders that never hold projects, so the search does not walk them.
const SKIP: &[&str] = &["Library", "Applications", "Pictures", "Music", "Movies", "Public", "node_modules"];
/// Where coding agents keep their worktrees, outside any project folder.
const AGENT_ROOTS: &[&str] = &[".claude/worktrees", ".claude-worktrees", ".cursor/worktrees", ".codex/worktrees", ".t3/worktrees"];
/// Where worktrees often sit inside the repository they belong to.
const IN_REPO: &[&str] = &[".claude/worktrees", ".cursor/worktrees", ".worktrees", ".t3-worktrees"];
const MAX_DEPTH: usize = 5;
const MAX_FOLDERS: usize = 80_000;
const SEARCH_TIME: Duration = Duration::from_secs(25);
const GIT_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    /// A working checkout that git lists.
    #[default]
    Linked,
    /// Git still lists it, but the folder is gone.
    Missing,
    /// A checkout whose repository no longer knows it, or no longer exists.
    Orphan,
}

/// A linked worktree, as the window shows it. Only `path` ever comes back from the window.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub name: String,
    /// The repository's main folder. None when it is gone.
    pub repo: Option<String>,
    pub state: State,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub bytes: u64,
    /// Files changed or added and not committed.
    pub changes: u32,
    /// Commits the branch has that its upstream does not. None without an upstream.
    pub unpushed: Option<u32>,
    pub merged_into: Option<String>,
    /// Detached commits that no branch, tag or remote holds.
    pub only_here: bool,
    pub locked: Option<String>,
    pub made_by: Option<&'static str>,
    /// When the last commit was made, in milliseconds since 1970.
    pub committed: Option<i64>,
    pub verdict: &'static str,
    pub summary: String,
    pub removable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeReport {
    pub git: bool,
    pub worktrees: Vec<Worktree>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Rows that no longer exist: the one removed, or every missing one git forgot.
    pub gone: Vec<String>,
    pub bytes: u64,
    /// The folder that went to the Bin, so the scan can forget it.
    #[serde(skip)]
    pub moved: Option<String>,
}

impl WorktreeResult {
    fn err(error: impl Into<String>) -> Self {
        Self { ok: false, error: Some(error.into()), gone: Vec::new(), bytes: 0, moved: None }
    }
}

pub struct Worktrees {
    processes: Mutex<Vec<Tracked>>,
    known: Mutex<HashMap<String, Worktree>>,
    removing: Mutex<HashSet<String>>,
}

impl Worktrees {
    pub fn new() -> Self {
        Self { processes: Mutex::new(Vec::new()), known: Mutex::new(HashMap::new()), removing: Mutex::new(HashSet::new()) }
    }

    pub fn stop(&self) {
        for entry in lock(&self.processes).iter() {
            kill_pid(entry.pid, entry.group);
        }
    }

    pub fn report(&self) -> WorktreeReport {
        let home = paths::home_dir();
        let git = crate::devtools::locate("git");
        let found = search(&home);
        let mut worktrees: Vec<Worktree> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        if let Some(git) = git.as_deref() {
            let repos: Vec<String> = found.repos.iter().cloned().collect();
            let listed: Vec<Vec<Worktree>> = browse_pool().install(|| repos.par_iter().map(|repo| self.repo_worktrees(git, repo)).collect());
            for list in listed {
                for worktree in list {
                    if seen.insert(key(&worktree.path)) {
                        worktrees.push(worktree);
                    }
                }
            }
        }
        // A checkout git did not list belongs to no repository any more.
        for checkout in found.checkouts {
            if seen.contains(&key(&checkout.path)) {
                continue;
            }
            // Without git, a checkout its repository still knows cannot be checked, so it is not offered.
            if checkout.linked {
                continue;
            }
            seen.insert(key(&checkout.path));
            worktrees.push(orphan(&checkout.path, &home));
        }
        browse_pool().install(|| worktrees.par_iter_mut().filter(|worktree| worktree.state != State::Missing).for_each(|worktree| worktree.bytes = measure(&worktree.path)));
        worktrees.sort_by(|a, b| b.bytes.cmp(&a.bytes));
        *lock(&self.known) = worktrees.iter().map(|worktree| (worktree.path.clone(), worktree.clone())).collect();
        WorktreeReport { git: git.is_some(), worktrees }
    }

    /// Shows a listed worktree in Finder. Paths the last report did not list are ignored.
    pub fn reveal(&self, path: &str) {
        let listed = lock(&self.known).get(path).is_some_and(|worktree| worktree.state != State::Missing);
        if listed && Path::new(path).exists() {
            let _ = std::process::Command::new("open").args(["-R", path]).spawn();
        }
    }

    /// Removes one worktree the last report listed. Every check runs again first, because the folder may have changed since.
    pub fn remove(&self, path: &str) -> WorktreeResult {
        let Some(listed) = lock(&self.known).get(path).cloned() else {
            return WorktreeResult::err("Spaera did not find that worktree. Check again.");
        };
        if !lock(&self.removing).insert(path.to_string()) {
            return WorktreeResult::err("That worktree is already being removed.");
        }
        let result = self.run_remove(&listed);
        lock(&self.removing).remove(path);
        if result.ok {
            let mut known = lock(&self.known);
            for gone in &result.gone {
                known.remove(gone);
            }
        }
        result
    }

    fn run_remove(&self, listed: &Worktree) -> WorktreeResult {
        let home = paths::home_dir();
        let git = crate::devtools::locate("git");
        match listed.state {
            State::Missing => {
                let (Some(git), Some(repo)) = (git.as_deref(), listed.repo.as_deref()) else {
                    return WorktreeResult::err("Git is not installed.");
                };
                if Path::new(&listed.path).exists() {
                    return WorktreeResult::err("That folder is back. Check again.");
                }
                if !self.git(git, repo, &["worktree", "prune"]).ok {
                    return WorktreeResult::err("Git could not tidy its list of worktrees.");
                }
                WorktreeResult { ok: true, error: None, gone: self.pruned(git, repo), bytes: 0, moved: None }
            }
            State::Linked => {
                let Some(git) = git.as_deref() else { return WorktreeResult::err("Git is not installed.") };
                let Some(repo) = listed.repo.as_deref() else { return WorktreeResult::err("Spaera could not find its repository.") };
                let fresh = self.repo_worktrees(git, repo).into_iter().find(|entry| key(&entry.path) == key(&listed.path));
                let Some(fresh) = fresh else { return WorktreeResult::err("Git no longer lists that worktree. Check again.") };
                if fresh.state != State::Linked || !fresh.removable {
                    return WorktreeResult::err(format!("{} Spaera leaves it where it is.", fresh.summary));
                }
                let moved = match move_to_bin(&fresh.path, &home) {
                    Ok(real) => real,
                    Err(error) => return WorktreeResult::err(error),
                };
                // The folder is in the Bin, so prune only drops git's note about it. The branch and its commits stay.
                self.git(git, repo, &["worktree", "prune"]);
                let mut gone = self.pruned(git, repo);
                gone.push(listed.path.clone());
                WorktreeResult { ok: true, error: None, gone, bytes: listed.bytes, moved: Some(moved) }
            }
            State::Orphan => {
                match read_checkout(&listed.path) {
                    Some(checkout) if !checkout.linked => {}
                    _ => return WorktreeResult::err("Its repository is back. Check again."),
                }
                match move_to_bin(&listed.path, &home) {
                    Ok(real) => WorktreeResult { ok: true, error: None, gone: vec![listed.path.clone()], bytes: listed.bytes, moved: Some(real) },
                    Err(error) => WorktreeResult::err(error),
                }
            }
        }
    }

    /// Missing rows of this repository that git no longer lists after a prune.
    fn pruned(&self, git: &str, repo: &str) -> Vec<String> {
        let still: HashSet<String> = self.porcelain(git, repo).into_iter().map(|entry| key(&entry.path)).collect();
        lock(&self.known)
            .values()
            .filter(|other| other.state == State::Missing && other.repo.as_deref() == Some(repo) && !still.contains(&key(&other.path)))
            .map(|other| other.path.clone())
            .collect()
    }

    fn repo_worktrees(&self, git: &str, repo: &str) -> Vec<Worktree> {
        let home = paths::home_dir();
        let targets = self.merge_targets(git, repo);
        self.porcelain(git, repo)
            .into_iter()
            .skip(1)
            .filter(|entry| !entry.bare)
            .map(|entry| {
                let mut facts = Facts {
                    state: if entry.prunable || !Path::new(&entry.path).is_dir() { State::Missing } else { State::Linked },
                    branch: entry.branch.clone(),
                    locked: entry.locked.clone(),
                    ..Facts::default()
                };
                let mut committed = None;
                if facts.state == State::Linked {
                    self.inspect(git, &entry.path, &targets, &mut facts);
                    committed = self.git(git, &entry.path, &["log", "-1", "--format=%ct"]).text.trim().parse::<i64>().ok().map(|seconds| seconds * 1000);
                }
                build(&entry.path, Some(repo.to_string()), entry.head.clone(), committed, &facts, &home)
            })
            .collect()
    }

    fn inspect(&self, git: &str, dir: &str, targets: &[(String, String)], facts: &mut Facts) {
        let status = self.git(git, dir, &["status", "--porcelain", "--untracked-files=normal"]);
        facts.readable = status.ok;
        facts.changes = status.text.lines().filter(|line| !line.trim().is_empty()).count() as u32;
        if facts.branch.is_some() {
            let ahead = self.git(git, dir, &["rev-list", "--count", "@{upstream}..HEAD"]);
            facts.unpushed = if ahead.ok { ahead.text.trim().parse().ok() } else { None };
        } else {
            let loose = self.git(git, dir, &["rev-list", "-n", "1", "HEAD", "--not", "--branches", "--remotes", "--tags"]);
            facts.only_here = !loose.ok || !loose.text.trim().is_empty();
        }
        facts.merged_into = targets
            .iter()
            .filter(|(name, _)| facts.branch.as_deref() != Some(name.as_str()))
            .find(|(_, target)| self.git(git, dir, &["merge-base", "--is-ancestor", "HEAD", target]).ok)
            .map(|(name, _)| name.clone());
    }

    /// The default branch, as refs to test a worktree's HEAD against: the remote's copy first, then the local one.
    fn merge_targets(&self, git: &str, repo: &str) -> Vec<(String, String)> {
        let remote_head = self.git(git, repo, &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
        let mut names: Vec<String> = Vec::new();
        if let Some(name) = remote_head.ok.then(|| remote_head.text.trim().strip_prefix("refs/remotes/origin/").map(str::to_string)).flatten() {
            names.push(name);
        }
        for name in ["main", "master"] {
            if !names.iter().any(|known| known == name) {
                names.push(name.to_string());
            }
        }
        let mut targets = Vec::new();
        for name in names {
            for reference in [format!("refs/remotes/origin/{name}"), format!("refs/heads/{name}")] {
                if self.git(git, repo, &["rev-parse", "--verify", "--quiet", &reference]).ok {
                    targets.push((name.clone(), reference));
                }
            }
            if !targets.is_empty() {
                break;
            }
        }
        targets
    }

    fn porcelain(&self, git: &str, repo: &str) -> Vec<Entry> {
        let run = self.git(git, repo, &["worktree", "list", "--porcelain"]);
        if run.ok { parse_porcelain(&run.text) } else { Vec::new() }
    }

    fn git(&self, git: &str, dir: &str, args: &[&str]) -> GitRun {
        let mut full = vec!["-C".to_string(), dir.to_string()];
        full.extend(args.iter().map(|arg| arg.to_string()));
        // Reading status must not take git's lock while the person works in the same checkout.
        let envs = [("GIT_OPTIONAL_LOCKS", "0"), ("GIT_TERMINAL_PROMPT", "0"), ("LC_ALL", "C")];
        let run = run_command_with(git, &full, &envs, false, GIT_TIMEOUT, &self.processes, || true);
        GitRun { ok: run.code == Some(0) && !run.timed_out, text: run.stdout }
    }
}

struct GitRun {
    ok: bool,
    text: String,
}

#[derive(Debug, Default, PartialEq)]
struct Entry {
    path: String,
    head: Option<String>,
    branch: Option<String>,
    bare: bool,
    locked: Option<String>,
    prunable: bool,
}

/// Reads `git worktree list --porcelain`. The first entry is always the main checkout.
fn parse_porcelain(text: &str) -> Vec<Entry> {
    let mut entries: Vec<Entry> = Vec::new();
    for line in text.lines() {
        let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
        if word == "worktree" {
            entries.push(Entry { path: rest.to_string(), ..Entry::default() });
            continue;
        }
        let Some(entry) = entries.last_mut() else { continue };
        match word {
            "HEAD" => entry.head = Some(rest.chars().take(7).collect()),
            "branch" => entry.branch = Some(rest.strip_prefix("refs/heads/").unwrap_or(rest).to_string()),
            "bare" => entry.bare = true,
            "locked" => entry.locked = Some(rest.to_string()),
            "prunable" => entry.prunable = true,
            _ => {}
        }
    }
    entries
}

#[derive(Debug, Default)]
struct Facts {
    state: State,
    branch: Option<String>,
    readable: bool,
    changes: u32,
    unpushed: Option<u32>,
    merged_into: Option<String>,
    only_here: bool,
    locked: Option<String>,
}

/// The verdict, the line the row shows, and whether Spaera may remove it. Anything git cannot vouch for stays.
fn judge(facts: &Facts) -> (&'static str, String, bool) {
    let branch = facts.branch.as_deref();
    match facts.state {
        // Git keeps a locked entry even when its folder is away, such as on a disk that is not plugged in.
        State::Missing if facts.locked.is_some() => return ("keep", "Locked, and its folder is not here.".to_string(), false),
        State::Missing => return ("clear", "The folder is gone. Git still lists it.".to_string(), true),
        State::Orphan => return ("optional", "Its repository is gone, so git cannot check it.".to_string(), true),
        State::Linked => {}
    }
    if !facts.readable {
        return ("keep", "Git could not read it.".to_string(), false);
    }
    if let Some(reason) = facts.locked.as_deref() {
        let reason = reason.trim();
        return ("keep", if reason.is_empty() { "Locked.".to_string() } else { format!("Locked ({reason}).") }, false);
    }
    if facts.changes > 0 {
        let noun = if facts.changes == 1 { "change" } else { "changes" };
        return ("keep", format!("{} uncommitted {noun}.", facts.changes), false);
    }
    if facts.only_here {
        return ("keep", "Has commits that are on no branch.".to_string(), false);
    }
    if let Some(target) = facts.merged_into.as_deref() {
        let what = branch.unwrap_or("Its commit");
        return ("clear", format!("Clean. {what} is merged into {target}."), true);
    }
    match (branch, facts.unpushed) {
        (Some(branch), Some(0)) => ("optional", format!("Clean. {branch} is pushed, not merged."), true),
        (Some(branch), Some(count)) => {
            let noun = if count == 1 { "commit" } else { "commits" };
            ("optional", format!("Clean. {count} {noun} not pushed; they stay on {branch}."), true)
        }
        (Some(branch), None) => ("optional", format!("Clean. {branch} is not pushed; it stays in the repository."), true),
        (None, _) => ("optional", "Clean, on a commit other branches hold.".to_string(), true),
    }
}

fn build(path: &str, repo: Option<String>, head: Option<String>, committed: Option<i64>, facts: &Facts, home: &str) -> Worktree {
    let (verdict, summary, removable) = judge(facts);
    // Removal moves the folder, so it must be one Spaera may move at all.
    let movable = facts.state == State::Missing || guard::may_move(path, home).is_ok();
    Worktree {
        path: path.to_string(),
        name: paths::basename(path),
        repo,
        state: facts.state,
        branch: facts.branch.clone(),
        head,
        bytes: 0,
        changes: facts.changes,
        unpushed: facts.unpushed,
        merged_into: facts.merged_into.clone(),
        only_here: facts.only_here,
        locked: facts.locked.clone(),
        made_by: made_by(path),
        committed,
        verdict,
        summary,
        removable: removable && movable,
    }
}

fn orphan(path: &str, home: &str) -> Worktree {
    let facts = Facts { state: State::Orphan, readable: true, ..Facts::default() };
    build(path, None, None, None, &facts, home)
}

fn made_by(path: &str) -> Option<&'static str> {
    let lower = path.to_lowercase();
    if lower.contains("/.claude/worktrees/") || lower.contains("/.claude-worktrees/") {
        Some("Claude Code")
    } else if lower.contains("/.cursor/worktrees/") {
        Some("Cursor")
    } else if lower.contains("/.codex/worktrees/") {
        Some("Codex")
    } else if lower.contains("/.t3-worktrees/") || lower.contains("/.t3/worktrees/") {
        Some("T3 Code")
    } else if lower.contains("/conductor/workspaces/") {
        Some("Conductor")
    } else {
        None
    }
}

/// Moves a checkout to the Bin. Only a folder whose `.git` is a file, never a repository's own `.git` folder.
fn move_to_bin(path: &str, home: &str) -> Result<String, String> {
    let real = std::fs::canonicalize(path).map(|real| real.to_string_lossy().to_string()).map_err(|_| "That folder is no longer there.".to_string())?;
    guard::may_move(&real, home)?;
    let marker = std::fs::symlink_metadata(paths::join(&[&real, ".git"]));
    if !marker.is_ok_and(|meta| meta.is_file()) {
        return Err("That folder is not a worktree.".to_string());
    }
    trash::delete(&real).map_err(|_| "macOS did not move it to the Bin.".to_string())?;
    Ok(real)
}

#[derive(Debug, Default)]
struct Found {
    repos: HashSet<String>,
    checkouts: Vec<Checkout>,
}

#[derive(Debug, Clone)]
struct Checkout {
    path: String,
    /// Its repository still has a note for it.
    linked: bool,
}

/// A folder whose `.git` is a file pointing into a repository's `worktrees` folder. Submodules point elsewhere and are left out.
fn read_checkout(dir: &str) -> Option<Checkout> {
    let text = std::fs::read_to_string(paths::join(&[dir, ".git"])).ok()?;
    let target = text.lines().find_map(|line| line.strip_prefix("gitdir:"))?.trim();
    let gitdir = if paths::is_absolute(target) { paths::normalize(target) } else { paths::join(&[dir, target]) };
    if paths::basename(&paths::dirname(&gitdir)) != "worktrees" {
        return None;
    }
    Some(Checkout { path: dir.to_string(), linked: Path::new(&gitdir).is_dir() })
}

/// The repository a linked checkout belongs to: the folder holding `.git`, or a bare repository itself.
fn repo_of(dir: &str) -> Option<String> {
    let text = std::fs::read_to_string(paths::join(&[dir, ".git"])).ok()?;
    let target = text.lines().find_map(|line| line.strip_prefix("gitdir:"))?.trim();
    let gitdir = if paths::is_absolute(target) { paths::normalize(target) } else { paths::join(&[dir, target]) };
    let common = paths::dirname(&paths::dirname(&gitdir));
    Some(if paths::basename(&common) == ".git" { paths::dirname(&common) } else { common })
}

fn search(home: &str) -> Found {
    let mut found = Found::default();
    let deadline = Instant::now() + SEARCH_TIME;
    let mut budget = MAX_FOLDERS;
    walk(home, 0, MAX_DEPTH, true, &mut found, &mut budget, deadline);
    for root in AGENT_ROOTS {
        walk(&paths::join(&[home, root]), 0, 3, false, &mut found, &mut budget, deadline);
    }
    let linked: Vec<String> = found.checkouts.iter().filter(|checkout| checkout.linked).filter_map(|checkout| repo_of(&checkout.path)).collect();
    found.repos.extend(linked.into_iter().filter(|repo| Path::new(repo).is_dir()));
    found
}

fn walk(dir: &str, depth: usize, max: usize, home_level: bool, found: &mut Found, budget: &mut usize, deadline: Instant) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if *budget == 0 || Instant::now() >= deadline {
            return;
        }
        // Symlinks are not followed, so a link cannot lead the search out of the home folder or round in a loop.
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "node_modules" || (home_level && depth == 0 && SKIP.contains(&name.as_str())) {
            continue;
        }
        *budget -= 1;
        let path = paths::join(&[dir, &name]);
        if visit(&path, found) {
            continue;
        }
        if depth + 1 < max {
            walk(&path, depth + 1, max, false, found, budget, deadline);
        }
    }
}

/// Notes a repository or a checkout. Returns true when the search should not go further inside.
fn visit(path: &str, found: &mut Found) -> bool {
    let Ok(marker) = std::fs::symlink_metadata(paths::join(&[path, ".git"])) else { return false };
    if marker.is_dir() {
        found.repos.insert(path.to_string());
        for inside in IN_REPO {
            let Ok(entries) = std::fs::read_dir(paths::join(&[path, inside])) else { continue };
            for entry in entries.flatten() {
                if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                    let child = paths::join(&[path, inside, &entry.file_name().to_string_lossy()]);
                    if let Some(checkout) = read_checkout(&child) {
                        found.checkouts.push(checkout);
                    }
                }
            }
        }
        return true;
    }
    if marker.is_file() {
        if let Some(checkout) = read_checkout(path) {
            found.checkouts.push(checkout);
        }
        return true;
    }
    false
}

fn key(path: &str) -> String {
    std::fs::canonicalize(path).map(|real| real.to_string_lossy().to_string()).unwrap_or_else(|_| paths::trim_trailing_slash(path))
}

fn measure(path: &str) -> u64 {
    let stop = || false;
    let walk = Walk::new(&stop, Some(Instant::now() + Duration::from_secs(45)));
    walk.size(Path::new(path))
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poison| poison.into_inner())
}

pub fn demo_worktrees() -> WorktreeReport {
    const GB: f64 = 1_000_000_000.0;
    const DAY: i64 = 86_400_000;
    let now = crate::model::now_ms();
    let home = "/Users/alex";
    let rows: [(&str, &str, Facts, f64, i64); 8] = [
        (
            "Projects/atlas/.claude/worktrees/fix-login-redirect",
            "Projects/atlas",
            Facts { branch: Some("fix-login-redirect".into()), readable: true, merged_into: Some("main".into()), unpushed: Some(0), ..Facts::default() },
            2.4,
            9,
        ),
        (
            "Projects/atlas/.claude/worktrees/search-filters",
            "Projects/atlas",
            Facts { branch: Some("search-filters".into()), readable: true, changes: 7, unpushed: Some(2), ..Facts::default() },
            2.1,
            0,
        ),
        (
            ".cursor/worktrees/atlas/b7Qe",
            "Projects/atlas",
            Facts { branch: Some("cursor/onboarding-copy".into()), readable: true, unpushed: Some(0), ..Facts::default() },
            1.7,
            4,
        ),
        (
            "Projects/atlas-release-1.8",
            "Projects/atlas",
            Facts { branch: Some("release/1.8".into()), readable: true, merged_into: Some("main".into()), unpushed: Some(0), ..Facts::default() },
            1.3,
            41,
        ),
        (
            ".codex/worktrees/4f1c/ledger",
            "Code/ledger",
            Facts { branch: Some("codex/rate-limits".into()), readable: true, unpushed: Some(3), ..Facts::default() },
            0.9,
            2,
        ),
        (
            "Code/ledger-hotfix",
            "Code/ledger",
            Facts { readable: true, only_here: true, ..Facts::default() },
            0.6,
            16,
        ),
        (
            "Code/ledger/.worktrees/old-api",
            "Code/ledger",
            Facts { state: State::Missing, branch: Some("old-api".into()), readable: true, ..Facts::default() },
            0.0,
            0,
        ),
        (
            ".claude/worktrees/notes-app/tidy-styles",
            "",
            Facts { state: State::Orphan, readable: true, ..Facts::default() },
            0.8,
            0,
        ),
    ];
    let worktrees = rows
        .into_iter()
        .map(|(path, repo, facts, size, days)| {
            let path = paths::join(&[home, path]);
            let repo = (!repo.is_empty()).then(|| paths::join(&[home, repo]));
            let committed = (facts.state == State::Linked).then_some(now - days * DAY - 3_600_000);
            let mut worktree = build(&path, repo, (facts.state != State::Orphan).then(|| "3f9a2c1".to_string()), committed, &facts, home);
            worktree.bytes = (size * GB) as u64;
            worktree
        })
        .collect();
    WorktreeReport { git: true, worktrees }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clean(branch: Option<&str>) -> Facts {
        Facts { branch: branch.map(str::to_string), readable: true, ..Facts::default() }
    }

    #[test]
    fn reads_worktree_porcelain() {
        let text = "worktree /Users/alex/atlas\nHEAD 3f9a2c1e2b\nbranch refs/heads/main\n\nworktree /Users/alex/atlas/.claude/worktrees/x\nHEAD aa11bb22cc\ndetached\nlocked agent running\n\nworktree /Users/alex/gone\nHEAD bb\nbranch refs/heads/old\nprunable gitdir file points to non-existent location\n";
        let entries = parse_porcelain(text);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].branch.as_deref(), Some("main"));
        assert_eq!(entries[1].head.as_deref(), Some("aa11bb2"));
        assert_eq!(entries[1].branch, None);
        assert_eq!(entries[1].locked.as_deref(), Some("agent running"));
        assert!(entries[2].prunable);
    }

    #[test]
    fn keeps_anything_with_work_git_cannot_vouch_for() {
        assert_eq!(judge(&Facts { changes: 3, merged_into: Some("main".into()), ..clean(Some("feature")) }).2, false);
        assert_eq!(judge(&Facts { locked: Some(String::new()), ..clean(Some("feature")) }).0, "keep");
        assert_eq!(judge(&Facts { only_here: true, ..clean(None) }).2, false);
        assert_eq!(judge(&Facts { readable: false, ..clean(Some("feature")) }).2, false);
    }

    #[test]
    fn merged_and_clean_is_safe() {
        let (verdict, summary, removable) = judge(&Facts { merged_into: Some("main".into()), ..clean(Some("fix")) });
        assert_eq!(verdict, "clear");
        assert!(removable);
        assert_eq!(summary, "Clean. fix is merged into main.");
    }

    #[test]
    fn unmerged_work_is_optional_because_the_branch_stays() {
        let (verdict, summary, removable) = judge(&Facts { unpushed: Some(2), ..clean(Some("wip")) });
        assert_eq!(verdict, "optional");
        assert!(removable);
        assert!(summary.contains("2 commits not pushed"));
        assert_eq!(judge(&Facts { state: State::Missing, ..Facts::default() }).0, "clear");
    }

    #[test]
    fn names_the_agent_that_made_it() {
        assert_eq!(made_by("/Users/alex/atlas/.claude/worktrees/x"), Some("Claude Code"));
        assert_eq!(made_by("/Users/alex/.cursor/worktrees/atlas/abc"), Some("Cursor"));
        assert_eq!(made_by("/Users/alex/atlas/.t3-worktrees/thread_abc"), Some("T3 Code"));
        assert_eq!(made_by("/Users/alex/atlas-feature"), None);
    }

    #[test]
    fn finds_linked_and_orphaned_checkouts() {
        let root = std::env::temp_dir().join(format!("stow-worktrees-{}", std::process::id()));
        let root = root.to_string_lossy().to_string();
        let repo = paths::join(&[&root, "atlas"]);
        let admin = paths::join(&[&repo, ".git/worktrees/fix"]);
        std::fs::create_dir_all(&admin).unwrap();
        let linked = paths::join(&[&repo, ".claude/worktrees/fix"]);
        std::fs::create_dir_all(&linked).unwrap();
        std::fs::write(paths::join(&[&linked, ".git"]), format!("gitdir: {admin}\n")).unwrap();
        let stray = paths::join(&[&root, "stray"]);
        std::fs::create_dir_all(&stray).unwrap();
        std::fs::write(paths::join(&[&stray, ".git"]), "gitdir: /nowhere/.git/worktrees/stray\n").unwrap();
        let submodule = paths::join(&[&root, "vendored"]);
        std::fs::create_dir_all(&submodule).unwrap();
        std::fs::write(paths::join(&[&submodule, ".git"]), "gitdir: ../atlas/.git/modules/vendored\n").unwrap();

        let mut found = Found::default();
        let mut budget = 1000;
        walk(&root, 0, 3, false, &mut found, &mut budget, Instant::now() + Duration::from_secs(5));
        assert!(found.repos.contains(&repo));
        assert_eq!(found.checkouts.len(), 2);
        assert!(found.checkouts.iter().any(|checkout| checkout.path == linked && checkout.linked));
        assert!(found.checkouts.iter().any(|checkout| checkout.path == stray && !checkout.linked));
        assert_eq!(repo_of(&linked).as_deref(), Some(repo.as_str()));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn never_moves_a_repository() {
        let root = std::env::temp_dir().join(format!("stow-move-{}", std::process::id()));
        let repo = root.join("atlas");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let home = std::fs::canonicalize(&root).unwrap().to_string_lossy().to_string();
        assert!(move_to_bin(&repo.to_string_lossy(), &home).is_err());
        assert!(repo.exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
