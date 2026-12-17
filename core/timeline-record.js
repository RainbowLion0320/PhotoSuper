// Patch native time scope / keyframe descriptors in place at the field level.
// Unrelated audio references, track parameters and unknown key payloads are
// carried through verbatim, including when a sibling track has been edited.
import { check } from './surface.js'
import { scanPSD } from './preserve.js'
import { view, signature, resources, replaceResources, be32 } from './resources.js'
import { readDescriptor, patchDescriptor, replaceField } from './descriptor-bytes.js'
import { descriptorRows, descriptorList, metadataEntries } from './layer-metadata.js'
import { concatBytes as join } from './channel-bytes.js'

function matching(a, b, row) {
  const changes = new Map()
  for (const k of row?._edits || []) changes.set(k, b.at(k)?.bytes)
  return changes
}
function listPatch(a, b, rows, merge) {
  check(b, '缺少新时间轴列表')
  if (!a) return b.bytes
  const old = descriptorRows(a),
    fresh = descriptorRows(b)
  check(rows?.length === fresh.length, '时间轴索引不匹配')
  const out = fresh.map((t, i) => {
    const row = rows[i],
      prior = old[row._origin]
    if (!prior) return t.raw
    if (!row._edits?.length) return prior.raw
    const changes = matching(prior.d, t.d, row)
    merge?.(prior.d, t.d, row, changes)
    return join([signature('Objc'), patchDescriptor(prior.d, changes)])
  })
  return descriptorList(a, out)
}
function nested(a, b, k, fields, changes) {
  const old = a.at(k),
    newer = b.at(k)
  if (!old?.child || !newer?.child) return
  const updates = new Map()
  for (const key of fields) updates.set(key, newer.child.at(key)?.bytes)
  changes.set(k, replaceField(old, patchDescriptor(old.child, updates)))
}
function mergeKey(a, b, row, changes) {
  if (changes.has('animKey')) {
    const fields = b.at('animKey')?.child?.items.map((i) => i.key) || []
    nested(a, b, 'animKey', fields, changes)
  }
  if (changes.has('time')) nested(a, b, 'time', ['numerator', 'denominator'], changes)
}
function mergeTrack(a, b, row, changes) {
  if (changes.has('keyList'))
    changes.set('keyList', listPatch(a.at('keyList'), b.at('keyList'), row.keys, mergeKey))
  if (changes.has('effectParams') && row.effectParams) {
    const prev = a.at('effectParams'),
      next = b.at('effectParams')
    if (prev?.child && next?.child) {
      const value = listPatch(
        prev.child.at('keyList'),
        next.child.at('keyList'),
        row.effectParams.keys,
        mergeKey,
      )
      changes.set(
        'effectParams',
        replaceField(prev, patchDescriptor(prev.child, new Map([['keyList', value]]))),
      )
    }
  }
}
function scope(a, b, row, changes) {
  if (changes.has('timeScope')) nested(a, b, 'timeScope', ['Strt', 'inTime', 'outTime', 'duration'], changes)
}
export function knownTimelineTracks(payload, key, tracks) {
  const raw = readDescriptor(payload).at(key)
  const rows = raw ? descriptorRows(raw) : []
  if (rows.length !== (tracks?.length || 0)) return false
  const names = new Set()
  return rows.every(({ d }, i) => {
    const t = tracks[i],
      id = d.at('trackID')?.payload
    const expected = t.type + 'Track'
    if (!id || names.has(t.type) || String.fromCharCode(...id.slice(-expected.length)) !== expected)
      return false
    names.add(t.type)
    const keys = d.at('keyList')
    if ((keys ? descriptorRows(keys).length : 0) !== t.keys.length) return false
    const other = d.at('effectParams')?.child?.at('keyList')
    if (other && descriptorRows(other).length !== t.effectParams?.keys?.length) return false
    return t.keys.every((k) => k.time?.denominator > 0)
  })
}
export function mergeTimelineLayer(before, after, timeline) {
  if (timeline._new) return after
  const a = readDescriptor(before),
    b = readDescriptor(after)
  const changes = matching(a, b, timeline)
  changes.set('LyrI', b.at('LyrI')?.bytes)
  scope(a, b, timeline, changes)
  if (changes.has('trackList') && timeline.tracks)
    changes.set('trackList', listPatch(a.at('trackList'), b.at('trackList'), timeline.tracks, mergeTrack))
  return patchDescriptor(a, changes)
}
function clipGroup(a, b, group, changes) {
  const k = 'audioClipList'
  if (changes.has(k)) changes.set(k, listPatch(a.at(k), b.at(k), group.audioClips, scope))
}
function mergeTimeline(old, latest, t) {
  const a = readDescriptor(old),
    b = readDescriptor(latest),
    changes = matching(a, b, t)
  if (changes.has('globalTrackList'))
    changes.set(
      'globalTrackList',
      listPatch(a.at('globalTrackList'), b.at('globalTrackList'), t.globalTracks, mergeTrack),
    )
  const key = 'audioClipGroupList'
  if (changes.has(key)) {
    const prev = a.at(key),
      next = b.at(key)
    if (prev?.child && next?.child) {
      const groups = listPatch(prev.child.at(key), next.child.at(key), t.audioClipGroups, clipGroup)
      changes.set(key, replaceField(prev, patchDescriptor(prev.child, new Map([[key, groups]]))))
    }
  }
  return patchDescriptor(a, changes)
}
// ag-psd rounds percentage keys to whole percentages. Preserve fractional
// opacity, which otherwise drifts after a seek and keyframe edit.
export function preciseTimelineKeys(bytes, plan) {
  if (!plan.some((p) => p.timeline?.tracks?.some((t) => t.type === 'opacity'))) return
  const scan = scanPSD(bytes)
  for (const [i, entry] of plan.entries()) {
    const tracks = entry.timeline?.tracks,
      idx = tracks?.findIndex((t) => t.type === 'opacity')
    if (idx == null || idx < 0) continue
    const field = scan.records[i].blocks.find((r) => r.key === 'shmd')
    const m = metadataEntries(bytes, field).find((e) => e.key === 'tmln')
    const desc = readDescriptor(m.data)
    const track = descriptorRows(desc.at('trackList'))[idx]
    const keys = descriptorRows(track.d.at('keyList'))
    for (const [j, item] of keys.entries()) {
      const value = item.d.at('animKey')?.child?.at('Opct')
      check(value?.type === 'UntF' && value.payload.length === 12, '不透明度关键帧格式不正确')
      view(value.payload).setFloat64(4, tracks[idx].keys[j].value * 100)
    }
  }
}
export function saveTimeline(d, bytes, fresh) {
  if (!d.timelineChanged && !d.onionChanged && !d.lightChanged) return bytes
  const scan = scanPSD(bytes)
  const entries = resources(bytes, scan)
  const source = resources(fresh, scanPSD(fresh))
  const prior = (id) => entries.find((r) => r.standard && r.id === id)?.payload
  const encoded = (id) => source.find((r) => r.standard && r.id === id)?.payload
  const edits = new Map()
  if (d.timelineChanged && d.original) {
    if (!d.timeline) edits.set(1075, null)
    else {
      const a = prior(1075),
        b = encoded(1075)
      check(b, '写入时间轴失败')
      edits.set(1075, a && !d.resetVideo ? mergeTimeline(a, b, d.timeline) : b)
    }
  }
  if (d.onionChanged && d.original) {
    if (!d.onion) edits.set(1078, null)
    else {
      const a = prior(1078),
        b = encoded(1078)
      check(b, '写入洋葱皮选项失败')
      edits.set(
        1078,
        a
          ? patchDescriptor(readDescriptor(a), new Map(readDescriptor(b).items.map((v) => [v.key, v.bytes])))
          : b,
      )
    }
  }
  if (d.lightChanged) {
    if (d.globalAngle != null) edits.set(1037, be32(Math.round(d.globalAngle)))
    if (d.globalAltitude != null) edits.set(1049, be32(Math.round(d.globalAltitude)))
  }
  return replaceResources(bytes, scan, edits)
}
