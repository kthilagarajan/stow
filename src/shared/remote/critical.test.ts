import assert from 'node:assert/strict'
import { remoteCriticalNote } from './critical'

const title = (path: string, os: 'mac' | 'windows' | 'linux') => remoteCriticalNote(path, os)?.title ?? null
const level = (path: string, os: 'mac' | 'windows' | 'linux') => remoteCriticalNote(path, os)?.level ?? null

// A Mac uses Spaera's own rules unchanged.
assert.equal(title('/Users/alex/.ssh', 'mac'), 'Keys and passwords')
assert.equal(title('/Users/alex/Library/Caches/com.spotify.client', 'mac'), null)

// Windows: backslashes and any case.
assert.equal(title('C:\\Users\\alex\\AppData\\Roaming\\Microsoft\\Credentials', 'windows'), 'Keys and passwords')
assert.equal(title('C:\\Users\\alex\\.ssh\\id_ed25519', 'windows'), 'Keys and passwords')
assert.equal(title('C:\\Windows\\System32', 'windows'), 'Part of Windows')
assert.equal(title('C:\\Program Files (x86)\\Steam', 'windows'), 'Part of Windows')
assert.equal(title('C:\\Users\\alex\\AppData\\Local\\Docker\\wsl\\data\\ext4.vhdx', 'windows'), 'Docker’s virtual disk')
assert.equal(title('C:\\Users\\alex\\Documents\\Outlook Files\\mail.pst', 'windows'), 'Mail and messages')
assert.equal(title('C:\\Users\\alex\\OneDrive\\report.docx', 'windows'), 'iCloud and synced files')
assert.equal(title('C:\\Users\\alex\\source\\app\\.git', 'windows'), 'A git repository')
assert.equal(title('C:\\Users\\alex\\VirtualBox VMs\\dev\\dev.vdi', 'windows'), 'A virtual machine')
assert.equal(title('C:\\Users\\alex\\AppData\\Local\\Temp\\setup.log', 'windows'), null)
assert.equal(title('C:\\Users\\alex\\AppData\\Local\\Temp\\app.db', 'windows'), null)
assert.equal(level('C:\\Users\\alex\\AppData\\Roaming\\Slack', 'windows'), 'caution')
assert.equal(title('C:\\Users\\alex\\Downloads\\model.gguf', 'windows'), 'A downloaded model')

// Linux.
assert.equal(title('/home/alex/.ssh', 'linux'), 'Keys and passwords')
assert.equal(title('/home/alex/.local/share/keyrings/login.keyring', 'linux'), 'Keys and passwords')
assert.equal(title('/etc/passwd', 'linux'), 'Part of Linux')
assert.equal(title('/var/lib/docker', 'linux'), 'Part of Linux')
assert.equal(title('/home/alex/.local/share/containers/storage', 'linux'), 'Containers and virtual machines')
assert.equal(title('/home/alex/.thunderbird/abc.default', 'linux'), 'Mail and messages')
assert.equal(title('/home/alex/.cache/huggingface/hub', 'linux'), 'A downloaded model')
assert.equal(title('/home/alex/.cache/pip', 'linux'), null)
assert.equal(title('/home/alex/.cache/thumbnails/x.db', 'linux'), null)
assert.equal(title('/home/alex/projects/app/.git', 'linux'), 'A git repository')
assert.equal(title('/home/alex/projects/app/data.sqlite', 'linux'), 'A database')
assert.equal(level('/home/alex/.mozilla/firefox/x.default', 'linux'), 'caution')
assert.equal(title('/home/alex/Downloads/ubuntu.iso', 'linux'), null)

console.log('remote critical tests passed')
