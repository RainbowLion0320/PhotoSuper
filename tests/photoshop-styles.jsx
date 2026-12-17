// Run on the synthetic directory created with tests/style-migration.js.
// A second run opens the edits and saves a fresh native PSD for comparison.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 style-migration.js 生成的测试目录');
  if (!root) return;
  var edited = new Folder(root.fullName + '/edited').exists;
  var from = new Folder(root.fullName + (edited ? '/edited' : '/input'));
  var to = new Folder(root.fullName + (edited ? '/returned' : '/source'));
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists || !to.create())
    throw Error('Check the source and destination directories.');
  var files = from.getFiles('*.psd'),
    log = ['Photoshop ' + app.version],
    count = 0;
  var prev = app.displayDialogs;
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < files.length; j++) {
      if (app.documents.length) throw Error('Photoshop is busy');
      var f = files[j],
        d = null;
      if (!/^[a-z0-9-]+\.psd$/.test(f.name)) throw Error('Unexpected filename');
      try {
        d = app.open(f);
        if (d.layers.length !== 2) throw Error('Lost a layer');
        d.activeLayer = d.layers[0];
        var ref = new ActionReference(),
          s = stringIDToTypeID;
        ref.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
        if (!executeActionGet(ref).hasKey(s('layerEffects'))) throw Error('Missing editable styles');
        d.activeLayer.visible = false;
        d.activeLayer.visible = true;
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        var target = new File(to.fullName + '/' + f.name);
        if (target.exists) throw Error('Output exists');
        d.saveAs(target, opts, true, Extension.LOWERCASE);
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
