// Only run on the synthetic output of adjustment-protection.js. Never
// open the embedded file in Photoshop: it contains a known unsupported layer.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 adjustment-protection.js 生成的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  var nativeDir = new Folder(root.fullName + '/native');
  var rotated = new Folder(root.fullName + '/rotated');
  var restored = new Folder(root.fullName + '/restored');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists ||
      to.exists || nativeDir.exists || rotated.exists || restored.exists ||
      !to.create() || !nativeDir.create() || !rotated.create() || !restored.create())
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (file) {
    return file instanceof File && /^(edge-)?protect-(live|solo)-[0-9]+\.ps[db]$/.test(file.name);
  });
  var log = ['Photoshop ' + app.version], prev = app.displayDialogs, count = 0;
  function check(doc, live) {
    if (doc.layers.length !== (live ? 2 : 1)) throw Error('Unexpected layer count');
    if (live && (doc.layers[0].name !== 'Badge' || doc.layers[0].kind !== LayerKind.NORMAL))
      throw Error('Lost overlay');
    var obj = doc.layers[live ? 1 : 0];
    if (obj.kind !== LayerKind.SMARTOBJECT || obj.name.indexOf('PhotoSuper') < 0)
      throw Error('Lost smart object');
    doc.activeLayer = doc.layers[0];
    return doc.activeLayer;
  }
  function store(doc, folder, file) {
    var opts = new PhotoshopSaveOptions();
    opts.layers = true;
    var target = new File(folder.fullName + '/' + file.name.replace(/\.psb$/, '.psd'));
    if (target.exists) throw Error('Output exists');
    doc.saveAs(target, opts, true, Extension.LOWERCASE);
    return target;
  }
  function openCase(f) {
    if (app.documents.length) throw Error('Photoshop is busy');
    return app.open(f);
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      var f = files[j], d = null, live = /-live-/.test(f.name);
      try {
        d = openCase(f);
        var active = check(d, live);
        active.visible = false;
        active.visible = true;
        store(d, to, f);
        var opacity = active.opacity > 95 ? 64 : 82;
        active.opacity = opacity;
        var saved = store(d, nativeDir, f);
        d.close(SaveOptions.DONOTSAVECHANGES);
        d = null;
        d = openCase(saved);
        if (Math.abs(check(d, live).opacity - opacity) > .5) throw Error('Lost native change');
        if (!live) {
          d.activeLayer.rotate(180, AnchorPosition.MIDDLECENTER);
          store(d, rotated, f);
          d.activeLayer.rotate(180, AnchorPosition.MIDDLECENTER);
          d.activeLayer.resize(82, 82, AnchorPosition.MIDDLECENTER);
          d.activeLayer.resize(100 / 0.82, 100 / 0.82, AnchorPosition.MIDDLECENTER);
          store(d, restored, f);
        }
        count++;
      } catch (e) {
        log.push(f.name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        if (d && app.documents.length && d.id === app.activeDocument.id) d.close(SaveOptions.DONOTSAVECHANGES);
      }
    }
    log.push('Done ' + count);
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
