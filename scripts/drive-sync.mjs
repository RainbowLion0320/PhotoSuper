// Trusted runner entry point for Codex functions.exec. Install a reviewed copy
// outside the mirrored repository. Never evaluate the copy received from Drive.
(async ({ tools, root, folder, archive, dryRun = false, verifyAll = true }) => {
  const assert = (ok, message) => { if (!ok) throw new Error(message) }
  const key = value => value.normalize('NFC').toUpperCase().toLowerCase()
  const idOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id) && id !== 'root'
  const folderURL = id => 'https://drive.google.com/drive/folders/' + id
  const parent = path => path.slice(0, Math.max(0, path.lastIndexOf('/')))
  const basename = path => path.slice(path.lastIndexOf('/') + 1)
  const directory = 'application/vnd.google-apps.folder'
  const sha = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
  assert(typeof root === 'string' && root.startsWith('/') && root.length > 1 && !root.includes('\0'), 'Invalid project root')
  assert(idOK(folder?.id) && folder.url?.split(/[?#]/)[0].replace(/\/$/, '') === folderURL(folder.id), 'Invalid private Drive root')
  assert(typeof dryRun === 'boolean' && typeof verifyAll === 'boolean', 'Run flags must be boolean')

  // Same exclusions in JS and isolated Python. Never inherit mutable ignore
  // rules, shell scripts, Git hooks or Python modules from a synchronized tree.
  const ignored = String.raw`^(?:\.git|\.DS_Store|\._.*|\.Spotlight-V100|\.Trashes|node_modules|build|dist|output|\.playwright-cli|.*\.log|\.env.*|\.venv|__pycache__|\.ssh|\.gnupg|\.aws|\.netrc|\.npmrc|\.pypirc|\.config|\.cache|\.codex|\.secrets?|id_(?:rsa|ed25519|dsa|ecdsa).*|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|mobileprovision)|(?:.*[._-])?(?:credentials?|secrets?|access[._-]?tokens?|refresh[._-]?tokens?|tokens?|service[._-]?account|client[._-]?secret)(?:[._-].*)?)$`
  const skip = new RegExp(ignored, 'i')
  const component = name => {
    assert(typeof name === 'string' && name && name !== '.' && name !== '..' &&
      !/[\x00-\x1f\x7f\\/:*?"<>|]|[. ]$/.test(name) && !/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/.test(name),
      'Unsafe filename: ' + JSON.stringify(name))
    return name
  }
  const validPath = path => {
    assert(typeof path === 'string' && path.split('/').every(name => component(name) === name && !skip.test(name)),
      'Invalid synchronized path: ' + path)
    return path
  }

  // All source and destination paths are data, never shell/Python source.
  // -I -S keeps the working tree and site packages off the Python import path.
  const python = String.raw`
import sys, os, json, hashlib, shutil, secrets, stat, re
from pathlib import Path
req = json.loads(sys.argv[1])
root = Path(req['root'])
git = root / '.git'
op = req['op']
ignored = re.compile(req['ignored'], re.I)
def check(ok, msg):
    if not ok: raise ValueError(str(msg))
def info(path):
    try: return os.lstat(path)
    except FileNotFoundError: return None
def plain(path, folder=False):
    s = info(path)
    check(s and (stat.S_ISDIR(s.st_mode) if folder else stat.S_ISREG(s.st_mode)), 'Missing or unsafe path: ' + str(path))
    return s
check(root.is_absolute() and root != Path('/') and root.resolve(strict=True) == root, 'Project is missing or a symbolic link')
plain(root, True)
plain(git, True)
plain(git / 'HEAD')
plain(git / 'objects', True)
state = git / 'drive-sync-state.json'
lock = git / 'drive-sync.lock'
run = req.get('run')
if op not in ('start','dry'):
    check(run and re.fullmatch('[0-9a-f]{24}',run), 'Bad session')
    plain(lock)
    check(lock.read_text() == run, 'Lost sync lock')
    stage = git / ('drive-stage-' + run)
    plain(stage, True)
def child(path, name):
    check(name not in ('.','..','') and '/' not in name and '\\' not in name and not ignored.fullmatch(name), 'Excluded filename')
    return path / name
def locate(rel):
    path = root
    for piece in rel.split('/'):
        plain(path, True)
        path = child(path, piece)
    return path
def digest(path, copy=None):
    plain(path)
    h = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as f:
        while True:
            block = f.read(1024 * 1024)
            if not block: break
            h.update(block)
            if copy is not None: copy.write(block)
    return h.hexdigest()
def scan(path):
    entries, blocked = [], []
    def walk(at, prefix):
        plain(at, True)
        for name in sorted(os.listdir(at)):
            if ignored.fullmatch(name):
                if prefix and not name.startswith('._') and name != '.DS_Store': blocked.append(prefix)
                continue
            p = child(at,name)
            rel = prefix + '/' + name if prefix else name
            s = info(p)
            check(s, 'Tree changed during scan')
            if stat.S_ISDIR(s.st_mode):
                entries.append([rel,'dir'])
                walk(p,rel)
            else:
                check(stat.S_ISREG(s.st_mode) and s.st_nlink == 1, 'Links and special files are not synced: ' + rel)
                entries.append([rel,digest(p)])
    walk(path,'')
    return {'entries': entries, 'blocked': sorted(set(blocked))}
def backup(rel):
    path = git / 'drive-trash'
    for name in [run] + rel.split('/'):
        path.mkdir(mode=0o700, exist_ok=True)
        plain(path, True)
        path = path / name
    check(not info(path), 'Backup collision')
    return path
if op in ('start','dry'):
    check(not info(lock), 'A sync is active or interrupted. Check .git/drive-sync.lock.')
    base = None
    if info(state):
        plain(state)
        base = json.loads(state.read_text())
    result = {'base': base, 'local': scan(root)}
    if op == 'start':
        token = secrets.token_hex(12)
        with lock.open('x') as handle: handle.write(token)
        try: (git / ('drive-stage-' + token)).mkdir(mode=0o700)
        except Exception:
            lock.unlink()
            raise
        result['run'] = token
elif op == 'scan':
    result = scan(root)
elif op == 'close':
    shutil.rmtree(stage)
    lock.unlink()
    result = True
elif op == 'mkdir':
    p = locate(req['path'])
    p.mkdir()
    result = True
elif op in ('download','prepare','install','remove','commit'):
    index = req.get('index',0)
    check(isinstance(index,int) and index >= 0, 'Bad transfer index')
    tmp = stage / str(index)
    if op == 'download':
        if req.get('workspace'):
            source = Path(req['workspace'])
            check(source.is_absolute(), 'Missing connector file')
            with tmp.open('xb') as f: h = digest(source,f)
        else:
            # The signed URL is sent through a non-echoing terminal after a
            # handshake, never in argv, project files or exception output.
            import tty, urllib.request, urllib.parse, urllib.error
            def validate_url(value):
                url = urllib.parse.urlsplit(value)
                check(url.scheme == 'https' and url.hostname and url.hostname.endswith('.oaiusercontent.com')
                      and url.port in (443,None) and url.username is None, 'Invalid download origin')
            class SecureRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self, req, fp, code, msg, headers, newurl):
                    validate_url(newurl)
                    return super().redirect_request(req, fp, code, msg, headers, newurl)
            tty.setraw(sys.stdin.fileno())
            print('STREAM_READY',flush=True)
            try:
                url = sys.stdin.readline().strip()
                validate_url(url)
                opener = urllib.request.build_opener(SecureRedirect)
                with opener.open(url, timeout=90) as source, tmp.open('xb') as target:
                    h = hashlib.sha256()
                    length = 0
                    while True:
                        block = source.read(1024 * 1024)
                        if not block: break
                        length += len(block)
                        if req.get('size') is not None: check(length <= int(req['size']), 'Oversized transfer')
                        h.update(block)
                        target.write(block)
                    h = h.hexdigest()
            except urllib.error.HTTPError as error:
                raise ValueError('Authenticated download failed, HTTP ' + str(error.code)) from None
            except Exception:
                raise ValueError('Authenticated download failed') from None
        check(h == req['hash'], 'Download checksum mismatch: ' + req['path'])
    elif op == 'prepare':
        with tmp.open('xb') as f: h = digest(locate(req['path']),f)
        check(h == req['hash'], 'Local source changed: ' + req['path'])
    elif op == 'commit':
        check(not info(state) or plain(state), 'Bad state file')
        with (stage/'next.json').open('x') as f:
            json.dump(req['state'],f,ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(stage/'next.json',state)
    else:
        p = locate(req['path'])
        target = None
        if op == 'install': check(digest(tmp) == req['hash'], 'Download changed')
        if req['old'] is None:
            check(not info(p), 'Local file appeared: ' + str(p))
        else:
            if req['old'] == 'dir':
                previous = scan(p)
                check(not previous['blocked'] and dict(previous['entries']) == req['children'], 'Folder changed: ' + str(p))
            else:
                check(digest(p) == req['old'], 'Local destination changed: ' + str(p))
                if op == 'install': os.chmod(tmp, stat.S_IMODE(plain(p).st_mode) & 0o777)
            target = backup(req['path'])
            os.rename(p,target)
        if op == 'install':
            try: os.rename(tmp,p)
            except Exception:
                if target and not info(p): os.rename(target,p)
                raise
    result = str(tmp) if op == 'prepare' else True
else:
    raise ValueError('Unknown operation')
print(json.dumps(result,ensure_ascii=False,separators=(',',':')))
`
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'"
  let run
  async function local(op, options = {}, downloadURL) {
    const params = JSON.stringify({ root, ignored, run, op, ...options })
    const cmd = 'if [ -x /opt/homebrew/bin/python3 ]; then py=/opt/homebrew/bin/python3; else py=/usr/bin/python3; fi; exec "$py" -I -S -c ' +
      quote(python) + ' ' + quote(params)
    let response = await tools.exec_command({ cmd, shell: '/bin/sh', login: false, workdir: root,
      tty: !!downloadURL, max_output_tokens: 120000, yield_time_ms: downloadURL ? 500 : 30000 })
    if (downloadURL) {
      if (!response.session_id || response.output.trim() !== 'STREAM_READY') {
        if (response.session_id) await tools.write_stdin({session_id:response.session_id, chars:'\n'})
        throw new Error('Secure download process unavailable')
      }
      try {
        response = await tools.write_stdin({session_id:response.session_id, chars:downloadURL + '\n', yield_time_ms:30000})
      } catch { throw new Error('Secure download transfer failed') }
    }
    let output = response.output
    while (response.session_id) {
      response = await tools.write_stdin({session_id: response.session_id, chars: '', max_output_tokens: 120000, yield_time_ms: 30000})
      output += response.output
    }
    assert(response.exit_code === 0, 'Local ' + op + ' failed: ' + output.slice(-500))
    try { return JSON.parse(output) } catch { throw new Error('Incomplete local ' + op + ' response') }
  }
  async function drive(action, args) {
    let response
    try { response = await tools['mcp__codex_apps__google_drive_' + action](args) }
    catch { throw new Error('Drive ' + action + ' unavailable') }
    assert(!response.isError, 'Drive ' + action + ' failed')
    if (action === 'fetch') assert(response.structuredContent, 'Authenticated Drive download required')
    const value = response.structuredContent ?? JSON.parse(response.content[0].text)
    assert(value && value.success !== false, 'Drive ' + action + ' unsuccessful')
    return value
  }
  async function pool(items, task) {
    let i = 0, error
    const worker = async () => {
      while (i < items.length && !error) {
        const index = i++
        try { await task(items[index], index) } catch (e) { error ??= e }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker))
    if (error) throw error
  }

  const isPrivate = item => !item.drive_id && item.shared !== true &&
    (item.shared === false || item.source_visibility_status === 'not_shared')
  const metadata = fileId => drive('get_file_metadata', {
    fileId, fields: 'id,name,mimeType,parents,shared,driveId,sha256Checksum,modifiedTime,size,webViewLink,trashed',
  })
  function verifyItem(item, id, path, parentId, isDir) {
    assert(item.id === id && isPrivate(item) && !item.trashed && item.mime_type &&
      (isDir ? item.mime_type === directory : !item.mime_type.startsWith('application/vnd.google-apps.')),
      'Unverified, shared or unsupported Drive item: ' + (path || id))
    if (path) {
      assert(item.title === basename(path) && item.parent_ids?.length === 1 && item.parent_ids[0] === parentId,
        'Drive item moved during scan: ' + path)
    }
  }
  function driveURL(id, ...refs) {
    for (const ref of refs) {
      for (const url of [ref?.url, ref?.display_url]) {
        if (typeof url !== 'string') continue
        const match = url.match(/^https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|file\/d\/|open\?id=)([\w-]+)(?:[/?&#]|$)/)
          ?? url.match(/^https:\/\/docs\.google\.com\/(?:document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]+)(?:[/?#]|$)/)
        if (match?.[1] === id) return url
      }
    }
    throw new Error('Verified Drive URL required: ' + id)
  }
  async function list(url) {
    const files = [], seen = new Set()
    let token
    do {
      assert(!seen.has(token), 'Repeated Drive page token')
      seen.add(token)
      const page = await drive('list_folder_page', {
        url, page_size: 100, ...(token ? {page_token: token} : {}),
      })
      assert(Array.isArray(page.files), 'Incomplete Drive listing')
      files.push(...page.files)
      token = page.next_page_token
    } while (token)
    return files
  }

  const names = new Map()
  function track(path, map) {
    validPath(path)
    const folded = key(path)
    assert(!map.has(path) && (!names.has(folded) || names.get(folded) === path), 'Duplicate or ambiguous name: ' + path)
    names.set(folded, path)
  }
  function localTree(scan) {
    const files = new Map()
    for (const [path, hash] of scan.entries) {
      track(path, files)
      assert(hash === 'dir' || sha(hash), 'Missing checksum: ' + path)
      files.set(path, { path, hash })
    }
    return { files, blocked: scan.blocked }
  }
  async function remoteTree(cache) {
    const files = new Map(), blocked = [], seen = new Set([folder.id])
    const top = await metadata(folder.id)
    verifyItem(top, folder.id, '', null, true)
    let level = [{ path: '', id: folder.id, url: folder.url }]
    while (level.length) {
      const tasks = [], next = []
      await pool(level, async p => {
        for (const item of await list(p.url)) {
          const name = component(item.title)
          if (skip.test(name)) { if (p.path) blocked.push(p.path); continue }
          const path = p.path ? p.path + '/' + name : name
          track(path, files)
          assert(idOK(item.id) && !seen.has(item.id), 'Duplicate or invalid Drive identifier: ' + path)
          seen.add(item.id)
          const dir = item.mime_type === directory
          assert(item.shared !== true && !item.drive_id && !item.shortcut_target_id &&
            (dir ? item.can_list_children !== false : item.can_download !== false), 'Inaccessible or shared Drive item: ' + path)
          files.set(path, null)
          tasks.push({item, path, dir, parentId: p.id})
        }
      })
      await pool(tasks, async ({ item, path, dir, parentId }) => {
        const old = cache?.get(path)
        if (!dir && old && sha(old.hash) && isPrivate(item) && old.id === item.id &&
            item.modified_time && item.modified_time === old.modified && item.size != null && item.size === old.size &&
            item.mime_type && !item.mime_type.startsWith('application/vnd.google-apps.')) {
          files.set(path, {...old, url: driveURL(item.id,item)})
          return
        }
        const live = await metadata(item.id)
        verifyItem(live, item.id, path, parentId, dir)
        const hash = dir ? 'dir' : live.sha256_checksum?.toLowerCase()
        assert(dir || sha(hash), 'Drive SHA-256 unavailable: ' + path)
        const record = {path, hash, id: item.id, modified: live.modified_time, size: live.size,
          url: driveURL(item.id,live,item), mime: live.mime_type}
        files.set(path, record)
        if (dir) next.push(record)
      })
      level = next
    }
    return { files, blocked }
  }

  function plan(base, left, right) {
    const all = [...new Set([...base.keys(), ...left.files.keys(), ...right.files.keys()])].sort()
    const pending = [], conflicts = [], expected = new Map(), removed = new Set()
    for (const path of all) {
      const b = base.get(path)?.hash, l = left.files.get(path)?.hash, r = right.files.get(path)?.hash
      const conflict = reason => conflicts.push({path, reason, base: b ?? null, local: l ?? null, drive: r ?? null})
      if (b && r && !l && right.files.get(path).id !== base.get(path).id) {
        conflict('drive-item-replaced')
        continue
      }
      let ancestor = parent(path)
      while (ancestor && !removed.has(ancestor)) ancestor = parent(ancestor)
      if (ancestor) {
        if ((l || r) && (l || r) !== b) conflict('directory-deleted-on-other-side')
        continue
      }
      if (l === r) {
        if (l) expected.set(path, l)
        continue
      }
      if (l !== b && r !== b) { conflict('both-sides-changed'); continue }
      if (l && r && (l === 'dir' || r === 'dir')) { conflict('file-directory-replacement'); continue }
      const toCloud = r === b, hash = toCloud ? l : r
      if (hash) expected.set(path, hash)
      else {
        assert(b, 'Refusing to delete untracked path: ' + path)
        if (b === 'dir') {
          const surviving = toCloud ? right : left
          if (surviving.blocked.some(dir => dir === path || dir.startsWith(path + '/'))) {
            conflict('directory-has-excluded-children')
          }
          removed.add(path)
        }
      }
      const op = !hash ? (toCloud ? 'trashDrive' : 'trashLocal') :
        hash === 'dir' ? (toCloud ? 'mkdirDrive' : 'mkdirLocal') :
          (toCloud ? (r ? 'updateDrive' : 'upload') : (l ? 'updateLocal' : 'download'))
      if (op === 'updateDrive' && (/\.xlsx$/i.test(path) ||
        right.files.get(path).mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) {
        conflict('xlsx-update-requires-atomic-revision')
        continue
      }
      pending.push({path, op, hash, old: b ?? null})
    }
    const counts = {}
    for (const {op} of pending) counts[op] = (counts[op] || 0) + 1
    return {pending, conflicts, expected, counts}
  }

  function verifyTree(tree, expected, name) {
    for (const [p, hash] of expected) {
      assert(tree.files.get(p)?.hash === hash, name + ' changed or verification failed: ' + p)
    }
    for (const p of tree.files.keys()) assert(expected.has(p), 'Unexpected ' + name + ' entry: ' + p)
  }
  const hashes = tree => new Map(Array.from(tree.files, ([path, entry]) => [path, entry.hash]))
  const begin = await local(dryRun ? 'dry' : 'start')
  run = begin.run
  try {
    const base = new Map()
    if (begin.base !== null) {
      const saved = begin.base
      assert(saved.version === 1 && saved.root === root && saved.folderId === folder.id && Array.isArray(saved.entries),
        'Baseline belongs to another project or Drive folder')
      for (const record of saved.entries) {
        track(record.path, base)
        assert(idOK(record.id) && (record.hash === 'dir' || sha(record.hash)), 'Invalid baseline')
        base.set(record.path, record)
      }
    }
    const left = localTree(begin.local)
    let right = await remoteTree(verifyAll ? null : base)
    let result = plan(base, left, right)
    // A metadata cache may accelerate no-op polls. Never use cached hashes
    // for a write, a deletion, or deciding a conflict.
    if (!verifyAll && (result.pending.length || result.conflicts.length)) {
      right = await remoteTree(null)
      result = plan(base, left, right)
    }
    const { pending, expected, conflicts, counts } = result
    const summary = {
      ok: !conflicts.length, dryRun, counts, conflicts,
      actions: pending.map(({path, op}) => ({path, op})),
      localEntries: left.files.size, driveEntries: right.files.size,
    }
    if (dryRun || conflicts.length) return { ...summary, applied: 0 }

    // The connector's recoverable trash endpoint only accepts individual files.
    // Keep removed directory trees in a private sibling folder, outside the mirror.
    async function checkArchive() {
      assert(idOK(archive?.id) && archive.id !== folder.id, 'Configure a separate private archive for removed directories')
      const rootInfo = await metadata(folder.id), trashInfo = await metadata(archive.id)
      verifyItem(rootInfo, folder.id, '', null, true)
      verifyItem(trashInfo, archive.id, '', null, true)
      assert(rootInfo.parent_ids?.length===1 && trashInfo.parent_ids?.length===1 &&
        rootInfo.parent_ids[0]===trashInfo.parent_ids[0], 'Directory archive must be a private sibling of the project')
    }
    if (pending.some(a => a.op==='trashDrive' && a.old==='dir')) await checkArchive()
    const localBefore = hashes(left), remoteBefore = hashes(right)
    const ids = new Map([['',folder.id], ...Array.from(right.files, ([p,item]) => [p,item.id])])
    const files = pending.filter(item => item.hash && item.hash !== 'dir')
    const folders = pending.filter(item => item.hash === 'dir')
    const trash = pending.filter(item => !item.hash)
    const toDrive = item => item.op === 'upload' || item.op === 'updateDrive'

    // Stage every download and copy every upload into a private, verified
    // snapshot before touching either side, including before creating folders.
    await pool(files, async (action,index) => {
      const {path, hash} = action
      action.index = index
      if (toDrive(action)) {
        action.uri = await local('prepare', {index,path,hash})
      } else {
        const id = ids.get(path)
        const source = right.files.get(path)
        const data = await drive('fetch', {url:source.url, download_raw_file:true, include_base64:false})
        const workspace = data.workspace_path ?? data.file_uri?.workspace_path
        const stream = workspace ? null : data.file_uri?.download_url
        assert((!data.id || data.id === id) && (typeof workspace === 'string' && workspace.startsWith('/') ||
          typeof stream === 'string' && /^https:\/\//.test(stream) && !/[\r\n\x00]/.test(stream)), 'No authenticated file: ' + path)
        await local('download', {index,path,hash,workspace,size:source.size}, stream)
      }
    })
    if (pending.length) {
      // Staging large binaries can take time. Check both snapshots again
      // before making the first visible change, including Drive parent scope.
      const stagedLocal = localTree(await local('scan'))
      const stagedRemote = await remoteTree(right.files)
      verifyTree(stagedLocal, localBefore, 'local')
      verifyTree(stagedRemote, remoteBefore, 'Drive')
      for (const [p,item] of stagedRemote.files) assert(item.id === ids.get(p), 'Drive identity changed: ' + p)
    }
    const checkRemote = async path => {
      const old = right.files.get(path), entry = await metadata(old.id)
      verifyItem(entry, old.id, path, ids.get(parent(path)), old.hash === 'dir')
      assert(old.hash === 'dir' || entry.sha256_checksum?.toLowerCase() === old.hash, 'Drive source changed: ' + path)
      return entry
    }
    for (const {path,op} of folders) {
      if (op === 'mkdirLocal') {
        await checkRemote(path)
        await local('mkdir', {path})
        localBefore.set(path,'dir')
      } else {
        const response = await drive('create_folder', {name: basename(path), parent_folder: ids.get(parent(path))})
        assert(response.success && idOK(response.id), 'Drive folder creation failed: ' + path)
        verifyItem(await metadata(response.id), response.id, path, ids.get(parent(path)), true)
        ids.set(path,response.id)
        remoteBefore.set(path,'dir')
      }
    }
    await pool(files, async action => {
      const {op,path,hash,index,old,uri} = action
      if (toDrive(action)) {
        const update = op === 'updateDrive'
        if (update) await checkRemote(path)
        const args = {file_uri: uri, mime_type: 'application/octet-stream'}
        const response = update ?
          await drive('update_file', {...args, fileId: ids.get(path)}) :
          await drive('upload_file', {...args, parent_folder_id: ids.get(parent(path)), file_name: basename(path)})
        assert(response.success && idOK(response.id) && (!update || ids.get(path) === response.id), 'Upload failed: ' + path)
        ids.set(path,response.id)
        remoteBefore.set(path,hash)
      } else {
        await checkRemote(path)
        await local('install', {index,path,hash,old})
        localBefore.set(path,hash)
      }
    })
    if (trash.length) {
      // Re-list both trees after transfers. A new child, privatization change
      // or stale hash must stop the run before a whole subtree is trashed.
      const currentLocal = localTree(await local('scan')), currentDrive = await remoteTree(null)
      verifyTree(currentLocal, localBefore, 'local')
      verifyTree(currentDrive, remoteBefore, 'Drive')
      for (const [p, record] of currentDrive.files) assert(record.id === ids.get(p), 'Drive identity changed: ' + p)
      for (const {op,path,old} of trash) {
        const surviving = op === 'trashLocal' ? currentLocal : currentDrive
        assert(!surviving.blocked.some(p => p === path || p.startsWith(path + '/')), 'Folder contains excluded children: ' + path)
        if (op === 'trashLocal') {
          const children = Object.fromEntries([...localBefore].filter(([p]) => p.startsWith(path + '/'))
            .map(([p,h]) => [p.slice(path.length + 1),h]))
          await local('remove', {path,old,children})
        } else {
          const item = await checkRemote(path)
          if (old === 'dir') {
            await checkArchive()
            const prior = ids.get(parent(path))
            const moved = await drive('update_file', {fileId:item.id,addParents:archive.id,removeParents:prior})
            assert(moved.success && moved.id === item.id, 'Drive folder could not be archived: ' + path)
            verifyItem(await metadata(item.id),item.id,path,archive.id,true)
          } else {
            const url = driveURL(item.id,item,currentDrive.files.get(path))
            assert((await drive('trash_file', {url})).success, 'Drive Trash failed: ' + path)
          }
        }
      }
    }

    const finalLocal = pending.length ? localTree(await local('scan')) : left
    const finalRemote = pending.length ? await remoteTree(null) : right
    verifyTree(finalLocal, expected, 'local')
    verifyTree(finalRemote, expected, 'Drive')
    for (const [p, item] of finalRemote.files) assert(item.id === ids.get(p), 'Drive identity changed: ' + p)
    const entries = [...expected.keys()].sort().map(path => {
      const {url, ...record} = finalRemote.files.get(path)
      return record
    })
    await local('commit', {state:{version:1, root, folderId:folder.id, entries}})
    return {...summary, applied:pending.length, verifiedEntries:entries.length,
      ...(counts.trashLocal || counts.updateLocal ? {backup:'.git/drive-trash/' + run} : {})}
  } finally {
    if (run) await local('close')
  }
})
